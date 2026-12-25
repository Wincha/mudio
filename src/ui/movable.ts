import { isTouch } from './layout.ts';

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
  /** La aparta de lo que hay a la izquierda del espacio de trabajo y, con el dedo, también del borde derecho. */
  uncover(): void;
  raise(): void;
}

/** El espacio de trabajo, en coordenadas de página. Con una consola más ancha que la pantalla, solo lo que cabe en esta. */
export function workspace(): { left: number; top: number; right: number; bottom: number } {
  const box = (document.getElementById('workspace') ?? document.documentElement).getBoundingClientRect();
  return { left: box.left + scrollX, top: box.top + scrollY, right: Math.min(box.right + scrollX, document.documentElement.clientWidth), bottom: box.bottom + scrollY };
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
  };
  const raise = () => { el.style.zIndex = String(++front); };

  let grab: { x: number; y: number } | undefined;
  title.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button, [role=slider]')) return;
    title.setPointerCapture(e.pointerId);
    grab = { x: e.clientX - left, y: e.clientY - top };
  });
  title.addEventListener('pointermove', (e) => {
    if (!grab) return;
    const w = workspace();
    const { width, height } = el.getBoundingClientRect();
    place(snap(e.clientX - grab.x, width, w.left, w.right), snap(e.clientY - grab.y, height, w.top, w.bottom));
  });
  title.addEventListener('lostpointercapture', () => {
    if (grab) moved?.();
    grab = undefined;
  });
  el.addEventListener('pointerdown', raise, true);

  return { get left() { return left; }, get top() { return top; }, place, put, uncover, raise };
}
