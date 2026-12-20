const WINDOW_MS = 2000;
const MAX_DELAY = 0.05;
const RESYNC = 0.1;

/**
 * Traduce la hora de una pulsación a un frame de audio, con retraso constante.
 *
 * El dispositivo pide el audio en bloques (10 ms en Windows). Empezar cada nota «cuanto
 * antes» la lleva al principio del bloque siguiente, y el retraso varía de un golpe a otro.
 * Aquí todas esperan lo que esperaría la peor, así que el ritmo se conserva.
 */
export class LiveClock {
  // Máximo del desfase audio - reloj en dos ventanas seguidas, para olvidar valores viejos.
  private current = -Infinity;
  private previous = -Infinity;
  private windowStart = 0;

  constructor(private readonly sampleRate: number) {}

  /** `endFrame`: el frame siguiente al último calculado. `wallMs`: la hora, como `Date.now()`. */
  observe(endFrame: number, wallMs: number): void {
    const offset = endFrame - this.frames(wallMs);
    if (offset < this.offset - RESYNC * this.sampleRate) {
      // El audio ha estado parado: lo anterior ya no vale.
      this.current = this.previous = -Infinity;
      this.windowStart = wallMs;
    } else if (Math.abs(wallMs - this.windowStart) > WINDOW_MS) {
      this.previous = this.current;
      this.current = -Infinity;
      this.windowStart = wallMs;
    }
    this.current = Math.max(this.current, offset);
  }

  frameAt(wallMs: number, nextFrame: number): number {
    const target = this.offset + this.frames(wallMs);
    return Math.round(Math.min(Math.max(target, nextFrame), nextFrame + MAX_DELAY * this.sampleRate));
  }

  private get offset(): number {
    return Math.max(this.current, this.previous);
  }

  private frames(ms: number): number {
    return (ms / 1000) * this.sampleRate;
  }
}

/** Lo que hace falta de un `AudioContext`. */
export interface OutputClock {
  readonly currentTime: number;
  readonly outputLatency?: number;
  getOutputTimestamp?(): AudioTimestamp;
}

/** Instante del audio, en segundos, que se estaba oyendo a esa hora. Las horas, como `performance.now()`. */
export function audibleTime(ctx: OutputClock, wallMs: number, now = performance.now()): number {
  const heard = ctx.currentTime - (ctx.outputLatency || 0);
  const { contextTime = 0, performanceTime = 0 } = ctx.getOutputTimestamp?.() ?? {};
  // Es más fino que `currentTime`, que va a saltos, pero hay navegadores que al principio no lo saben.
  const exact = contextTime + (now - performanceTime) / 1000;
  const base = performanceTime > 0 && Math.abs(exact - heard) < 0.25 ? exact : heard;
  return base + (wallMs - now) / 1000;
}
