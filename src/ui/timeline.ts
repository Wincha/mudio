import { barAround, barsUntil, meterZones, type Bar } from '../core/markers.ts';
import { STEPS } from '../core/notes.ts';
import { tag } from '../i18n/index.ts';
import { div } from './dom.ts';
import { createMover } from './mover.ts';
import { addScrollBars } from './scroll-bars.ts';
import { createSelect, type Choice } from './select.ts';
import { isMod } from './keys.ts';

/**
 * Píxeles que puede recorrer el cabezal: a la mayor ampliación, más de dos horas de canción. Chromium recorta lo que pase de
 * 33 millones de los de la pantalla, que son estos por su densidad y por lo que se amplíe la página: caben hasta 33 por cada uno.
 */
const FAR = 1e6;

/** Lo que se recuerda de una rejilla al cerrar su ventana y volver a abrirla. */
export interface View {
  /** Píxeles por paso. */
  px: number;
  /** Ajuste a la rejilla, en pasos. */
  snap: number;
  left: number;
  top: number;
}

export interface Timeline {
  scroll: HTMLElement;
  ruler: HTMLElement;
  /** Capa de la regla para lo que se pone encima de los números (los marcadores), que no se borra al redibujarla. */
  marks: HTMLElement;
  heads: HTMLElement;
  lanes: HTMLElement;
  playhead: HTMLElement;
  /** Desplegable del ajuste. */
  snap: HTMLElement;
  /** Compases de 16 pasos que se ven. Si han cambiado de sitio, se numeran de nuevo. */
  setBars(count: number): void;
  setPosition(step: number): void;
  /** Al nivel de zoom siguiente o anterior. El punto `clientX`, si no el centro, no se mueve. */
  zoom(by: 1 | -1, clientX?: number): void;
  /** A esos píxeles por paso, sin salirse de los niveles que hay. */
  zoomTo(px: number, clientX?: number): void;
  /** Paso y fila bajo el puntero. */
  at(e: MouseEvent): { step: number; row: number };
  /** Ajusta a la rejilla, redondeando como se diga. */
  grid(step: number, how: (x: number) => number): number;
  /** Lo que mide la rejilla en ese paso: con el ajuste en «Compás», lo que dure el de ahí. */
  unit(step: number): number;
  /** Dónde empieza y dónde acaba el compás en que cae ese paso. */
  barAt(step: number): [number, number];
  /** Lo que se ve de la rejilla, a lo ancho y a lo alto: sin cabeceras, regla ni las barras para el dedo, que la tapan. */
  seen(): [number, number];
}

export interface TimelineOptions {
  rows: number;
  rowHeight: number;
  zooms: number[];
  snaps: Choice<number>[];
  /** Los compases que empiezan antes de ese paso. Sin ella, cada 16 pasos. */
  bars?: (until: number) => readonly Bar[];
  /** El zoom ha cambiado. */
  onZoom?(): void;
}

/** Rejilla con regla arriba, cabeceras a la izquierda y zoom: la base del playlist y del piano roll. */
export function createTimeline(view: View, { rows, rowHeight, zooms, snaps, bars: barsOf = (until) => barsUntil([], until), onZoom }: TimelineOptions): Timeline {
  const scroll = div('timeline');
  const ruler = div('ruler');
  const marks = div('marks');
  const heads = div('heads');
  const lanes = div('lanes');
  const playhead = div('playhead');
  /** Las líneas de fondo: un trozo por cada compás distinto. */
  const meters = div('meters');
  lanes.append(meters);
  scroll.append(div('corner'), ruler, heads, lanes);
  const refreshBars = matchMedia('(pointer: coarse)').matches ? addScrollBars(scroll) : () => {};
  const thick = scroll.querySelector<HTMLElement>('.scroll-y');
  scroll.style.setProperty('--row', String(rowHeight));
  lanes.style.height = `${rows * rowHeight}px`;

  const snap = document.createElement('div');
  snap.append(tag(document.createElement('span'), 'text', 'snap'),
    createSelect('snap', snaps, () => view.snap, (v) => { view.snap = v; }).el);

  let bars = 0;
  let zones = '';
  let position = 0;
  const head = createMover(playhead, 'translateX(0px)', `translateX(${FAR}px)`);
  function setPosition(step: number): void {
    position = step;
    playhead.dataset.step = String(step);
    // De píxel en píxel de la pantalla: recolocarlo entre medias no se ve, y cuesta lo mismo que moverlo.
    const ratio = devicePixelRatio || 1;
    head.to(Math.round(step * view.px * ratio) / ratio / FAR);
  }
  function layout(): void {
    scroll.style.setProperty('--px', String(view.px));
    scroll.style.setProperty('--width', `${bars * STEPS * view.px}px`);
    const every = view.px < 2 ? 4 : 1;
    const starts = barsOf(bars * STEPS);
    meters.replaceChildren(...meterZones(starts, bars * STEPS).map(({ start, end, bar, beat }) => {
      const zone = document.createElement('i');
      zone.style.cssText = `--start:${start};--length:${end - start};--bar-steps:${bar};--beat-steps:${beat}`;
      return zone;
    }));
    ruler.replaceChildren(...starts.filter(({ bar }) => (bar - 1) % every === 0).map(({ step, bar }) => {
      const number = document.createElement('span');
      if ((bar - 1) % 4 === 0) number.className = 'strong';
      number.textContent = String(bar);
      number.style.left = `${step * view.px}px`;
      return number;
    }), marks);
    setPosition(position);
    refreshBars();
  }

  function zoomTo(px: number, clientX?: number): void {
    const next = Math.max(zooms[0], Math.min(zooms.at(-1)!, px));
    if (next === view.px) return;
    const box = scroll.getBoundingClientRect();
    const x = (clientX ?? (box.left + heads.offsetWidth + box.right) / 2) - lanes.getBoundingClientRect().left;
    const grow = next / view.px;
    view.px = next;
    layout();
    onZoom?.();
    scroll.scrollLeft += x * (grow - 1);
  }
  const zoom = (by: 1 | -1, clientX?: number) =>
    zoomTo((by > 0 ? zooms.find((z) => z > view.px) : zooms.findLast((z) => z < view.px)) ?? view.px, clientX);
  scroll.addEventListener('wheel', (e) => {
    if (!isMod(e)) return;
    e.preventDefault();
    if (e.deltaY !== 0) zoom(e.deltaY < 0 ? 1 : -1, e.clientX);
  }, { passive: false });
  const barAt = (step: number) => barAround(barsOf, step);
  const { left, top } = view;
  scroll.addEventListener('scroll', () => Object.assign(view, { left: scroll.scrollLeft, top: scroll.scrollTop }));
  // El desplazamiento no se puede poner hasta que esté en pantalla.
  requestAnimationFrame(() => scroll.scrollTo(left, top));

  return {
    scroll, ruler, marks, heads, lanes, playhead, snap, setPosition, zoom, zoomTo, barAt,
    setBars(count) {
      const now = JSON.stringify(meterZones(barsOf(count * STEPS), count * STEPS));
      if (now === zones) return;
      zones = now;
      bars = count;
      layout();
    },
    at(e) {
      const box = lanes.getBoundingClientRect();
      return {
        step: Math.max(0, (e.clientX - box.left) / view.px),
        row: Math.max(0, Math.min(rows - 1, Math.floor((e.clientY - box.top) / rowHeight))),
      };
    },
    grid(step, how) {
      if (view.snap !== STEPS) return Math.max(0, how(step / view.snap) * view.snap);
      const [start, end] = barAt(step);
      return how((step - start) / (end - start)) <= 0 ? start : end;
    },
    unit(step) {
      if (view.snap !== STEPS) return view.snap;
      const [start, end] = barAt(step);
      return end - start;
    },
    seen() {
      const bar = thick?.offsetWidth ?? 0;
      return [scroll.clientWidth - heads.offsetWidth - bar, scroll.clientHeight - ruler.offsetHeight - bar];
    },
  };
}
