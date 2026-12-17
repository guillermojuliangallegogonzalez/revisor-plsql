import type { Token } from '../nucleo/lexico.ts';
import { buscarDeclaracion, es, esNombre, simplesDe, type Contexto, type Regla } from './regla.ts';

const NUMERICOS = new Set(['NUMBER', 'INTEGER', 'INT', 'PLS_INTEGER', 'BINARY_INTEGER', 'SIMPLE_INTEGER', 'NATURAL', 'POSITIVE', 'BOOLEAN', 'FLOAT']);

/** Parte una expresión por sus || de primer nivel. */
function operandos(tokens: readonly Token[]): Token[][] {
  const partes: Token[][] = [[]];
  let nivel = 0;
  for (const t of tokens) {
    if (es(t, '(')) nivel++;
    if (es(t, ')')) nivel--;
    if (nivel === 0 && es(t, '||')) partes.push([]);
    else partes.at(-1)!.push(t);
  }
  return partes;
}

/** Devuelve el nombre del primer trozo que puede traer SQL escrito por otra persona. */
function trozoPeligroso(tokens: readonly Token[], contexto: Contexto): Token[] | undefined {
  const partes = operandos(tokens);
  if (partes.length === 1) {
    const dentro = partes[0]!;
    // ('SELECT …' || x): se mira dentro del paréntesis
    return es(dentro[0], '(') && es(dentro.at(-1), ')') ? trozoPeligroso(dentro.slice(1, -1), contexto) : undefined;
  }
  return partes.map((parte) => origenPeligroso(parte, contexto)).find(Boolean);
}

function origenPeligroso(parte: readonly Token[], contexto: Contexto): Token[] | undefined {
  const [primero] = parte;
  if (!primero || parte.every((t) => t.tipo === 'texto' || t.tipo === 'numero')) return undefined;
  if (es(primero, '(')) return trozoPeligroso(parte, contexto) ?? origenPeligroso(parte.slice(1, -1), contexto);
  // DBMS_ASSERT valida el nombre antes de usarlo
  if (es(primero, 'DBMS_ASSERT') || (es(primero, 'SYS') && es(parte[2], 'DBMS_ASSERT'))) return undefined;
  if (parte.length === 1 && esNombre(primero)) {
    const declaracion = buscarDeclaracion(primero.valor, contexto);
    const tipo = declaracion?.resto.find((t) => !es(t, 'CONSTANT', 'IN', 'OUT', 'NOCOPY'));
    if (declaracion?.clase === 'constante' || (tipo && NUMERICOS.has(tipo.valor))) return undefined;
  }
  // «paquete.constante» o «fila.campo», sin los argumentos que vengan detrás
  const fin = parte.findIndex((t) => !esNombre(t) && !es(t, '.'));
  return parte.slice(0, fin === -1 ? undefined : Math.max(1, fin));
}

const escrito = (tokens: readonly Token[]) => tokens.map((t) => t.valor.toLowerCase()).join('');

/** La expresión que se ejecuta como SQL, si la sentencia es de ese tipo. */
function sqlDinamico(tokens: readonly Token[]): readonly Token[] | undefined {
  let desde = -1;
  if (es(tokens[0], 'EXECUTE') && es(tokens[1], 'IMMEDIATE')) desde = 2;
  else if (es(tokens[0], 'OPEN')) {
    const para = tokens.findIndex((t) => es(t, 'FOR'));
    if (para !== -1 && !es(tokens[para + 1], 'SELECT', 'WITH')) desde = para + 1;
  }
  if (desde === -1) return undefined;
  let nivel = 0;
  const fin = tokens.findIndex((t, i) => {
    if (i < desde) return false;
    if (es(t, '(')) nivel++;
    if (es(t, ')')) nivel--;
    return nivel === 0 && es(t, 'INTO', 'USING', 'RETURNING', 'RETURN', 'BULK');
  });
  return tokens.slice(desde, fin === -1 ? undefined : fin);
}

export const inyeccionSql: Regla = {
  id: 'inyeccion-sql',
  gravedad: 'error',
  titulo: 'SQL dinámico hecho pegando textos',
  porque:
    'Si una variable se pega dentro de la sentencia, quien controle su valor puede cambiar lo que hace. Los valores van con USING. Los nombres de tabla o columna, que no admiten USING, se validan con DBMS_ASSERT.',
  mal: `CREATE OR REPLACE PROCEDURE borrar_cliente(p_nombre VARCHAR2) IS
BEGIN
  EXECUTE IMMEDIATE 'DELETE FROM clientes WHERE nombre = ''' || p_nombre || '''';
END;`,
  bien: `CREATE OR REPLACE PROCEDURE borrar_cliente(p_nombre VARCHAR2) IS
BEGIN
  EXECUTE IMMEDIATE 'DELETE FROM clientes WHERE nombre = :nombre' USING p_nombre;
END;`,
  enTokens(tokens, contexto, avisar) {
    const sql = sqlDinamico(tokens);
    if (!sql) return;
    const directo = trozoPeligroso(sql, contexto);
    if (directo) {
      avisar(directo, `«${escrito(directo)}» se pega en el SQL tal cual: usa USING, o DBMS_ASSERT si es un nombre.`);
      return;
    }
    // EXECUTE IMMEDIATE v_sql: se busca dónde se ha ido formando v_sql
    const [variable] = sql;
    const unidad = contexto.unidades.at(-1);
    if (sql.length !== 1 || !variable || !esNombre(variable) || !unidad) return;
    const inicial = buscarDeclaracion(variable.valor, contexto)?.resto ?? [];
    const asignaciones = [...simplesDe(unidad.bloque.cuerpo)].filter((s) => s[0]?.valor === variable.valor && es(s[1], ':='));
    const valores = [inicial.slice(inicial.findIndex((t) => es(t, ':=')) + 1), ...asignaciones.map((s) => s.slice(2))];
    for (const valor of valores) {
      // «v := v || …» se refiere a sí misma: eso ya se mira en sus otras asignaciones
      const otros = operandos(valor).filter((p) => !(p.length === 1 && p[0]!.valor === variable.valor));
      if (operandos(valor).length < 2) continue;
      const peligro = otros.map((p) => origenPeligroso(p, contexto)).find(Boolean);
      if (peligro) {
        avisar(peligro, `«${escrito(peligro)}» acaba dentro de ${variable.valor.toLowerCase()}, que luego se ejecuta como SQL.`);
        return;
      }
    }
  },
};
