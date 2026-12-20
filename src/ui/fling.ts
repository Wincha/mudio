/** Milisegundos finales de un arrastre que cuentan para saber con qué velocidad se suelta. */
const RECENT = 100;
/** Cuánto tarda en frenar, en milisegundos. */
const BRAKE = 325;
/** Por debajo de esta velocidad, en píxeles por milisegundo, está parado. */
const STILL = 0.04;

export interface Fling {
  /** Desplaza con el dedo. */
  move(x: number, y: number, time: number): void;
  /** El dedo se levanta: si iba deprisa, sigue un poco solo. */
  release(time: number): void;
  /** Lo para. Dice si se estaba moviendo solo. */
  stop(): boolean;
}

/** Desplazar `scroll` arrastrando, con la inercia que tendría si lo hiciera el navegador. */
export function createFling(scroll: HTMLElement): Fling {
  let trail: { x: number; y: number; time: number }[] = [];
  let frame = 0;
  const stop = () => {
    const flying = frame !== 0;
    cancelAnimationFrame(frame);
    frame = 0;
    trail = [];
    return flying;
  };
  return {
    stop,
    move(x, y, time) {
      trail = [...trail.filter((p) => time - p.time < RECENT), { x, y, time }];
      scroll.scrollBy(x, y);
    },
    release(time) {
      const recent = trail.filter((p) => time - p.time < RECENT);
      stop();
      if (recent.length < 2) return;
      // Lo del primero se recorrió antes de que empiece la cuenta.
      const span = Math.max(16, time - recent[0].time);
      const speed = (axis: 'x' | 'y') => recent.slice(1).reduce((sum, p) => sum + p[axis], 0) / span;
      let [vx, vy] = [speed('x'), speed('y')];
      let [left, top] = [scroll.scrollLeft, scroll.scrollTop];
      let last = performance.now();
      const step = (now: number) => {
        const passed = Math.max(0, now - last);
        last = now;
        left += vx * passed;
        top += vy * passed;
        scroll.scrollTo(left, top);
        const slower = Math.exp(-passed / BRAKE);
        vx *= slower;
        vy *= slower;
        frame = Math.hypot(vx, vy) > STILL && scroll.isConnected ? requestAnimationFrame(step) : 0;
      };
      if (Math.hypot(vx, vy) > STILL) frame = requestAnimationFrame(step);
    },
  };
}
