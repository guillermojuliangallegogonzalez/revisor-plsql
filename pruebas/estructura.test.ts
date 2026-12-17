import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { analizar } from '../src/nucleo/analizador.ts';
import { REGLAS } from '../src/reglas/indice.ts';
import { revisar } from '../src/revisar.ts';

const ejemplo = (nombre: string) => readFileSync(new URL(`../ejemplos/${nombre}`, import.meta.url), 'utf8');

/** Azar repetible: si una prueba falla, vuelve a fallar igual. */
function creaAzar(semilla: number) {
  let s = semilla;
  return (tope: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * tope);
  };
}

describe('estructura', () => {
  it('encuentra las unidades de un paquete', () => {
    const { programa, problemas } = analizar(ejemplo('facturacion.pkb'));
    expect(problemas).toEqual([]);
    expect(programa.unidades.map((u) => u.nombre?.valor)).toEqual(['FACTURACION']);
    expect(programa.unidades[0]!.bloque.unidades.map((u) => [u.clase, u.nombre?.valor])).toEqual([
      ['procedimiento', 'CERRAR_MES'],
      ['procedimiento', 'ANULAR'],
      ['funcion', 'CONTAR'],
    ]);
  });

  it('sigue el hilo con CASE dentro de expresiones y como sentencia', () => {
    const { programa, problemas } = analizar(`BEGIN
      IF CASE WHEN a THEN 1 ELSE 2 END = 1 THEN b; ELSIF c THEN d; ELSE e; END IF;
      CASE x WHEN 1 THEN f; g; ELSE h; END CASE;
      WHILE CASE WHEN a THEN TRUE END LOOP i; END LOOP;
    END;`);
    expect(problemas).toEqual([]);
    expect(programa.unidades[0]!.bloque.cuerpo.map((s) => [s.tipo, s.tipo === 'ramas' ? s.cuerpos.map((c) => c.length) : 0])).toEqual([
      ['ramas', [1, 1, 1]],
      ['ramas', [2, 1]],
      ['bucle', 0],
    ]);
  });

  it('salta las órdenes de SQL*Plus y el DDL', () => {
    const { programa, problemas } = analizar(`SET SERVEROUTPUT ON\nPROMPT it's fine\nCREATE TABLE t (a NUMBER);\nBEGIN NULL; END;\n/\n`.replace("it's", 'todo'));
    expect(problemas).toEqual([]);
    expect(programa.unidades).toHaveLength(1);
    expect(programa.sueltas).toEqual([]);
  });

  it('entiende el constructor de un tipo', () => {
    const codigo = `CREATE TYPE BODY t AS
      CONSTRUCTOR FUNCTION t(a NUMBER) RETURN SELF AS RESULT IS BEGIN SELF.a := a; RETURN; END;
      MEMBER FUNCTION b RETURN NUMBER IS BEGIN RETURN SELF.a; END;
    END;`;
    expect(revisar(codigo)).toEqual([]);
    expect(analizar(codigo).programa.unidades[0]!.bloque.unidades.map((u) => u.nombre?.valor)).toEqual(['T', 'B']);
  });

  it('lee todas las ramas de la compilación condicional', () => {
    const codigo = `CREATE FUNCTION f RETURN NUMBER IS BEGIN
      $IF $$rapido $THEN RETURN 1; $ELSIF a = NULL $THEN RETURN 2; $ELSE RETURN 3; $END
    END;`;
    expect(revisar(codigo)).toEqual([]);
    expect(analizar(codigo).programa.unidades[0]!.bloque.cuerpo).toHaveLength(3);
  });

  it.each([
    ['BEGIN a;', 'END'],
    ['BEGIN IF a THEN b; END;', 'END IF'],
    ['BEGIN LOOP a; END;', 'END LOOP'],
  ])('dice qué falta en %s', (codigo, falta) => {
    expect(revisar(codigo).map((h) => h.mensaje).join()).toContain(falta);
  });
});

describe('los archivos de ejemplo', () => {
  it('facturacion.pkb tiene justo los fallos que se esperan', () => {
    expect(revisar(ejemplo('facturacion.pkb')).map((h) => `${h.linea} ${h.regla}`)).toEqual([
      '7 variable-sin-usar',
      '10 sql-en-bucle',
      '12 sql-en-bucle',
      '15 commit-en-bucle',
      '18 errores-silenciados',
      '24 comparacion-consigo-misma',
      '24 comparacion-con-null',
      '32 inyeccion-sql',
      '35 codigo-inalcanzable',
    ]);
  });

  it('limpio.pkb no tiene ninguno', () => {
    expect(revisar(ejemplo('limpio.pkb'))).toEqual([]);
  });
});

describe('resistencia', () => {
  const fuentes = [ejemplo('facturacion.pkb'), ...REGLAS.flatMap((r) => [r.mal, r.bien])];

  it('termina y señala sitios que existen con 3.000 códigos rotos al azar', () => {
    const azar = creaAzar(7);
    for (let n = 0; n < 3000; n++) {
      const trozos = fuentes[azar(fuentes.length)]!.split(/(?<=\W)/);
      for (let k = azar(6); k >= 0; k--) {
        const i = azar(trozos.length);
        if (azar(2)) trozos.splice(i, 1 + azar(4));
        else trozos.splice(i, 0, trozos[azar(trozos.length)] ?? '');
      }
      const codigo = trozos.join('');
      for (const h of revisar(codigo)) {
        expect(h.inicio).toBeGreaterThanOrEqual(0);
        expect(h.fin).toBeGreaterThan(h.inicio);
        expect(h.fin).toBeLessThanOrEqual(codigo.length);
      }
    }
  });

  it('revisa 50.000 líneas sin eternizarse', () => {
    const cuerpo = Array.from({ length: 25_000 }, (_, i) => `  UPDATE t SET a = ${i}\n   WHERE b = ${i};`).join('\n');
    const antes = performance.now();
    expect(revisar(`BEGIN\n${cuerpo}\nEND;`)).toEqual([]);
    expect(performance.now() - antes).toBeLessThan(5000);
  });
});
