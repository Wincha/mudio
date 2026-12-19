const HOLD = 500;
// Un dedo nunca está quieto del todo.
export const SLACK = 10;

/**
 * Con el dedo o el lápiz no hay botón derecho: hace `run` si se mantienen quietos desde ese
 * `pointerdown`. Devuelve cómo cancelarlo. No se usa `contextmenu` porque Safari no lo lanza en las tablets.
 */
export function onLongPress(down: PointerEvent, run: () => void): () => void {
  if (down.pointerType === 'mouse') return () => {};
  const over = new AbortController();
  const timer = setTimeout(() => {
    over.abort();
    run();
  }, HOLD);
  const cancel = () => {
    clearTimeout(timer);
    over.abort();
  };
  const on = (type: 'pointermove' | 'pointerup' | 'pointercancel', listener: (e: PointerEvent) => void) =>
    addEventListener(type, (e) => { if (e.pointerId === down.pointerId) listener(e); }, { capture: true, signal: over.signal });
  on('pointermove', (e) => { if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > SLACK) cancel(); });
  on('pointerup', cancel);
  on('pointercancel', cancel);
  return cancel;
}
