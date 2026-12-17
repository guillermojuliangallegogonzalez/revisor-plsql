import { describe, expect, it } from 'vitest';
import { creaLocalizador, leer } from '../src/nucleo/lexico.ts';

const valores = (codigo: string) => leer(codigo).tokens.map((t) => t.valor);

describe('analizador léxico', () => {
  it('pasa las palabras a mayúsculas y respeta las citadas y los textos', () => {
    expect(valores(`begin v_a := "Nombre" || 'Hola'; end;`)).toEqual(['BEGIN', 'V_A', ':=', 'Nombre', '||', "'Hola'", ';', 'END', ';']);
  });

  it('entiende las comillas dobladas dentro de un texto', () => {
    expect(valores(`x := 'it''s';`)).toEqual(['X', ':=', `'it''s'`, ';']);
  });

  it.each([`q'[it's]'`, `q'{a;b}'`, `nq'!o'clock!'`, `Q'(--no es comentario)'`])('entiende el texto alternativo %s', (texto) => {
    expect(valores(`x := ${texto};`)).toEqual(['X', ':=', texto, ';']);
  });

  it('no confunde un rango con un número decimal', () => {
    expect(valores('FOR i IN 1..10')).toEqual(['FOR', 'I', 'IN', '1', '..', '10']);
    expect(valores('1.5e-3 + .5')).toEqual(['1.5e-3', '+', '.5']);
  });

  it('separa las variables de enlace de la asignación', () => {
    expect(valores(':NEW.id := :viejo')).toEqual([':NEW', '.', 'ID', ':=', ':VIEJO']);
  });

  it('aparta los comentarios', () => {
    const { tokens, comentarios } = leer('a -- uno\n/* dos\n tres */ b');
    expect(tokens.map((t) => t.valor)).toEqual(['A', 'B']);
    expect(comentarios.map((c) => c.texto)).toEqual([' uno', ' dos\n tres ']);
  });

  it('admite eñes y tildes en los nombres', () => {
    expect(valores('v_año := v_cañón')).toEqual(['V_AÑO', ':=', 'V_CAÑÓN']);
  });

  it.each([["x := 'abierto", 'comilla'], ['/* abierto', 'comentario'], ["q'[abierto", 'cerrar']])('señala lo que no se cierra: %s', (codigo, pista) => {
    expect(leer(codigo).errores.map((e) => e.mensaje).join()).toContain(pista);
  });

  it('convierte posiciones en líneas y columnas', () => {
    const localizar = creaLocalizador('ab\n\ncd');
    expect([0, 2, 3, 4, 5].map((p) => Object.values(localizar(p)).join(':'))).toEqual(['1:1', '1:3', '2:1', '3:1', '3:2']);
  });
});
