import { leer } from '../nucleo/lexico.ts';
import type { Hallazgo } from '../revisar.ts';

const RESERVADAS = new Set(
  `ALL AND AS BEGIN BETWEEN BODY BULK BY CASE CLOSE COLLECT COMMIT CONSTANT CREATE CURSOR DECLARE DEFAULT DELETE DISTINCT EACH ELSE ELSIF END EXCEPTION EXECUTE
  EXISTS EXIT FETCH FOR FORALL FROM FUNCTION GROUP HAVING IF IMMEDIATE IN INSERT INTO IS JOIN LEFT LIKE LIMIT LOOP MATCHED MERGE NOT NULL ON OPEN OR ORDER OTHERS
  OUT PACKAGE PRAGMA PROCEDURE RAISE REPLACE RETURN RETURNING ROLLBACK ROW SELECT SET TABLE THEN TRIGGER TYPE UNION UPDATE USING VALUES WHEN WHERE WHILE WITH AFTER BEFORE`.split(/\s+/),
);

/** Añade el código coloreado, con los hallazgos subrayados. Usa nodos de texto: el código nunca se interpreta como HTML. */
export function pintar(destino: HTMLElement, codigo: string, hallazgos: readonly Hallazgo[] = []): void {
  const { tokens, comentarios } = leer(codigo);
  const trozos = [
    ...comentarios.map((c) => ({ inicio: c.inicio, fin: c.fin, clase: 'comentario' })),
    ...tokens.flatMap((t) => {
      const clase = t.tipo === 'texto' ? 'texto' : t.tipo === 'numero' ? 'numero' : t.tipo === 'palabra' && RESERVADAS.has(t.valor) ? 'reservada' : undefined;
      return clase ? [{ inicio: t.inicio, fin: t.fin, clase }] : [];
    }),
  ].sort((a, b) => a.inicio - b.inicio);

  const cortes = new Set([0, codigo.length]);
  for (const { inicio, fin } of [...trozos, ...hallazgos]) cortes.add(inicio).add(fin);
  const puntos = [...cortes].sort((a, b) => a - b);

  const fragmento = document.createDocumentFragment();
  let t = 0;
  for (let i = 0; i + 1 < puntos.length; i++) {
    const inicio = puntos[i]!;
    const fin = puntos[i + 1]!;
    while (t < trozos.length && trozos[t]!.fin <= inicio) t++;
    const trozo = trozos[t] && trozos[t]!.inicio <= inicio ? trozos[t] : undefined;
    let nodo: Node = document.createTextNode(codigo.slice(inicio, fin));
    if (trozo) {
      const span = document.createElement('span');
      span.className = trozo.clase;
      span.append(nodo);
      nodo = span;
    }
    const indice = hallazgos.findIndex((h) => h.inicio <= inicio && fin <= h.fin);
    if (indice !== -1) {
      const marca = document.createElement('mark');
      marca.dataset.gravedad = hallazgos[indice]!.gravedad;
      marca.dataset.indice = String(indice);
      marca.append(nodo);
      nodo = marca;
    }
    fragmento.append(nodo);
  }
  destino.replaceChildren(fragmento);
}
