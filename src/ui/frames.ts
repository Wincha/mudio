/** Lo menos que pasa entre dos fotogramas, en ms. Una pantalla de hasta 100 Hz los pinta todos. */
const LEAST = 9;

/**
 * El reloj de lo que se mueve sin parar: el medidor, el cabezal, el visualizador. En una pantalla rápida, uno de cada dos
 * fotogramas, o de tres: se ve igual y se gasta la mitad. Va todo en los mismos, para que en los demás no haya nada que pintar.
 */
export function createFrames({ request, later, now }: { request(run: FrameRequestCallback): unknown; later(run: () => void, ms: number): unknown; now(): number }) {
  const waiting = new Map<number, FrameRequestCallback>();
  /** La hora del último, y cuándo empezó de verdad. */
  let last = -Infinity;
  let began = -Infinity;
  let count = 0;
  let asked = false;
  function ask(): void {
    if (asked || waiting.size === 0) return;
    asked = true;
    // Pedirlo ya y no hacer nada en él costaría casi lo mismo: el navegador repasa la página igual.
    const wait = began + LEAST - now();
    if (wait > 0) later(() => request(tick), wait);
    else request(tick);
  }
  function tick(at: number): void {
    // Con la página ocupada los fotogramas llegan tarde: aún puede ser el que se quería saltar.
    if (at - last < LEAST) {
      request(tick);
      return;
    }
    [last, began] = [at, now()];
    // Lo que se pida mientras tanto es para el siguiente.
    for (const id of [...waiting.keys()]) {
      const run = waiting.get(id);
      waiting.delete(id);
      run?.(at);
    }
    asked = false;
    ask();
  }
  return {
    /** Como `requestAnimationFrame`. */
    next(run: FrameRequestCallback): number {
      waiting.set(++count, run);
      ask();
      return count;
    },
    /** Y como `cancelAnimationFrame`. */
    drop(id: number): void { waiting.delete(id); },
  };
}

export const { next: nextFrame, drop: dropFrame } = createFrames({
  request: (run) => requestAnimationFrame(run), later: (run, ms) => setTimeout(run, ms), now: () => performance.now(),
});
