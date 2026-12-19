import { STEPS } from '../core/notes.ts';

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
  heads: HTMLElement;
  lanes: HTMLElement;
  playhead: HTMLElement;
  /** Desplegable del ajuste. */
  snap: HTMLElement;
  /** Compases que se ven. */
  setBars(count: number): void;
  setPosition(step: number): void;
  /** Paso y fila bajo el puntero. */
  at(e: MouseEvent): { step: number; row: number };
  /** Ajusta a la rejilla, redondeando como se diga. */
  grid(step: number, how: (x: number) => number): number;
}

function div(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

export interface TimelineOptions {
  rows: number;
  rowHeight: number;
  zooms: number[];
  snaps: (readonly [number, string])[];
  /** El zoom ha cambiado. */
  onZoom?(): void;
}

/** Rejilla con regla arriba, cabeceras a la izquierda y zoom: la base del playlist y del piano roll. */
export function createTimeline(view: View, { rows, rowHeight, zooms, snaps, onZoom }: TimelineOptions): Timeline {
  const scroll = div('timeline');
  const ruler = div('ruler');
  const heads = div('heads');
  const lanes = div('lanes');
  const playhead = div('playhead');
  scroll.append(div('corner'), ruler, heads, lanes);
  scroll.style.setProperty('--row', String(rowHeight));
  lanes.style.height = `${rows * rowHeight}px`;

  const select = document.createElement('select');
  for (const [value, text] of snaps) select.add(new Option(text, String(value)));
  select.value = String(view.snap);
  select.onchange = () => {
    view.snap = Number(select.value);
    // Si se queda el foco, el espacio abriría la lista en vez de reproducir.
    select.blur();
  };
  const snap = document.createElement('label');
  snap.append('Ajuste', select);

  let bars = 0;
  let position = 0;
  function setPosition(step: number): void {
    position = step;
    playhead.dataset.step = String(step);
    playhead.style.transform = `translateX(${step * view.px}px)`;
  }
  function layout(): void {
    scroll.style.setProperty('--px', String(view.px));
    scroll.style.setProperty('--width', `${bars * STEPS * view.px}px`);
    const every = view.px === 1 ? 4 : 1;
    ruler.replaceChildren(...Array.from({ length: Math.ceil(bars / every) }, (_, i) => {
      const number = document.createElement('span');
      if ((i * every) % 4 === 0) number.className = 'strong';
      number.textContent = String(i * every + 1);
      number.style.left = `${i * every * STEPS * view.px}px`;
      return number;
    }));
    setPosition(position);
  }

  scroll.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const x = e.clientX - lanes.getBoundingClientRect().left;
    const zoom = zooms.indexOf(view.px) - Math.sign(e.deltaY);
    const next = zooms[Math.max(0, Math.min(zooms.length - 1, zoom))];
    const grow = next / view.px;
    view.px = next;
    layout();
    onZoom?.();
    // El punto bajo el ratón no se mueve.
    scroll.scrollLeft += x * (grow - 1);
  }, { passive: false });
  const { left, top } = view;
  scroll.addEventListener('scroll', () => Object.assign(view, { left: scroll.scrollLeft, top: scroll.scrollTop }));
  // El desplazamiento no se puede poner hasta que esté en pantalla.
  requestAnimationFrame(() => scroll.scrollTo(left, top));

  return {
    scroll, ruler, heads, lanes, playhead, snap, setPosition,
    setBars(count) {
      if (count === bars) return;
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
    grid: (step, how) => Math.max(0, how(step / view.snap) * view.snap),
  };
}
