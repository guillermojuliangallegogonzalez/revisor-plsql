import type { Declaracion, Unidad } from '../nucleo/arbol.ts';
import type { Token } from '../nucleo/lexico.ts';
import { es, type Regla } from './regla.ts';

const seUsa = (declaracion: Declaracion, tokens: readonly Token[]): boolean =>
  tokens.some(
    (t, i) =>
      t !== declaracion.nombre &&
      t.valor === declaracion.nombre.valor &&
      (t.tipo === 'palabra' || t.tipo === 'citada') &&
      // En «fila.total», «total» es un campo y no la variable
      !es(tokens[i - 1], '.'),
  );

/** Lo que declara un paquete puede usarse desde otros archivos. */
const esPrivada = (unidad: Unidad) => unidad.clase !== 'paquete' && unidad.clase !== 'tipo';

export const variableSinUsar: Regla = {
  id: 'variable-sin-usar',
  gravedad: 'consejo',
  titulo: 'Una variable que nadie usa',
  porque: 'Quien lea el código buscará para qué sirve. A veces es un resto; otras, señal de que falta usar el resultado de algo.',
  mal: `DECLARE
  v_total NUMBER;
  v_descuento NUMBER := 0;
BEGIN
  SELECT SUM(importe) INTO v_total FROM lineas;
  mostrar(v_total);
END;`,
  bien: `DECLARE
  v_total NUMBER;
BEGIN
  SELECT SUM(importe) INTO v_total FROM lineas;
  mostrar(v_total);
END;`,
  enUnidad(unidad, _contexto, avisar) {
    if (!esPrivada(unidad)) return;
    for (const d of unidad.bloque.declaraciones) {
      if (d.clase === 'otra' || seUsa(d, unidad.bloque.tokens)) continue;
      const que = d.clase === 'constante' ? 'La constante' : d.clase === 'cursor' ? 'El cursor' : 'La variable';
      avisar(d.nombre, `${que} «${d.nombre.valor.toLowerCase()}» se declara y no se usa.`);
    }
  },
};
