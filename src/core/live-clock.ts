/** Lo que hace falta de un `AudioContext`. */
export interface OutputClock {
  readonly currentTime: number;
  readonly outputLatency?: number;
  getOutputTimestamp?(): AudioTimestamp;
}

/** Lo que suele tardar en oírse en un Linux, en segundos. */
const LINUX_LATENCY = 0.03;

/**
 * Hasta el 163, un Firefox de Linux se queda colgado para siempre si, mientras suena, se le pregunta lo que tarda en oírse:
 * sus hilos se esperan en círculo (su fallo 2087988). A ese no se le pregunta.
 */
export function avoidHang(ctx: OutputClock, userAgent = navigator.userAgent): void {
  const version = /(X11|Linux).* Firefox\/(\d+)/.exec(userAgent)?.[2];
  if (!version || Number(version) > 163) return;
  Object.defineProperties(ctx, { outputLatency: { value: LINUX_LATENCY }, getOutputTimestamp: { value: undefined } });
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
/** Al arrancar el sonido, lo que tarda el navegador en saber cuándo se oye, en ms: mientras, dice de menos. */
const SETTLING = 200;
/** Si todas las medidas de este rato, en ms, van más tarde que lo recordado en más de `SLIP`, no es un salto: se ha parado. */
const [SURE, SLIP] = [250, 20];

/**
 * Lo que se oye a cada hora, sin saltos. El reloj del audio avanza a trozos (en Firefox, de 10 ms) y a veces se para un
 * momento y se pone al día: medido así, su diferencia con el de verdad solo puede salir de más. La buena es la menor del
 * último segundo. Si de verdad cambia, se ve en que ya ninguna es como la de antes, y si es poco, en un segundo se ha olvidado.
 */
export class HeardClock {
  /** De más antigua a más nueva, y cada una mayor que la anterior: la primera es la menor. */
  private shifts: { at: number; shift: number }[] = [];

  /** Desde cuándo van todas más tarde. */
  private slipped?: number;
  /** Desde cuándo anda el audio. */
  private since = -Infinity;

  /** Segundos que lo retrasan los efectos del mixer. */
  late = 0;

  constructor(private readonly ctx: OutputClock, private readonly now: () => number = () => performance.now()) {}

  /** Milisegundos que va el reloj de la página por delante de lo que se oye. Cuanto más se llame, mejor. */
  measure(): number {
    const now = this.now();
    const shift = now - audibleTime(this.ctx, now, now) * 1000;
    // El audio ha estado parado: lo anterior ya no vale.
    if (this.ctx.currentTime === 0 || (this.shifts.length > 0 && shift > this.shifts[0].shift + STOPPED)) this.since = now;
    if (now - this.since < SETTLING) this.shifts = [];
    while (this.shifts.length > 0 && this.shifts[0].at < now - MEMORY) this.shifts.shift();
    if (this.shifts.length === 0 || shift <= this.shifts[0].shift + SLIP) this.slipped = undefined;
    else if (now - (this.slipped ??= now) >= SURE) {
      const { slipped } = this;
      this.shifts = this.shifts.filter((s) => s.at >= slipped);
      this.slipped = undefined;
    }
    while (this.shifts.length > 0 && this.shifts.at(-1)!.shift >= shift) this.shifts.pop();
    this.shifts.push({ at: now, shift });
    return this.shifts[0].shift;
  }

  /** Instante del audio, en segundos, que se oye a esa hora, como `performance.now()`. */
  at(wallMs = this.now()): number { return (wallMs - this.measure()) / 1000 - this.late; }
}
