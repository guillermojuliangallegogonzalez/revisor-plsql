import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REGLAS } from '../src/reglas/indice.ts';
import { revisar } from '../src/revisar.ts';

const reglasDe = (codigo: string) => revisar(codigo).map((h) => h.regla);
const marcado = (codigo: string) => revisar(codigo).map((h) => codigo.slice(h.inicio, h.fin));

describe('los ejemplos de cada regla', () => {
  it.each(REGLAS.map((r) => [r.id, r] as const))('%s salta en el malo y calla en el bueno', (id, regla) => {
    expect(reglasDe(regla.mal)).toContain(id);
    // El ejemplo bueno no puede tener ningún otro fallo: alguien lo copiará
    expect(revisar(regla.bien)).toEqual([]);
  });
});

describe('errores-silenciados', () => {
  it('distingue no hacer nada de apuntarlo y seguir', () => {
    const con = (cuerpo: string) => revisar(`BEGIN x; EXCEPTION WHEN OTHERS THEN ${cuerpo} END;`)[0]?.mensaje;
    expect(con('NULL;')).toContain('sin dejar rastro');
    expect(con('apuntar(SQLERRM);')).toContain('no vuelve a lanzar');
    expect(con('IF grave THEN RAISE_APPLICATION_ERROR(-20001, SQLERRM); END IF;')).toBeUndefined();
  });

  it('deja en paz las excepciones concretas', () => {
    expect(reglasDe('BEGIN x; EXCEPTION WHEN NO_DATA_FOUND THEN NULL; END;')).toEqual([]);
  });
});

describe('inyeccion-sql', () => {
  const procedimiento = (cuerpo: string, variables = '') =>
    `CREATE PROCEDURE p(p_texto VARCHAR2, p_id NUMBER) IS ${variables} BEGIN ${cuerpo} END;`;

  it('sigue el valor a través de una variable', () => {
    const codigo = procedimiento(`v := 'SELECT 1 FROM t'; v := v || ' WHERE a = ' || p_texto; EXECUTE IMMEDIATE v;`, 'v VARCHAR2(99);');
    expect(reglasDe(codigo)).toEqual(['inyeccion-sql']);
    expect(marcado(codigo)).toEqual(['p_texto']);
  });

  it('mira también el valor inicial de la variable', () => {
    expect(reglasDe(procedimiento('EXECUTE IMMEDIATE v;', `v VARCHAR2(99) := 'DROP TABLE ' || p_texto;`))).toEqual(['inyeccion-sql']);
  });

  it.each([
    ['textos fijos', `EXECUTE IMMEDIATE 'TRUNCATE TABLE ' || 'temporal';`],
    ['números', `EXECUTE IMMEDIATE 'ALTER SEQUENCE s INCREMENT BY ' || p_id;`],
    ['DBMS_ASSERT', `EXECUTE IMMEDIATE 'DROP TABLE ' || DBMS_ASSERT.SIMPLE_SQL_NAME(p_texto);`],
    ['USING', `EXECUTE IMMEDIATE 'DELETE FROM t WHERE a = :a' USING p_texto || '%';`],
  ])('acepta %s', (_nombre, cuerpo) => {
    expect(reglasDe(procedimiento(cuerpo))).toEqual([]);
  });

  it('nombra entero lo que se pega', () => {
    const codigo = procedimiento(`EXECUTE IMMEDIATE 'GRANT SELECT ON t TO ' || fila.usuario;`);
    expect(marcado(codigo)).toEqual(['fila.usuario']);
    expect(revisar(codigo)[0]?.mensaje).toContain('«fila.usuario»');
  });

  it('vigila los cursores abiertos con texto, no los normales', () => {
    expect(reglasDe(procedimiento(`OPEN c FOR 'SELECT * FROM t WHERE a = ' || p_texto;`))).toEqual(['inyeccion-sql']);
    expect(reglasDe(procedimiento(`OPEN c FOR SELECT a || p_texto FROM t;`))).toEqual([]);
  });
});

describe('comparaciones', () => {
  it('no confunde asignar NULL con comparar', () => {
    expect(reglasDe(`BEGIN UPDATE t SET a = NULL, b = 2, c = NULL WHERE d = 1; END;`)).toEqual([]);
    expect(reglasDe(`BEGIN UPDATE t SET a = NULL WHERE b = NULL; END;`)).toEqual(['comparacion-con-null']);
    expect(reglasDe(`BEGIN UPDATE t SET a = CASE WHEN b = NULL THEN 1 ELSE 2 END, c = NULL; END;`)).toEqual(['comparacion-con-null']);
    expect(reglasDe(`BEGIN f(a => NULL); v := NULL; END;`)).toEqual([]);
  });

  it('mira también los IF y los WHILE', () => {
    expect(reglasDe('BEGIN IF a <> NULL THEN b; END IF; WHILE c = NULL LOOP d; END LOOP; END;')).toEqual(['comparacion-con-null', 'comparacion-con-null']);
  });

  it('explica cuándo el culpable es el nombre del parámetro', () => {
    const [hallazgo] = revisar('CREATE PROCEDURE p(id NUMBER) IS BEGIN DELETE FROM t WHERE id = id; END;');
    expect(hallazgo?.mensaje).toContain('un parámetro');
  });

  it.each(['a.id = b.id', 'a.id = id', 'id = id + 1', 'f.id = f.id_padre', 'total = total * 2'])('acepta %s', (condicion) => {
    expect(reglasDe(`BEGIN DELETE FROM t WHERE ${condicion}; END;`)).toEqual([]);
  });

  it('acepta SET a = a', () => {
    expect(reglasDe('BEGIN UPDATE t SET a = a WHERE b = 1; END;')).toEqual([]);
  });
});

describe('transacciones y bucles', () => {
  it('permite confirmar en un disparador autónomo', () => {
    const disparador = (pragma: string) => `CREATE TRIGGER t AFTER INSERT ON x DECLARE ${pragma} BEGIN COMMIT; END;`;
    expect(reglasDe(disparador(''))).toEqual(['commit-en-disparador']);
    expect(reglasDe(disparador('PRAGMA AUTONOMOUS_TRANSACTION;'))).toEqual([]);
  });

  it('entiende los disparadores compuestos', () => {
    const codigo = `CREATE TRIGGER t FOR INSERT ON x COMPOUND TRIGGER
      v_n NUMBER := 0;
      BEFORE EACH ROW IS BEGIN v_n := v_n + 1; END BEFORE EACH ROW;
      AFTER STATEMENT IS BEGIN COMMIT; END AFTER STATEMENT;
    END t;`;
    expect(reglasDe(codigo)).toEqual(['commit-en-disparador']);
  });

  it('no repite el aviso del SELECT que recorre el bucle', () => {
    expect(reglasDe('BEGIN FOR f IN (SELECT a FROM t) LOOP g(f.a); END LOOP; END;')).toEqual([]);
    expect(reglasDe('BEGIN FORALL i IN 1 .. 9 UPDATE t SET a = 1 WHERE b = v(i); END;')).toEqual([]);
  });

  it('un procedimiento local no está dentro del bucle que lo llama', () => {
    expect(reglasDe('DECLARE PROCEDURE p IS BEGIN COMMIT; END; BEGIN LOOP p; EXIT WHEN a; END LOOP; END;')).toEqual([]);
  });
});

describe('código que sobra', () => {
  it('EXIT WHEN no corta siempre', () => {
    expect(reglasDe('BEGIN LOOP EXIT WHEN a; b; END LOOP; END;')).toEqual([]);
    expect(reglasDe('BEGIN LOOP EXIT; b; END LOOP; END;')).toEqual(['codigo-inalcanzable']);
  });

  it('una etiqueta vuelve a hacer alcanzable el código', () => {
    expect(reglasDe('BEGIN RETURN; <<salida>> b; END;')).toEqual([]);
  });

  it('el campo de un registro no cuenta como uso de la variable', () => {
    expect(reglasDe('DECLARE total NUMBER; BEGIN f(fila.total); END;')).toEqual(['variable-sin-usar']);
  });

  it('lo que declara un paquete puede usarse desde fuera', () => {
    expect(reglasDe('CREATE PACKAGE p IS c_iva CONSTANT NUMBER := 21; PROCEDURE q(a NUMBER); END p;')).toEqual([]);
  });
});

describe('comentarios que callan reglas', () => {
  const codigo = (comentario: string) => `BEGIN\n  ${comentario}\n  DELETE FROM t WHERE a = NULL;\nEND;`;

  it('calla la regla nombrada en la línea siguiente', () => {
    expect(reglasDe(codigo('-- revisor: ignorar comparacion-con-null'))).toEqual([]);
    expect(reglasDe(codigo('/* revisor: ignorar */'))).toEqual([]);
  });

  it('no calla otras', () => {
    expect(reglasDe(codigo('-- revisor: ignorar sql-en-bucle'))).toEqual(['comparacion-con-null']);
  });
});

it('el README enumera todas las reglas con su gravedad', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  for (const r of REGLAS) expect(readme).toContain(`| \`${r.id}\` | ${r.titulo} | ${r.gravedad} |`);
});
