/** Lo menos que pasa entre dos fotogramas, en ms. Una pantalla de hasta 100 Hz los pinta todos. */
const LEAST = 9;
/** Y lo más, por lento que sea el equipo. */
const MOST = 66;

/**
 * El reloj de lo que se mueve sin parar: el medidor, el cabezal, el visualizador. En una pantalla rápida, uno de cada dos
 * fotogramas, o de tres: se ve igual y se gasta la mitad. Donde pintar cuesta mucho, menos: sin eso, un equipo lento se pasa
 * todo el tiempo pintando y tarda en hacer caso a lo que se pulsa. Va todo en los mismos, para que en los demás no haya nada que pintar.
 */
export function createFrames({ request, later, now, painted }: {
  request(run: FrameRequestCallback): unknown;
  later(run: () => void, ms: number): unknown;
  now(): number;
  /** Llama cuando el fotograma ya está pintado. */
  painted(run: () => void): unknown;
}) {
  const waiting = new Map<number, FrameRequestCallback>();
  /** La hora del último, y cuándo empezó de verdad. */
  let last = -Infinity;
  let began = -Infinity;
  let count = 0;
  let asked = false;
  /** Lo que cuesta un fotograma, con lo que tarda el navegador en pintarlo, y lo que se espera entre dos. */
  let cost = 0;
  let pace = LEAST;
  function spent(): void {
    // Poco a poco: uno que tarda porque se ha abierto algo no dice cómo es el equipo.
    cost += (Math.min(MOST, now() - began) - cost) * 0.1;
    // La mitad del tiempo, libre. Un poco menos de la cuenta, o por nada se perdería el fotograma que toca.
    pace = Math.max(LEAST, Math.min(MOST, cost * 2 - 2));
  }
  function ask(): void {
    if (asked || waiting.size === 0) return;
    asked = true;
    // Pedirlo ya y no hacer nada en él costaría casi lo mismo: el navegador repasa la página igual.
    const wait = began + pace - now();
    if (wait > 0) later(() => request(tick), wait);
    else request(tick);
  }
  function tick(at: number): void {
    // Con la página ocupada los fotogramas llegan tarde: aún puede ser el que se quería saltar.
    if (at - last < pace) {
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
    painted(spent);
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

const { port1, port2 } = new MessageChannel();
let after = () => {};
port1.onmessage = () => after();

export const { next: nextFrame, drop: dropFrame } = createFrames({
  request: (run) => requestAnimationFrame(run), later: (run, ms) => setTimeout(run, ms), now: () => performance.now(),
  // Un mensaje pedido en el fotograma llega en cuanto acaba de pintarse.
  painted: (run) => {
    after = run;
    port2.postMessage(0);
  },
});
