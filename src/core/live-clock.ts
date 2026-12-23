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

/** Lo que se recuerda de lo que se llevan los dos relojes, en ms, y desde cuánto ya no es un salto sino una parada. */
const [MEMORY, STOPPED] = [1000, 100];

/**
 * Lo que se oye a cada hora, sin saltos. El reloj del audio avanza a trozos (en Firefox, de 10 ms) y a veces se para un
 * momento y se pone al día: medido así, su diferencia con el de verdad solo puede salir de más. La buena es la menor del
 * último segundo. Si de verdad cambia, en un segundo se ha olvidado la de antes.
 */
export class HeardClock {
  /** De más antigua a más nueva, y cada una mayor que la anterior: la primera es la menor. */
  private shifts: { at: number; shift: number }[] = [];

  /** Segundos que lo retrasan los efectos del mixer. */
  late = 0;

  constructor(private readonly ctx: OutputClock, private readonly now: () => number = () => performance.now()) {}

  /** Milisegundos que va el reloj de la página por delante de lo que se oye. Cuanto más se llame, mejor. */
  measure(): number {
    const now = this.now();
    const shift = now - audibleTime(this.ctx, now, now) * 1000;
    // El audio ha estado parado: lo anterior ya no vale.
    if (this.shifts.length > 0 && shift > this.shifts[0].shift + STOPPED) this.shifts = [];
    while (this.shifts.length > 0 && this.shifts[0].at < now - MEMORY) this.shifts.shift();
    while (this.shifts.length > 0 && this.shifts.at(-1)!.shift >= shift) this.shifts.pop();
    this.shifts.push({ at: now, shift });
    return this.shifts[0].shift;
  }

  /** Instante del audio, en segundos, que se oye a esa hora, como `performance.now()`. */
  at(wallMs = this.now()): number { return (wallMs - this.measure()) / 1000 - this.late; }
}
