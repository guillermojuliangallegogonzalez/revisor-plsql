import { es, type Contexto, type Regla } from './regla.ts';

const esAutonoma = ({ unidades, bloques }: Contexto) =>
  bloques.some((b) => b.pragmas.some((p) => es(p[0], 'AUTONOMOUS_TRANSACTION'))) ||
  unidades.at(-1)?.bloque.pragmas.some((p) => es(p[0], 'AUTONOMOUS_TRANSACTION')) === true;

export const commitEnBucle: Regla = {
  id: 'commit-en-bucle',
  gravedad: 'aviso',
  titulo: 'COMMIT dentro de un bucle',
  porque:
    'Si el bucle falla a la mitad, parte de los cambios ya está confirmada y no se puede deshacer. Además, confirmar mientras se recorre un cursor favorece el ORA-01555, y cada COMMIT espera al disco.',
  mal: `BEGIN
  FOR p IN (SELECT id FROM pedidos) LOOP
    archivar(p.id);
    COMMIT;
  END LOOP;
END;`,
  bien: `BEGIN
  FOR p IN (SELECT id FROM pedidos) LOOP
    archivar(p.id);
  END LOOP;
  COMMIT;
END;`,
  enTokens(tokens, contexto, avisar) {
    if (es(tokens[0], 'COMMIT') && contexto.bucles.length > 0) {
      avisar(tokens[0]!, 'Este COMMIT se repite en cada vuelta: si algo falla, los cambios quedan a medias.');
    }
  },
};

export const commitEnDisparador: Regla = {
  id: 'commit-en-disparador',
  gravedad: 'error',
  titulo: 'COMMIT o ROLLBACK en un disparador',
  porque:
    'El disparador forma parte de la transacción que lo activa y no puede cerrarla. Compila, pero falla con ORA-04092 la primera vez que se ejecuta.',
  mal: `CREATE OR REPLACE TRIGGER auditar_precio
AFTER UPDATE ON productos FOR EACH ROW
BEGIN
  INSERT INTO auditoria (producto, antes) VALUES (:OLD.id, :OLD.precio);
  COMMIT;
END;`,
  bien: `CREATE OR REPLACE TRIGGER auditar_precio
AFTER UPDATE ON productos FOR EACH ROW
BEGIN
  INSERT INTO auditoria (producto, antes) VALUES (:OLD.id, :OLD.precio);
END;`,
  enTokens(tokens, contexto, avisar) {
    if (!es(tokens[0], 'COMMIT', 'ROLLBACK')) return;
    if (contexto.unidades.some((u) => u.clase === 'disparador') && !esAutonoma(contexto)) {
      avisar(tokens[0]!, `Un disparador no puede hacer ${tokens[0]!.valor}: al ejecutarse dará ORA-04092.`);
    }
  },
};
