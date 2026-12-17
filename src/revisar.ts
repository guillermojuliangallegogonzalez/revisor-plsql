import { analizar } from './nucleo/analizador.ts';
import type { Bloque, Sentencia, Unidad } from './nucleo/arbol.ts';
import { creaLocalizador, type Comentario, type Token } from './nucleo/lexico.ts';
import { REGLAS } from './reglas/indice.ts';
import type { Avisar, Contexto, Gravedad, Regla } from './reglas/regla.ts';

export type Hallazgo = {
  /** Identificador de la regla, o «estructura» si el código está incompleto. */
  regla: string;
  gravedad: Gravedad;
  mensaje: string;
  inicio: number;
  fin: number;
  linea: number;
  columna: number;
};

const SIN_CONTEXTO: Contexto = { unidades: [], bloques: [], bucles: [] };

/** Revisa un archivo entero y devuelve los hallazgos por orden de aparición. */
export function revisar(codigo: string, reglas: readonly Regla[] = REGLAS): Hallazgo[] {
  const { programa, comentarios, problemas } = analizar(codigo);
  const localizar = creaLocalizador(codigo);
  const hallazgos = new Map<string, Hallazgo>();

  const anotar = (regla: string, gravedad: Gravedad, mensaje: string, inicio: number, fin: number): void => {
    // Un mismo punto puede visitarse desde dos sitios; se avisa una vez
    hallazgos.set(`${regla}:${inicio}`, { regla, gravedad, mensaje, inicio, fin, ...localizar(inicio) });
  };
  for (const p of problemas) anotar('estructura', 'error', p.mensaje, p.inicio, p.fin);

  const visitar = (visita: (regla: Regla, avisar: Avisar) => void): void => {
    for (const regla of reglas) {
      visita(regla, (donde, mensaje) => {
        const tokens = 'inicio' in donde ? [donde] : donde;
        anotar(regla.id, regla.gravedad, mensaje, tokens[0]!.inicio, tokens.at(-1)!.fin);
      });
    }
  };
  const enTokens = (tokens: readonly Token[], contexto: Contexto): void => {
    if (tokens.length > 0) visitar((regla, avisar) => regla.enTokens?.(tokens, contexto, avisar));
  };

  const enSentencias = (lista: readonly Sentencia[], contexto: Contexto): void => {
    visitar((regla, avisar) => regla.enSentencias?.(lista, contexto, avisar));
    for (const s of lista) {
      if (s.tipo === 'simple') enTokens(s.tokens, contexto);
      else if (s.tipo === 'bloque') enBloque(s, contexto);
      else if (s.tipo === 'bucle') {
        enTokens(s.cabecera, contexto);
        enSentencias(s.cuerpo, { ...contexto, bucles: [...contexto.bucles, s] });
      } else {
        for (const condicion of s.condiciones) enTokens(condicion, contexto);
        for (const cuerpo of s.cuerpos) enSentencias(cuerpo, contexto);
      }
    }
  };
  const enBloque = (bloque: Bloque, fuera: Contexto): void => {
    const contexto = { ...fuera, bloques: [...fuera.bloques, bloque] };
    for (const d of bloque.declaraciones) enTokens(d.resto, contexto);
    for (const u of bloque.unidades) enUnidad(u, contexto);
    enSentencias(bloque.cuerpo, contexto);
    for (const m of bloque.manejadores) {
      visitar((regla, avisar) => regla.enManejador?.(m, contexto, avisar));
      enSentencias(m.cuerpo, contexto);
    }
  };
  const enUnidad = (unidad: Unidad, fuera: Contexto): void => {
    // Un bucle de fuera no repite lo que hay dentro de un procedimiento local
    const contexto = { ...fuera, unidades: [...fuera.unidades, unidad], bucles: [] };
    visitar((regla, avisar) => regla.enUnidad?.(unidad, contexto, avisar));
    enBloque(unidad.bloque, contexto);
  };

  for (const unidad of programa.unidades) enUnidad(unidad, SIN_CONTEXTO);
  enSentencias(programa.sueltas, SIN_CONTEXTO);

  const ignorado = creaFiltro(comentarios, localizar);
  return [...hallazgos.values()].filter((h) => !ignorado(h)).sort((a, b) => a.inicio - b.inicio || a.regla.localeCompare(b.regla));
}

/**
 * «-- revisor: ignorar regla-a, regla-b» calla esas reglas en su línea y en la siguiente.
 * Sin nombres, las calla todas.
 */
function creaFiltro(comentarios: readonly Comentario[], localizar: (posicion: number) => { linea: number }) {
  const porLinea = new Map<number, string[]>();
  for (const { texto, inicio, fin } of comentarios) {
    const orden = /^\s*revisor:\s*ignorar\b([^\n]*)/i.exec(texto);
    if (!orden) continue;
    const reglas = orden[1]!.split(/[\s,]+/).filter(Boolean);
    for (const linea of new Set([localizar(inicio).linea, localizar(fin).linea + 1])) porLinea.set(linea, reglas);
  }
  return ({ regla, linea }: Hallazgo): boolean => {
    const reglas = porLinea.get(linea);
    return reglas !== undefined && regla !== 'estructura' && (reglas.length === 0 || reglas.includes(regla));
  };
}
