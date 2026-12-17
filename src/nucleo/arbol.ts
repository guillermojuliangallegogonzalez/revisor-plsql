import type { Token } from './lexico.ts';

/** Una variable, constante, parámetro o cursor. */
export type Declaracion = {
  clase: 'variable' | 'constante' | 'parametro' | 'cursor' | 'otra';
  nombre: Token;
  /** Lo que sigue al nombre: tipo, valor inicial o consulta. */
  resto: Token[];
};

export type Simple = { tipo: 'simple'; tokens: Token[] };
export type Bucle = { tipo: 'bucle'; cabecera: Token[]; cuerpo: Sentencia[] };
/** IF y CASE: solo importa qué se evalúa y qué puede ejecutarse. */
export type Ramas = { tipo: 'ramas'; condiciones: Token[][]; cuerpos: Sentencia[][] };
export type Manejador = { cuando: Token; excepciones: Token[]; cuerpo: Sentencia[] };
export type Bloque = {
  tipo: 'bloque';
  declaraciones: Declaracion[];
  pragmas: Token[][];
  unidades: Unidad[];
  cuerpo: Sentencia[];
  manejadores: Manejador[];
  tokens: Token[];
};
export type Sentencia = (Simple | Bucle | Ramas | Bloque) & { inicio: Token; etiquetada: boolean };

export type Unidad = {
  clase: 'procedimiento' | 'funcion' | 'paquete' | 'disparador' | 'tipo' | 'anonimo';
  nombre: Token | undefined;
  parametros: Declaracion[];
  bloque: Bloque;
};

export type Programa = {
  unidades: Unidad[];
  /** SQL suelto, fuera de cualquier bloque. */
  sueltas: Sentencia[];
};
