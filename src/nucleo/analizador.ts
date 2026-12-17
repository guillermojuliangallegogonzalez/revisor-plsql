import type { Bloque, Declaracion, Manejador, Programa, Sentencia, Unidad } from './arbol.ts';
import { leer, type Comentario, type Problema, type Token } from './lexico.ts';

export type Analisis = { programa: Programa; tokens: Token[]; comentarios: Comentario[]; problemas: Problema[] };

const FIN_DE_LISTA = new Set(['END', 'EXCEPTION', 'ELSE', 'ELSIF', 'WHEN']);
const ORDENES_SQLPLUS = new Set(['PROMPT', 'SPOOL', 'SHOW', 'WHENEVER', 'DEFINE', 'UNDEFINE', 'COLUMN', 'EXIT', 'QUIT', 'CONNECT', 'CLEAR', 'TTITLE', 'VARIABLE', 'PRINT', 'ACCEPT', 'PAUSE', 'REM']);
const MODIFICADORES = new Set(['MEMBER', 'STATIC', 'CONSTRUCTOR', 'MAP', 'ORDER', 'OVERRIDING', 'FINAL', 'INSTANTIABLE', 'NOT']);

export function analizar(codigo: string): Analisis {
  const lectura = leer(codigo);
  const analizador = new Analizador(codigo, lectura.tokens);
  const programa = analizador.programa();
  return { programa, tokens: lectura.tokens, comentarios: lectura.comentarios, problemas: [...lectura.errores, ...analizador.problemas] };
}

/**
 * Entiende la estructura de PL/SQL —unidades, bloques, bucles, ramas y manejadores— y deja
 * las expresiones y el SQL como listas de tokens. Es lo que necesitan las reglas y permite
 * seguir adelante con código incompleto o con sintaxis que no conoce.
 */
class Analizador {
  readonly problemas: Problema[] = [];
  private i = 0;
  private readonly codigo: string;
  private readonly tokens: Token[];

  constructor(codigo: string, tokens: Token[]) {
    this.codigo = codigo;
    this.tokens = tokens;
  }

  // --- Lectura de tokens ------------------------------------------------------

  private get actual(): Token | undefined {
    return this.tokens[this.i];
  }

  private es(...valores: string[]): boolean {
    return this.esEn(0, ...valores);
  }

  private esEn(salto: number, ...valores: string[]): boolean {
    const token = this.tokens[this.i + salto];
    return token !== undefined && (token.tipo === 'palabra' || token.tipo === 'simbolo') && valores.includes(token.valor);
  }

  private come(...valores: string[]): boolean {
    if (!this.es(...valores)) return false;
    this.i++;
    return true;
  }

  private avisa(mensaje: string, token = this.actual ?? this.tokens.at(-1)): void {
    if (token) this.problemas.push({ mensaje, inicio: token.inicio, fin: token.fin });
  }

  /**
   * Avanza hasta encontrar alguno de los valores fuera de paréntesis y de expresiones CASE,
   * y devuelve lo recorrido. No consume el valor encontrado.
   */
  private hasta(...valores: string[]): Token[] {
    const desde = this.i;
    let parentesis = 0;
    let casos = 0;
    for (; this.actual; this.i++) {
      if (parentesis <= 0 && casos === 0 && this.es(...valores)) break;
      // Un punto y coma cierra siempre la sentencia, aunque falte un paréntesis
      if (this.es(';')) break;
      if (this.es('(')) parentesis++;
      else if (this.es(')')) parentesis--;
      else if (this.es('CASE')) casos++;
      else if (this.es('END') && casos > 0) casos--;
    }
    return this.tokens.slice(desde, this.i);
  }

  private cierraSentencia(): void {
    if (!this.come(';') && this.actual) this.hasta(';');
    this.come(';');
  }

  // --- Programa ----------------------------------------------------------------

  programa(): Programa {
    const programa: Programa = { unidades: [], sueltas: [] };
    while (this.actual) {
      const antes = this.i;
      if (this.come('/', ';')) continue;
      if (this.saltaOrdenSqlPlus()) continue;
      const inicio = this.actual;
      if (this.es('CREATE')) {
        const unidad = this.creacion();
        if (unidad) programa.unidades.push(unidad);
      } else if (this.es('DECLARE', 'BEGIN')) {
        programa.unidades.push({ clase: 'anonimo', nombre: undefined, parametros: [], bloque: this.bloque() });
      } else if (this.es('PROCEDURE', 'FUNCTION', 'PACKAGE')) {
        const unidad = this.es('PACKAGE') ? this.paquete() : this.subprograma();
        if (unidad) programa.unidades.push(unidad);
      } else {
        programa.sueltas.push({ tipo: 'simple', tokens: this.hasta(';'), inicio, etiquetada: false });
        this.come(';');
      }
      if (this.i === antes) this.i++;
    }
    return programa;
  }

  /** SET SERVEROUTPUT ON, PROMPT… no llevan punto y coma: ocupan una línea. */
  private saltaOrdenSqlPlus(): boolean {
    const token = this.actual!;
    const esOrden = token.tipo === 'palabra' && (ORDENES_SQLPLUS.has(token.valor) || (token.valor === 'SET' && !this.esEn(1, 'TRANSACTION', 'ROLE', 'CONSTRAINT', 'CONSTRAINTS')));
    if (!esOrden && token.valor !== '@') return false;
    const salto = this.codigo.indexOf('\n', token.inicio);
    const fin = salto === -1 ? this.codigo.length : salto;
    while (this.actual && this.actual.inicio < fin) this.i++;
    return true;
  }

  private creacion(): Unidad | undefined {
    this.come('CREATE');
    if (this.come('OR')) this.come('REPLACE');
    this.come('EDITIONABLE', 'NONEDITIONABLE');
    if (this.es('PROCEDURE', 'FUNCTION')) return this.subprograma();
    if (this.es('PACKAGE')) return this.paquete();
    if (this.es('TRIGGER')) return this.disparador();
    if (this.es('TYPE') && this.esEn(1, 'BODY')) return this.paquete();
    // CREATE TABLE, VIEW, INDEX… no son PL/SQL
    this.hasta(';');
    this.come(';');
    return undefined;
  }

  private nombre(): Token | undefined {
    let nombre = this.actual;
    if (nombre?.tipo !== 'palabra' && nombre?.tipo !== 'citada') return undefined;
    this.i++;
    while (this.es('.')) {
      this.i++;
      nombre = this.actual;
      this.i++;
    }
    return nombre;
  }

  private subprograma(): Unidad | undefined {
    const clase = this.es('FUNCTION') ? 'funcion' : 'procedimiento';
    this.i++;
    const nombre = this.nombre();
    const parametros = this.parametros();
    // El AS de «RETURN SELF AS RESULT», en los constructores, no abre el cuerpo
    if (this.es('RETURN') && this.esEn(1, 'SELF') && this.esEn(2, 'AS')) this.i += 4;
    this.hasta('IS', 'AS');
    if (!this.come('IS', 'AS')) {
      // Solo la firma, como en la especificación de un paquete
      this.cierraSentencia();
      return undefined;
    }
    if (this.es('LANGUAGE', 'EXTERNAL')) {
      this.cierraSentencia();
      return undefined;
    }
    return { clase, nombre, parametros, bloque: this.bloque() };
  }

  private parametros(): Declaracion[] {
    if (!this.come('(')) return [];
    const parametros: Declaracion[] = [];
    while (this.actual && !this.es(')', ';')) {
      const nombre = this.actual;
      this.i++;
      parametros.push({ clase: 'parametro', nombre, resto: this.hasta(',', ')') });
      this.come(',');
    }
    this.come(')');
    return parametros;
  }

  private paquete(): Unidad {
    const clase = this.es('TYPE') ? 'tipo' : 'paquete';
    this.i++;
    this.come('BODY');
    const nombre = this.nombre();
    this.hasta('IS', 'AS');
    this.come('IS', 'AS');
    return { clase, nombre, parametros: [], bloque: this.bloque() };
  }

  private disparador(): Unidad {
    this.come('TRIGGER');
    const nombre = this.nombre();
    while (this.actual && !this.es('DECLARE', 'BEGIN', 'COMPOUND', 'CALL', ';')) this.i++;
    const desde = this.i;
    if (!this.es('COMPOUND')) return { clase: 'disparador', nombre, parametros: [], bloque: this.bloque() };

    // Cada momento de un disparador compuesto es un bloque con su propio BEGIN y END
    this.i += 2;
    const bloque = this.bloqueVacio();
    while (this.actual && !this.es('END')) {
      const antes = this.i;
      if (this.es('BEFORE', 'AFTER', 'INSTEAD')) {
        const inicio = this.actual;
        this.hasta('IS', 'AS');
        this.come('IS', 'AS');
        bloque.cuerpo.push({ ...this.bloque(), inicio, etiquetada: false });
      } else {
        this.declaracion(bloque);
      }
      if (this.i === antes) this.i++;
    }
    this.cierraSentencia();
    bloque.tokens = this.tokens.slice(desde, this.i);
    return { clase: 'disparador', nombre, parametros: [], bloque };
  }

  // --- Bloques -------------------------------------------------------------------

  private bloqueVacio(): Bloque {
    return { tipo: 'bloque', declaraciones: [], pragmas: [], unidades: [], cuerpo: [], manejadores: [], tokens: [] };
  }

  /** Declaraciones, cuerpo y manejadores, hasta el END que lo cierra, incluido. */
  private bloque(): Bloque {
    const bloque = this.bloqueVacio();
    const desde = this.i;
    const apertura = this.actual;
    this.come('DECLARE');
    while (this.actual && !this.es('BEGIN', 'END')) {
      const antes = this.i;
      this.declaracion(bloque);
      if (this.i === antes) this.i++;
    }
    if (this.come('BEGIN')) {
      bloque.cuerpo = this.sentencias();
      if (this.come('EXCEPTION')) bloque.manejadores = this.manejadores();
    }
    if (this.es('END')) this.cierraSentencia();
    else this.avisa('A este bloque le falta su END.', apertura);
    bloque.tokens = this.tokens.slice(desde, this.i);
    return bloque;
  }

  private declaracion(bloque: Bloque): void {
    while (this.actual?.tipo === 'palabra' && MODIFICADORES.has(this.actual.valor)) this.i++;
    if (this.es('PROCEDURE', 'FUNCTION')) {
      const unidad = this.subprograma();
      if (unidad) bloque.unidades.push(unidad);
      return;
    }
    if (this.come('PRAGMA')) {
      bloque.pragmas.push(this.hasta(';'));
      this.come(';');
      return;
    }
    const esTipo = this.come('TYPE', 'SUBTYPE');
    const esCursor = !esTipo && this.come('CURSOR');
    const nombre = this.actual;
    if (nombre?.tipo !== 'palabra' && nombre?.tipo !== 'citada') {
      this.cierraSentencia();
      return;
    }
    this.i++;
    const resto = this.hasta(';');
    this.come(';');
    const clase = esTipo || resto[0]?.valor === 'EXCEPTION' ? 'otra' : esCursor ? 'cursor' : resto[0]?.valor === 'CONSTANT' ? 'constante' : 'variable';
    bloque.declaraciones.push({ clase, nombre, resto });
  }

  private manejadores(): Manejador[] {
    const manejadores: Manejador[] = [];
    while (this.es('WHEN')) {
      const cuando = this.actual!;
      this.i++;
      const excepciones = this.hasta('THEN').filter((t) => t.valor !== 'OR');
      this.come('THEN');
      manejadores.push({ cuando, excepciones, cuerpo: this.sentencias() });
    }
    return manejadores;
  }

  // --- Sentencias ------------------------------------------------------------------

  private sentencias(): Sentencia[] {
    const lista: Sentencia[] = [];
    while (this.actual && !(this.actual.tipo === 'palabra' && FIN_DE_LISTA.has(this.actual.valor))) {
      const antes = this.i;
      let etiquetada = false;
      while (this.come('<<')) {
        while (this.actual && !this.come('>>')) this.i++;
        etiquetada = true;
      }
      const inicio = this.actual;
      if (inicio && !this.come(';')) {
        const sentencia = this.sentencia();
        lista.push({ ...sentencia, inicio, etiquetada });
      }
      if (this.i === antes) this.i++;
    }
    return lista;
  }

  private sentencia() {
    if (this.es('DECLARE', 'BEGIN')) return this.bloque();
    if (this.es('IF')) return this.si();
    if (this.es('CASE')) return this.caso();
    if (this.es('LOOP', 'WHILE', 'FOR')) return this.bucle();
    const tokens = this.hasta(';');
    this.come(';');
    return { tipo: 'simple' as const, tokens };
  }

  private bucle() {
    const apertura = this.actual;
    const cabecera = this.hasta('LOOP');
    this.come('LOOP');
    const cuerpo = this.sentencias();
    this.cierra('LOOP', 'A este bucle le falta su END LOOP.', apertura);
    return { tipo: 'bucle' as const, cabecera, cuerpo };
  }

  private si() {
    const apertura = this.actual;
    const condiciones: Token[][] = [];
    const cuerpos: Sentencia[][] = [];
    while (this.come('IF', 'ELSIF')) {
      condiciones.push(this.hasta('THEN'));
      this.come('THEN');
      cuerpos.push(this.sentencias());
      if (!this.es('ELSIF')) break;
    }
    if (this.come('ELSE')) cuerpos.push(this.sentencias());
    this.cierra('IF', 'A este IF le falta su END IF.', apertura);
    return { tipo: 'ramas' as const, condiciones, cuerpos };
  }

  private caso() {
    const apertura = this.actual;
    this.come('CASE');
    const condiciones = [this.hasta('WHEN')];
    const cuerpos: Sentencia[][] = [];
    while (this.come('WHEN')) {
      condiciones.push(this.hasta('THEN'));
      this.come('THEN');
      cuerpos.push(this.sentencias());
    }
    if (this.come('ELSE')) cuerpos.push(this.sentencias());
    this.cierra('CASE', 'A este CASE le falta su END CASE.', apertura);
    return { tipo: 'ramas' as const, condiciones, cuerpos };
  }

  private cierra(palabra: string, mensaje: string, apertura: Token | undefined): void {
    if (this.es('END') && this.esEn(1, palabra)) this.cierraSentencia();
    else this.avisa(mensaje, apertura);
  }
}
