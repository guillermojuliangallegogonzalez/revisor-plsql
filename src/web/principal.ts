import facturacion from '../../ejemplos/facturacion.pkb?raw';
import limpio from '../../ejemplos/limpio.pkb?raw';
import { REGLAS } from '../reglas/indice.ts';
import { revisar, type Hallazgo } from '../revisar.ts';
import { pintar } from './colores.ts';

const el = <T extends HTMLElement>(selector: string): T => document.querySelector<T>(selector)!;
const crea = <K extends keyof HTMLElementTagNameMap>(etiqueta: K, clase = '', texto = ''): HTMLElementTagNameMap[K] => {
  const nodo = document.createElement(etiqueta);
  if (clase) nodo.className = clase;
  if (texto) nodo.textContent = texto;
  return nodo;
};

const editor = el<HTMLTextAreaElement>('#editor');
const fondo = el('.lienzo pre');
const pintado = el('.lienzo code');
const numeros = el('.numeros');
const resumen = el('.resumen');
const lista = el('.hallazgos');
const ALTO_DE_LINEA = 24;

const regla = (id: string) => REGLAS.find((r) => r.id === id)!;
const EJEMPLOS = [
  { nombre: 'Un paquete con nueve fallos', codigo: facturacion },
  { nombre: 'El mismo, corregido', codigo: limpio },
  { nombre: 'Inyección de SQL', codigo: regla('inyeccion-sql').mal },
  { nombre: 'Borrar de más', codigo: regla('comparacion-consigo-misma').mal },
  { nombre: 'Disparador con COMMIT', codigo: regla('commit-en-disparador').mal },
];

// --- Revisión -------------------------------------------------------------------

function contar(hallazgos: readonly Hallazgo[]): string {
  if (editor.value.trim() === '') return 'Escribe o pega código para empezar.';
  if (hallazgos.length === 0) return 'Nada que señalar.';
  const formas = { error: ['error', 'errores'], aviso: ['aviso', 'avisos'], consejo: ['consejo', 'consejos'] } as const;
  const partes = (Object.keys(formas) as (keyof typeof formas)[]).flatMap((g) => {
    const n = hallazgos.filter((h) => h.gravedad === g).length;
    return n ? [`${n} ${formas[g][n === 1 ? 0 : 1]}`] : [];
  });
  return new Intl.ListFormat('es').format(partes);
}

function actualizar(): void {
  const codigo = editor.value;
  const hallazgos = revisar(codigo);
  // El salto final mantiene la altura igual que la del editor
  pintar(pintado, codigo, hallazgos);
  pintado.append('\n');

  const porLinea = new Map(hallazgos.toReversed().map((h) => [h.linea, h.gravedad]));
  numeros.replaceChildren(
    ...codigo.split('\n').flatMap((_, i) => {
      const gravedad = porLinea.get(i + 1);
      const numero = crea(gravedad ? 'b' : 'span', '', String(i + 1));
      if (gravedad) {
        numero.dataset.gravedad = gravedad;
        numero.style.color = 'var(--tono)';
      }
      return [numero, '\n'];
    }),
  );

  const texto = contar(hallazgos);
  if (resumen.textContent !== texto) resumen.textContent = texto;
  lista.replaceChildren(
    ...hallazgos.map((h, i) => {
      const boton = crea('button');
      boton.type = 'button';
      boton.dataset.gravedad = h.gravedad;
      const linea = crea('span', 'linea', `L${h.linea}`);
      boton.append(linea, crea('span', '', h.mensaje), crea('span', 'regla', `${h.gravedad}, ${h.regla}`));
      boton.addEventListener('click', () => irA(h));
      const resaltar = (si: boolean) =>
        pintado.querySelectorAll(`mark[data-indice='${i}']`).forEach((m) => m.classList.toggle('activo', si));
      for (const evento of ['mouseenter', 'focus']) boton.addEventListener(evento, () => resaltar(true));
      for (const evento of ['mouseleave', 'blur']) boton.addEventListener(evento, () => resaltar(false));
      const elemento = crea('li');
      elemento.append(boton);
      return elemento;
    }),
  );
  acompasar();
}

function irA(h: Hallazgo): void {
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(h.inicio, h.fin);
  editor.scrollTop = (h.linea - 1) * ALTO_DE_LINEA - editor.clientHeight / 2;
  editor.scrollLeft = 0;
  editor.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function acompasar(): void {
  fondo.scrollTop = editor.scrollTop;
  fondo.scrollLeft = editor.scrollLeft;
  numeros.scrollTop = editor.scrollTop;
}

let espera = 0;
editor.addEventListener('input', () => {
  marcarEjemplo(-1);
  // Lo escrito se ve al momento; la revisión espera a que pares
  pintar(pintado, editor.value);
  pintado.append('\n');
  clearTimeout(espera);
  espera = window.setTimeout(actualizar, 180);
});
editor.addEventListener('scroll', acompasar, { passive: true });

// --- Ejemplos y reglas ------------------------------------------------------------

function cargar(codigo: string): void {
  clearTimeout(espera);
  editor.value = codigo.trimEnd();
  editor.scrollTo(0, 0);
  actualizar();
}

const botones = EJEMPLOS.map(({ nombre, codigo }, i) => {
  const boton = crea('button', '', nombre);
  boton.type = 'button';
  boton.addEventListener('click', () => {
    cargar(codigo);
    marcarEjemplo(i);
  });
  return boton;
});
function marcarEjemplo(elegido: number): void {
  botones.forEach((b, i) => b.setAttribute('aria-pressed', String(i === elegido)));
}
el('.ejemplos').append(...botones);

el('.lista').append(
  ...REGLAS.map((r) => {
    const detalles = crea('details');
    const titulo = crea('summary', '', r.titulo);
    titulo.dataset.gravedad = r.gravedad;
    titulo.append(crea('span', '', r.gravedad));
    const pareja = crea('div', 'pareja');
    for (const [nombre, codigo] of [['Falla', r.mal], ['Bien', r.bien]] as const) {
      const lado = crea('div');
      const bloque = crea('pre');
      bloque.tabIndex = 0;
      bloque.setAttribute('aria-label', `${r.titulo}: ${nombre.toLowerCase()}`);
      bloque.setAttribute('role', 'region');
      pintar(bloque, codigo);
      lado.append(crea('h3', '', nombre), bloque);
      pareja.append(lado);
    }
    const probar = crea('button', 'probar', 'Probar en el editor');
    probar.type = 'button';
    probar.addEventListener('click', () => {
      cargar(r.mal);
      marcarEjemplo(-1);
      editor.focus({ preventScroll: true });
      el('.banco').scrollIntoView({ behavior: 'smooth' });
    });
    const detalle = crea('div', 'detalle');
    detalle.append(crea('p', '', r.porque), pareja, probar);
    detalles.append(titulo, detalle);
    return detalles;
  }),
);

cargar(facturacion);
marcarEjemplo(0);
