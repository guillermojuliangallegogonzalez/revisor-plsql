import type { Token } from '../nucleo/lexico.ts';
import { buscarDeclaracion, es, esNombre, type Regla } from './regla.ts';

export const sqlEnBucle: Regla = {
  id: 'sql-en-bucle',
  gravedad: 'aviso',
  titulo: 'Una sentencia SQL por cada vuelta',
  porque:
    'Cada vuelta salta del motor de PL/SQL al de SQL y vuelve. Con cien filas no se nota; con un millón son horas. Casi siempre se puede hacer con una sola sentencia, o con BULK COLLECT y FORALL.',
  mal: `BEGIN
  FOR l IN (SELECT producto, unidades FROM lineas) LOOP
    UPDATE productos SET stock = stock - l.unidades WHERE id = l.producto;
  END LOOP;
END;`,
  bien: `BEGIN
  MERGE INTO productos p
  USING (SELECT producto, SUM(unidades) AS unidades FROM lineas GROUP BY producto) l
  ON (p.id = l.producto)
  WHEN MATCHED THEN UPDATE SET p.stock = p.stock - l.unidades;
END;`,
  enTokens(tokens, { bucles }, avisar) {
    const [primero] = tokens;
    if (bucles.length > 0 && es(primero, 'SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE')) {
      avisar(primero!, `Este ${primero!.valor} se ejecuta una vez por vuelta. Prueba con una sola sentencia o con FORALL.`);
    }
  },
};

export const bulkSinLimite: Regla = {
  id: 'bulk-sin-limite',
  gravedad: 'aviso',
  titulo: 'BULK COLLECT sin límite',
  porque:
    'Sin LIMIT, el FETCH trae todas las filas a la memoria de la sesión. Funciona en desarrollo y tumba la sesión cuando la tabla crece.',
  mal: `DECLARE
  CURSOR c IS SELECT id FROM movimientos;
  TYPE t_ids IS TABLE OF movimientos.id%TYPE;
  v_ids t_ids;
BEGIN
  OPEN c;
  FETCH c BULK COLLECT INTO v_ids;
  CLOSE c;
END;`,
  bien: `DECLARE
  CURSOR c IS SELECT id FROM movimientos;
  TYPE t_ids IS TABLE OF movimientos.id%TYPE;
  v_ids t_ids;
BEGIN
  OPEN c;
  LOOP
    FETCH c BULK COLLECT INTO v_ids LIMIT 1000;
    EXIT WHEN v_ids.COUNT = 0;
    procesar(v_ids);
  END LOOP;
  CLOSE c;
END;`,
  enTokens(tokens, _contexto, avisar) {
    const bulk = tokens.findIndex((t, i) => es(t, 'BULK') && es(tokens[i + 1], 'COLLECT'));
    if (es(tokens[0], 'FETCH') && bulk !== -1 && !tokens.some((t) => es(t, 'LIMIT'))) {
      avisar([tokens[bulk]!, tokens[bulk + 1]!], 'Sin LIMIT, este FETCH carga todas las filas en memoria de una vez.');
    }
  },
};

/** Marca las igualdades que asignan en «UPDATE … SET columna = valor». */
function asignacionesDeSet(tokens: readonly Token[]): Set<Token> {
  const asignaciones = new Set<Token>();
  let nivel = 0;
  let nivelSet = -1;
  let casos = 0;
  let pendiente = false;
  for (const t of tokens) {
    if (es(t, '(')) nivel++;
    else if (es(t, ')')) {
      nivel--;
      if (nivel < nivelSet) nivelSet = -1;
    } else if (es(t, 'SET')) {
      nivelSet = nivel;
      casos = 0;
      pendiente = true;
    } else if (nivelSet === nivel) {
      if (es(t, 'CASE')) casos++;
      else if (es(t, 'END')) casos--;
      else if (casos > 0) continue;
      else if (es(t, 'WHERE', 'WHEN', 'RETURNING', 'DELETE')) nivelSet = -1;
      else if (es(t, ',')) pendiente = true;
      else if (es(t, '=') && pendiente) {
        asignaciones.add(t);
        pendiente = false;
      }
    }
  }
  return asignaciones;
}

export const comparacionConNull: Regla = {
  id: 'comparacion-con-null',
  gravedad: 'error',
  titulo: 'Comparar con NULL usando = o <>',
  porque:
    'En SQL, comparar algo con NULL no da ni verdadero ni falso: da desconocido. La condición no se cumple nunca, ni siquiera cuando el valor es NULL.',
  mal: `BEGIN
  DELETE FROM sesiones WHERE cerrada_en = NULL;
END;`,
  bien: `BEGIN
  DELETE FROM sesiones WHERE cerrada_en IS NULL;
END;`,
  enTokens(tokens, _contexto, avisar) {
    const asignaciones = asignacionesDeSet(tokens);
    tokens.forEach((t, i) => {
      if (!es(t, '=', '<>', '!=', '^=', '~=') || !es(tokens[i + 1], 'NULL') || asignaciones.has(t)) return;
      avisar([t, tokens[i + 1]!], `Esta condición no se cumple nunca. Usa ${es(t, '=') ? 'IS NULL' : 'IS NOT NULL'}.`);
    });
  },
};

/** Nombre completo (a, t.a, e.t.a) que termina o empieza en esa posición. */
function nombreCompleto(tokens: readonly Token[], desde: number, paso: 1 | -1): Token[] {
  const partes: Token[] = [];
  let i = desde;
  while (esNombre(tokens[i])) {
    partes.push(tokens[i]!);
    if (!es(tokens[i + paso], '.')) break;
    i += paso * 2;
  }
  return paso === 1 ? partes : partes.reverse();
}

export const comparacionConsigoMisma: Regla = {
  id: 'comparacion-consigo-misma',
  gravedad: 'error',
  titulo: 'Una columna comparada consigo misma',
  porque:
    'Cuando un parámetro se llama igual que una columna, dentro del SQL gana la columna. «WHERE id = id» se cumple en todas las filas y un borrado de una fila se convierte en un borrado de la tabla.',
  mal: `CREATE OR REPLACE PROCEDURE borrar_pedido(id NUMBER) IS
BEGIN
  DELETE FROM pedidos WHERE id = id;
END;`,
  bien: `CREATE OR REPLACE PROCEDURE borrar_pedido(p_id NUMBER) IS
BEGIN
  DELETE FROM pedidos WHERE id = p_id;
END;`,
  enTokens(tokens, contexto, avisar) {
    const asignaciones = asignacionesDeSet(tokens);
    tokens.forEach((t, i) => {
      if (!es(t, '=') || asignaciones.has(t)) return;
      const izquierda = nombreCompleto(tokens, i - 1, -1);
      const derecha = nombreCompleto(tokens, i + 1, 1);
      const fin = i + derecha.length * 2;
      if (derecha.length === 0 || izquierda.length !== derecha.length) return;
      if (!izquierda.every((parte, j) => parte.valor === derecha[j]!.valor)) return;
      // «a + b = b» o «f(x) = f» no son la misma cosa a los dos lados
      const antes = tokens[i - izquierda.length * 2];
      if (es(antes, '+', '-', '*', '/', '||') || es(tokens[fin], '(', '+', '-', '*', '/', '||', '%')) return;
      const nombre = izquierda.map((p) => p.valor.toLowerCase()).join('.');
      const declarada = derecha.length === 1 && buscarDeclaracion(derecha[0]!.valor, contexto);
      avisar(
        [izquierda[0]!, derecha.at(-1)!],
        declarada
          ? `«${nombre}» es a la vez una columna y ${declarada.clase === 'parametro' ? 'un parámetro' : 'una variable'}. Aquí gana la columna y se cumple en todas las filas.`
          : `«${nombre}» se compara consigo misma: se cumple siempre que no sea NULL.`,
      );
    });
  },
};

export const notInSubconsulta: Regla = {
  id: 'not-in-subconsulta',
  gravedad: 'consejo',
  titulo: 'NOT IN con una subconsulta',
  porque:
    'Basta con que la subconsulta devuelva un NULL para que NOT IN no encuentre ninguna fila. NOT EXISTS no tiene ese problema.',
  mal: `BEGIN
  DELETE FROM clientes WHERE id NOT IN (SELECT cliente FROM pedidos);
END;`,
  bien: `BEGIN
  DELETE FROM clientes c WHERE NOT EXISTS (SELECT 1 FROM pedidos p WHERE p.cliente = c.id);
END;`,
  enTokens(tokens, _contexto, avisar) {
    tokens.forEach((t, i) => {
      if (es(t, 'NOT') && es(tokens[i + 1], 'IN') && es(tokens[i + 2], '(') && es(tokens[i + 3], 'SELECT', 'WITH')) {
        avisar([t, tokens[i + 1]!], 'Si la subconsulta devuelve algún NULL, esto no encontrará ninguna fila.');
      }
    });
  },
};

export const selectAsterisco: Regla = {
  id: 'select-asterisco',
  gravedad: 'consejo',
  titulo: 'SELECT * en código guardado',
  porque:
    'El día que alguien añada una columna, el INTO dejará de encajar o se leerán datos que nadie usa. Con la lista de columnas, además, Oracle puede resolver la consulta solo con el índice.',
  mal: `DECLARE
  v_total NUMBER;
  v_fecha DATE;
BEGIN
  SELECT * INTO v_total, v_fecha FROM resumen;
  mostrar(v_total, v_fecha);
END;`,
  bien: `DECLARE
  v_total NUMBER;
  v_fecha DATE;
BEGIN
  SELECT total, fecha INTO v_total, v_fecha FROM resumen;
  mostrar(v_total, v_fecha);
END;`,
  enTokens(tokens, _contexto, avisar) {
    tokens.forEach((t, i) => {
      const sigue = es(tokens[i + 1], 'DISTINCT', 'ALL', 'UNIQUE') ? 2 : 1;
      if (!es(t, 'SELECT') || !es(tokens[i + sigue], '*')) return;
      // En EXISTS da igual lo que se seleccione
      if (es(tokens[i - 1], '(') && es(tokens[i - 2], 'EXISTS')) return;
      avisar([t, tokens[i + sigue]!], 'Escribe las columnas que necesitas: un cambio en la tabla puede romper esto.');
    });
  },
};
