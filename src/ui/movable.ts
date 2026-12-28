import { isCompact, isTouch } from './layout.ts';

/** Lo que tiene que asomar del título para poder cogerlo. */
export const GRIP = 80;
// Distancia a la que un borde tira de la ventana.
const MAGNET = 12;
let front = 10;

export interface Movable {
  /** Posición en la página. */
  readonly left: number;
  readonly top: number;
  /** Coloca la ventana sin dejar que el título se salga del espacio de trabajo. */
  place(left: number, top: number): void;
  /** Igual, pero sin corregir nada. */
  put(left: number, top: number): void;
  /** La mete entera en el espacio de trabajo, si cabe y la página no crece. */
  contain(): void;
  /** Si asoma por un borde porque quien la usa la ha dejado así. */
  out: boolean;
  /** Deja de vigilarla. */
  forget(): void;
  /** La aparta de lo que hay a la izquierda del espacio de trabajo y, con el dedo, también del borde derecho. */
  uncover(): void;
  raise(): void;
}

/** El espacio de trabajo, en coordenadas de página. Con una consola más ancha que la pantalla, solo lo que cabe en esta. */
export function workspace(): { left: number; top: number; right: number; bottom: number } {
  const box = (document.getElementById('workspace') ?? document.documentElement).getBoundingClientRect();
  return { left: box.left + scrollX, top: box.top + scrollY, right: Math.min(box.right + scrollX, document.documentElement.clientWidth), bottom: box.bottom + scrollY };
}

/** Si la página crece con lo que se sale, con barras para llegar. Si no, todo se queda dentro del espacio de trabajo. */
export const grows = () => document.documentElement.hasAttribute('data-overflow');
/** Todo lo que se mueve, para volver a meterlo dentro cuando cambia el sitio que hay. */
const all = new Set<() => void>();
const check = () => { for (const fit of all) fit(); };
/** Cambia si la página crece. */
export function setGrows(on: boolean): void {
  document.documentElement.toggleAttribute('data-overflow', on);
  if (!on) scrollTo(0, 0);
  check();
}
/** Con el botón apretado se está moviendo o estirando algo: se mira al soltarlo. */
let pressed = false;
if (typeof addEventListener === 'function') {
  // Después de que se sepa si la pantalla ha pasado a ser pequeña: ahí no se mueve nada.
  addEventListener('resize', () => setTimeout(check));
  addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => {
    pressed = false;
    check();
  }, true);
}

/** Si alguno de los dos extremos está cerca de su borde, lo pega a él. */
function snap(at: number, size: number, low: number, high: number): number {
  if (Math.abs(at - low) < MAGNET) return low;
  if (Math.abs(at + size - high) < MAGNET) return high - size;
  return at;
}

/** Hace que `el` se arrastre por su título, se pegue a los bordes y pase delante al pulsarlo. */
export function makeMovable(el: HTMLElement, title: HTMLElement, moved?: () => void): Movable {
  let left = 0;
  let top = 0;
  const put = (x: number, y: number) => {
    left = x;
    top = y;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  };
  /** Si está entera a la vista. Quien la deja asomando por un borde, la quiere ahí: no se mueve sola. */
  let whole = true;
  const inside = (): [number, number] => {
    const w = workspace();
    return [Math.max(w.left, Math.min(left, w.right - el.offsetWidth)), Math.max(w.top, Math.min(top, Math.min(w.bottom, document.documentElement.clientHeight) - el.offsetHeight))];
  };
  const contain = () => {
    if (grows() || isCompact() || el.offsetWidth === 0) return;
    const [x, y] = inside();
    if (x !== left || y !== top) put(x, y);
    whole = true;
  };
  const fit = () => { if (whole && !pressed) contain(); };
  all.add(fit);
  const sizes = new ResizeObserver(fit);
  sizes.observe(el);
  const place = (x: number, y: number) => {
    const w = workspace();
    put(Math.max(w.left + GRIP - el.offsetWidth, Math.min(w.right - GRIP, x)),
      Math.max(w.top, Math.min(w.bottom - title.offsetHeight, y)));
  };
  const uncover = () => {
    // Con el dedo la página no se desplaza de lado (touch.css): lo que quepa se ve entero.
    const last = isTouch() ? scrollX + document.documentElement.clientWidth - el.offsetWidth : Infinity;
    const x = Math.max(workspace().left, Math.min(left, last));
    if (x !== left) place(x, top);
    fit();
  };
  const raise = () => { el.style.zIndex = String(++front); };

  let grab: { x: number; y: number } | undefined;
  title.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button, [role=slider]')) return;
    title.setPointerCapture(e.pointerId);
    grab = { x: e.clientX - left, y: e.clientY - top };
    // Mientras se lleva, y al soltarla, va donde se diga.
    whole = false;
  });
  title.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const w = workspace();
    const { width, height } = el.getBoundingClientRect();
    place(snap(e.clientX - grab.x, width, w.left, w.right), snap(e.clientY - grab.y, height, w.top, w.bottom));
  });
  title.addEventListener('lostpointercapture', () => {
    if (grab) {
      const [x, y] = inside();
      whole = x === left && y === top;
      moved?.();
    }
    grab = undefined;
  });
  el.addEventListener('pointerdown', raise, true);

  return { get left() { return left; }, get top() { return top; }, place, put, contain, uncover, raise,
    get out() { return !whole; }, set out(on) { whole = !on; },
    forget() { all.delete(fit); sizes.disconnect(); } };
}
