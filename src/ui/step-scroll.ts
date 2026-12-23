import { MAX_STEPS, STEPS } from '../core/notes.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { isMod } from './keys.ts';

// Se mueve por tiempos enteros, para que los grupos de color no se descoloquen.
const BEAT = 4;

/** Barra bajo los pasos: elige cuáles se ven. `moved` recibe el primero. */
export function createStepScroll(moved: (first: number) => void, hint: (text: string) => void): { el: HTMLElement; setVisible(count: number): void } {
  let visible = STEPS;
  const last = () => MAX_STEPS - visible;
  const el = document.createElement('div');
  el.className = 'step-scroll';
  const bar = document.createElement('div');
  bar.className = 'track-bar';
  bar.tabIndex = 0;
  bar.setAttribute('role', 'scrollbar');
  tag(bar, 'label', 'steps.view');
  bar.setAttribute('aria-orientation', 'horizontal');
  bar.setAttribute('aria-valuemin', '1');
  const thumb = bar.appendChild(document.createElement('div'));
  thumb.className = 'thumb';

  let first = 0;
  const help = () => hint(t('steps.tip', { from: first + 1, to: first + visible, n: MAX_STEPS }));
  const show = (next: number) => {
    const to = Math.max(0, Math.min(last(), Math.round(next / BEAT) * BEAT));
    if (to !== first) {
      first = to;
      moved(first);
    }
    bar.setAttribute('aria-valuemax', String(last() + 1));
    bar.setAttribute('aria-valuenow', String(first + 1));
    bar.style.setProperty('--at', String(first / last()));
  };
  const arrow = (label: Key, path: string, by: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    tag(tag(b, 'label', label), 'title', label);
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
    show(((e.clientX - grab - box.left) / (box.width - thumb.offsetWidth)) * last());
    help();
  };
  bar.onpointermove = (e) => { if (bar.hasPointerCapture(e.pointerId)) drag(e); };
  bar.onkeydown = (e) => {
    const by = { ArrowLeft: -BEAT, ArrowRight: BEAT, PageUp: -visible, PageDown: visible, Home: -MAX_STEPS, End: MAX_STEPS }[e.key];
    if (!by || isMod(e)) return;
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

  el.append(arrow('steps.previous', 'M8 2L4 6l4 4', -BEAT), bar, arrow('steps.next', 'M4 2l4 4-4 4', BEAT));
  show(0);
  return { el, setVisible(count) {
    visible = count;
    show(first);
  } };
}
