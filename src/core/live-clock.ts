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
