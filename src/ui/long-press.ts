const HOLD = 500;
// Un dedo nunca está quieto del todo.
export const SLACK = 10;

/** Opciones de un elemento: botón derecho o, con el dedo, mantener pulsado. El toque no cuenta además como clic. */
export function onMenu(el: HTMLElement, open: (x: number, y: number, target: Element) => void): void {
  // Android lanza además su `contextmenu`, antes o después: solo vale el primero de cada pulsación.
  let done = false;
  let stop = () => {};
  const run = (e: MouseEvent) => {
    if (done) return;
    done = true;
    stop();
    open(e.clientX, e.clientY, e.target as Element);
  };
  el.addEventListener('pointerdown', (e) => {
    done = false;
    stop = onLongPress(e, () => run(e));
  });
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    run(e);
    // Con el ratón o el teclado no hay ningún clic que esperar.
    if ((e as PointerEvent).pointerType !== 'touch') done = false;
  });
  el.addEventListener('click', (e) => {
    if (!done) return;
    done = false;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}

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
