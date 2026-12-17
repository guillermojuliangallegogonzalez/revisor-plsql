import { REGLAS } from './reglas/indice.ts';
import type { Hallazgo } from './revisar.ts';

export type Revisado = { archivo: string; codigo: string; hallazgos: Hallazgo[] };

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export function comoTexto(revisados: readonly Revisado[], conColor: boolean): string {
  const pinta = (codigo: number, texto: string) => (conColor ? `\u001b[${codigo}m${texto}\u001b[0m` : texto);
  const COLORES = { error: 31, aviso: 33, consejo: 36 } as const;
  const lineas: string[] = [];
  for (const { archivo, codigo, hallazgos } of revisados) {
    const fuente = codigo.split(/\r?\n/);
    for (const h of hallazgos) {
      const margen = String(h.linea).length;
      const linea = fuente[h.linea - 1] ?? '';
      const largo = Math.max(1, Math.min(h.fin - h.inicio, linea.length - h.columna + 1));
      // Se conservan los tabuladores para que la marca caiga en su sitio
      const sangria = linea.slice(0, h.columna - 1).replace(/[^\t]/g, ' ');
      lineas.push(
        `${pinta(1, `${archivo}:${h.linea}:${h.columna}`)}  ${pinta(COLORES[h.gravedad], h.gravedad)}  ${h.regla}`,
        `  ${h.mensaje}`,
        `  ${pinta(2, `${h.linea} │`)} ${linea}`,
        `  ${' '.repeat(margen)} ${pinta(2, '│')} ${sangria}${pinta(COLORES[h.gravedad], '^'.repeat(largo))}`,
        '',
      );
    }
  }
  const todos = revisados.flatMap((r) => r.hallazgos);
  const cuantos = (g: Hallazgo['gravedad']) => todos.filter((h) => h.gravedad === g).length;
  const enArchivos = plural(revisados.length, 'archivo', 'archivos');
  lineas.push(
    todos.length === 0
      ? `Nada que señalar en ${enArchivos}.`
      : `${plural(cuantos('error'), 'error', 'errores')}, ${plural(cuantos('aviso'), 'aviso', 'avisos')} y ${plural(cuantos('consejo'), 'consejo', 'consejos')} en ${enArchivos}.`,
  );
  return lineas.join('\n');
}

export function comoJson(revisados: readonly Revisado[]): string {
  return JSON.stringify(revisados.map(({ archivo, hallazgos }) => ({ archivo, hallazgos })), null, 2);
}

/** Órdenes que GitHub Actions convierte en notas sobre el código de la pull request. */
export function comoGithub(revisados: readonly Revisado[]): string {
  const NIVEL = { error: 'error', aviso: 'warning', consejo: 'notice' } as const;
  const texto = (s: string) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const propiedad = (s: string) => texto(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
  return revisados
    .flatMap(({ archivo, hallazgos }) =>
      hallazgos.map((h) => `::${NIVEL[h.gravedad]} file=${propiedad(archivo)},line=${h.linea},col=${h.columna},title=${propiedad(h.regla)}::${texto(h.mensaje)}`),
    )
    .join('\n');
}

export function listaDeReglas(): string {
  const ancho = Math.max(...REGLAS.map((r) => r.id.length));
  return REGLAS.map((r) => `${r.id.padEnd(ancho)}  ${r.gravedad.padEnd(7)}  ${r.titulo}`).join('\n');
}
