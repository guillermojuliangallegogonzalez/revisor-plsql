import type { Bloque, Bucle, Declaracion, Manejador, Sentencia, Unidad } from '../nucleo/arbol.ts';
import type { Token } from '../nucleo/lexico.ts';

export type Gravedad = 'error' | 'aviso' | 'consejo';

/** Lo que rodea a una sentencia. */
export type Contexto = {
  /** De fuera hacia dentro. */
  unidades: readonly Unidad[];
  bloques: readonly Bloque[];
  /** Bucles abiertos dentro de la unidad actual. */
  bucles: readonly Bucle[];
};

export type Avisar = (donde: Token | readonly Token[], mensaje: string) => void;

export type Regla = {
  id: string;
  gravedad: Gravedad;
  titulo: string;
  porque: string;
  mal: string;
  bien: string;
  /** Cada expresión o sentencia SQL: las simples, las condiciones y las cabeceras de bucle. */
  enTokens?: (tokens: readonly Token[], contexto: Contexto, avisar: Avisar) => void;
  enSentencias?: (lista: readonly Sentencia[], contexto: Contexto, avisar: Avisar) => void;
  enManejador?: (manejador: Manejador, contexto: Contexto, avisar: Avisar) => void;
  enUnidad?: (unidad: Unidad, contexto: Contexto, avisar: Avisar) => void;
};

/** Un signo o palabra reservada. Los textos y los nombres entre comillas no cuentan. */
export const es = (token: Token | undefined, ...valores: string[]): boolean =>
  token !== undefined && (token.tipo === 'palabra' || token.tipo === 'simbolo') && valores.includes(token.valor);

export const esNombre = (token: Token | undefined): boolean => token?.tipo === 'palabra' || token?.tipo === 'citada';

/** Busca una variable o un parámetro desde dentro hacia fuera, como hace PL/SQL. */
export function buscarDeclaracion(nombre: string, { unidades, bloques }: Contexto): Declaracion | undefined {
  const deBloques = bloques.flatMap((b) => b.declaraciones);
  const deUnidades = unidades.flatMap((u) => u.parametros);
  return [...deUnidades, ...deBloques].findLast((d) => d.nombre.valor === nombre);
}

/** Todas las sentencias simples, también las que están dentro de bucles, ramas y bloques. */
export function* simplesDe(lista: readonly Sentencia[]): Generator<readonly Token[]> {
  for (const s of lista) {
    if (s.tipo === 'simple') yield s.tokens;
    else if (s.tipo === 'bucle') yield* simplesDe(s.cuerpo);
    else if (s.tipo === 'ramas') for (const cuerpo of s.cuerpos) yield* simplesDe(cuerpo);
    else {
      yield* simplesDe(s.cuerpo);
      for (const m of s.manejadores) yield* simplesDe(m.cuerpo);
    }
  }
}
