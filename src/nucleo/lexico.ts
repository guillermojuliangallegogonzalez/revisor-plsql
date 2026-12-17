export type TipoToken = 'palabra' | 'citada' | 'texto' | 'numero' | 'simbolo' | 'enlace';

export type Token = {
  tipo: TipoToken;
  /** Las palabras, en mayúsculas: PL/SQL no distingue. El resto, tal cual. */
  valor: string;
  /** Posición en el código, en caracteres. `fin` no se incluye. */
  inicio: number;
  fin: number;
  /** Justo antes hay un $IF, $ELSE o $END: puede compilarse sin lo que lo precede. */
  trasDirectiva?: true;
};

export type Comentario = { texto: string; inicio: number; fin: number };
export type Lectura = { tokens: Token[]; comentarios: Comentario[]; errores: Problema[] };
export type Problema = { mensaje: string; inicio: number; fin: number };

const CIERRES: Record<string, string> = { '[': ']', '(': ')', '{': '}', '<': '>' };
const DOBLES = new Set([':=', '=>', '||', '<>', '!=', '^=', '~=', '<=', '>=', '..', '**', '<<', '>>']);

const DIRECTIVA = /\$(?:if|elsif|else|then|end|error)\b/iy;
const PALABRA = /(?:\$\$)?[\p{L}][\p{L}\p{N}_$#]*/uy;
const ENLACE = /:[\p{L}\p{N}][\p{L}\p{N}_$#]*/uy;
// El segundo punto de «1..10» no es del número
const NUMERO = /(?:\d+(?:\.(?!\.)\d*)?|\.\d+)(?:[eE][+-]?\d+)?[fFdD]?/y;

/** Parte el código en palabras, textos y signos. Nunca lanza: lo que no entiende lo anota. */
export function leer(codigo: string): Lectura {
  const tokens: Token[] = [];
  const comentarios: Comentario[] = [];
  const errores: Problema[] = [];
  let i = 0;
  let trasDirectiva = false;

  const coincide = (patron: RegExp): string | undefined => {
    patron.lastIndex = i;
    return patron.exec(codigo)?.[0];
  };
  const anadir = (tipo: TipoToken, fin: number, valor = codigo.slice(i, fin)): void => {
    tokens.push({ tipo, valor, inicio: i, fin, ...(trasDirectiva && { trasDirectiva }) });
    trasDirectiva = false;
    i = fin;
  };
  /** Final de un texto que empieza en `desde`; dos comillas seguidas son una comilla escrita. */
  const finDeTexto = (desde: number, comilla: string): number => {
    let j = desde;
    while (j < codigo.length) {
      if (codigo[j] !== comilla) j++;
      else if (codigo[j + 1] === comilla) j += 2;
      else return j + 1;
    }
    errores.push({ mensaje: 'Falta la comilla que cierra este texto.', inicio: desde - 1, fin: desde });
    return codigo.length;
  };

  while (i < codigo.length) {
    const c = codigo[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const dos = codigo.slice(i, i + 2);

    if (dos === '--') {
      const salto = codigo.indexOf('\n', i);
      const fin = salto === -1 ? codigo.length : salto;
      comentarios.push({ texto: codigo.slice(i + 2, fin), inicio: i, fin });
      i = fin;
      continue;
    }
    if (dos === '/*') {
      const cierre = codigo.indexOf('*/', i + 2);
      if (cierre === -1) errores.push({ mensaje: 'Este comentario no se cierra.', inicio: i, fin: i + 2 });
      const fin = cierre === -1 ? codigo.length : cierre + 2;
      comentarios.push({ texto: codigo.slice(i + 2, cierre === -1 ? fin : cierre), inicio: i, fin });
      i = fin;
      continue;
    }

    // q'[it's]' y nq'{...}': el delimitador lo elige quien escribe
    const alternativa = /[nN]?[qQ]'/y;
    alternativa.lastIndex = i;
    const apertura = alternativa.exec(codigo)?.[0];
    if (apertura) {
      const inicioTexto = i + apertura.length;
      const delimitador = codigo[inicioTexto] ?? '';
      const cierre = codigo.indexOf(`${CIERRES[delimitador] ?? delimitador}'`, inicioTexto + 1);
      if (cierre === -1) errores.push({ mensaje: 'Falta cerrar este texto.', inicio: i, fin: inicioTexto });
      anadir('texto', cierre === -1 ? codigo.length : cierre + 2);
      continue;
    }
    if (c === "'") {
      anadir('texto', finDeTexto(i + 1, "'"));
      continue;
    }
    if (/[nN]/.test(c) && codigo[i + 1] === "'") {
      anadir('texto', finDeTexto(i + 2, "'"));
      continue;
    }
    if (c === '"') {
      const fin = finDeTexto(i + 1, '"');
      anadir('citada', fin, codigo.slice(i + 1, fin - 1));
      continue;
    }

    // Compilación condicional: se leen todas las ramas y se descartan las condiciones
    const directiva = coincide(DIRECTIVA);
    if (directiva) {
      i += directiva.length;
      if (/if$/i.test(directiva)) {
        const entonces = /\$then\b/gi;
        entonces.lastIndex = i;
        if (entonces.exec(codigo)) i = entonces.lastIndex;
      }
      trasDirectiva = true;
      continue;
    }

    const palabra = coincide(PALABRA);
    if (palabra) {
      anadir('palabra', i + palabra.length, palabra.toUpperCase());
      continue;
    }
    const numero = coincide(NUMERO);
    if (numero) {
      anadir('numero', i + numero.length);
      continue;
    }
    if (DOBLES.has(dos)) {
      anadir('simbolo', i + 2);
      continue;
    }
    const enlace = coincide(ENLACE);
    if (enlace) {
      anadir('enlace', i + enlace.length, enlace.toUpperCase());
      continue;
    }
    anadir('simbolo', i + 1);
  }
  return { tokens, comentarios, errores };
}

/** Convierte una posición en línea y columna, las dos desde 1. */
export function creaLocalizador(codigo: string): (posicion: number) => { linea: number; columna: number } {
  const inicios = [0];
  for (let i = codigo.indexOf('\n'); i !== -1; i = codigo.indexOf('\n', i + 1)) inicios.push(i + 1);
  return (posicion) => {
    let bajo = 0;
    let alto = inicios.length - 1;
    while (bajo < alto) {
      const medio = Math.ceil((bajo + alto) / 2);
      if (inicios[medio]! <= posicion) bajo = medio;
      else alto = medio - 1;
    }
    return { linea: bajo + 1, columna: posicion - inicios[bajo]! + 1 };
  };
}
