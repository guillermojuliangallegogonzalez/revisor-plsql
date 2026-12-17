import { es, simplesDe, type Regla } from './regla.ts';

const relanza = (tokens: readonly { valor: string; tipo: string }[]) =>
  tokens.some((t) => t.tipo === 'palabra' && (t.valor === 'RAISE' || t.valor === 'RAISE_APPLICATION_ERROR'));

export const erroresSilenciados: Regla = {
  id: 'errores-silenciados',
  gravedad: 'error',
  titulo: 'Un error que nadie llega a ver',
  porque:
    'WHEN OTHERS captura cualquier fallo, también los que no esperabas. Si no se vuelve a lanzar, quien llama cree que todo ha ido bien y sigue adelante con datos a medias.',
  mal: `BEGIN
  cobrar(pedido => 42);
EXCEPTION
  WHEN OTHERS THEN
    NULL;
END;`,
  bien: `BEGIN
  cobrar(pedido => 42);
EXCEPTION
  WHEN OTHERS THEN
    registrar_error(SQLERRM);
    RAISE;
END;`,
  enManejador({ cuando, excepciones, cuerpo }, _contexto, avisar) {
    const otras = excepciones.find((t) => es(t, 'OTHERS'));
    if (!otras) return;
    const simples = [...simplesDe(cuerpo)];
    if (simples.some(relanza)) return;
    const vacio = simples.every((s) => es(s[0], 'NULL'));
    avisar(
      [cuando, otras],
      vacio
        ? 'Este WHEN OTHERS descarta cualquier error sin dejar rastro.'
        : 'Este WHEN OTHERS no vuelve a lanzar el error: quien llama creerá que ha ido bien.',
    );
  },
};

export const codigoInalcanzable: Regla = {
  id: 'codigo-inalcanzable',
  gravedad: 'aviso',
  titulo: 'Código que no se ejecuta nunca',
  porque: 'Lo que va detrás de un RETURN o un RAISE en la misma lista no se ejecuta. Suele ser un cambio a medias o una línea mal colocada.',
  mal: `BEGIN
  RETURN;
  avisar_al_cliente(7);
END;`,
  bien: `BEGIN
  avisar_al_cliente(7);
  RETURN;
END;`,
  enSentencias(lista, _contexto, avisar) {
    lista.forEach((s, i) => {
      const siguiente = lista[i + 1];
      // Con una etiqueta delante se puede llegar mediante GOTO
      if (s.tipo !== 'simple' || !siguiente || siguiente.etiquetada || siguiente.inicio.trasDirectiva) return;
      const [primero] = s.tokens;
      const salidaFija = es(primero, 'EXIT', 'CONTINUE') && !s.tokens.some((t) => es(t, 'WHEN'));
      if (salidaFija || es(primero, 'RETURN', 'RAISE', 'RAISE_APPLICATION_ERROR', 'GOTO')) {
        avisar(siguiente.inicio, `Esto no se ejecuta nunca: justo antes hay un ${primero!.valor}.`);
      }
    });
  },
};
