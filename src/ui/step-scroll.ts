import { MAX_STEPS, STEPS } from '../core/step-sequencer.ts';

// Se mueve por tiempos enteros, para que los grupos de color no se descoloquen.
const BEAT = 4;
const LAST = MAX_STEPS - STEPS;

/** Barra bajo los pasos: elige qué 16 se ven. `moved` recibe el primero. */
export function createStepScroll(moved: (first: number) => void, hint: (text: string) => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'step-scroll';
  const bar = document.createElement('div');
  bar.className = 'track-bar';
  bar.tabIndex = 0;
  bar.setAttribute('role', 'scrollbar');
  bar.setAttribute('aria-label', 'Pasos a la vista');
  bar.setAttribute('aria-orientation', 'horizontal');
  bar.setAttribute('aria-valuemin', '1');
  bar.setAttribute('aria-valuemax', String(LAST + 1));
  const thumb = bar.appendChild(document.createElement('div'));
  thumb.className = 'thumb';

  let first = 0;
  const help = () => hint(`Pasos ${first + 1} a ${first + STEPS} de ${MAX_STEPS}. Arrastra para ver más`);
  const show = (next: number) => {
    const to = Math.max(0, Math.min(LAST, Math.round(next / BEAT) * BEAT));
    if (to !== first) {
      first = to;
      moved(first);
    }
    bar.setAttribute('aria-valuenow', String(first + 1));
    bar.style.setProperty('--at', String(first / LAST));
  };
  const arrow = (label: string, path: string, by: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = `<svg viewBox="0 0 12 12"><path d="${path}"/></svg>`;
    b.onclick = () => show(first + by);
    return b;
  };

  // Dónde se cogió el mando, desde su borde izquierdo.
  let grab = 0;
  bar.oncontextmenu = (e) => e.preventDefault();
  bar.onpointerdown = (e) => {
    if (e.button === 2) show(0);
    if (e.button !== 0) return;
    bar.setPointerCapture(e.pointerId);
    const box = thumb.getBoundingClientRect();
    const inside = e.clientX >= box.left && e.clientX <= box.right;
    grab = inside ? e.clientX - box.left : box.width / 2;
    if (!inside) drag(e);
  };
  const drag = (e: PointerEvent) => {
    const box = bar.getBoundingClientRect();
    show(((e.clientX - grab - box.left) / (box.width - thumb.offsetWidth)) * LAST);
    help();
  };
  bar.onpointermove = (e) => { if (bar.hasPointerCapture(e.pointerId)) drag(e); };
  bar.onkeydown = (e) => {
    const by = { ArrowLeft: -BEAT, ArrowRight: BEAT, PageUp: -STEPS, PageDown: STEPS, Home: -LAST, End: LAST }[e.key];
    if (!by || e.ctrlKey) return;
    e.preventDefault();
    show(first + by);
  };
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    show(first + Math.sign(e.deltaY || e.deltaX) * BEAT);
    help();
  }, { passive: false });
  el.onpointerenter = help;
  el.onpointerleave = () => hint('');

  el.append(arrow('Pasos anteriores', 'M8 2L4 6l4 4', -BEAT), bar, arrow('Pasos siguientes', 'M4 2l4 4-4 4', BEAT));
  show(0);
  return el;
}
