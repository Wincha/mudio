/** Lo más bajo que se enseña, en decibelios. Por debajo, silencio. */
export const FLOOR = -60;
/** Decibelios por segundo. */
const FALL = 30;
/** Segundos que se queda quieta la marca del pico. */
const HOLD = 1;

export const toDb = (amplitude: number) => Math.max(FLOOR, 20 * Math.log10(amplitude));

/** Un pico que cae con el tiempo. */
class Falling {
  private db = FLOOR;
  private from = 0;

  constructor(private readonly wait: number) {}

  at(time: number): number {
    return Math.max(FLOOR, this.db - FALL * Math.max(0, time - this.from - this.wait));
  }

  feed(db: number, time: number): void {
    if (db < this.at(time)) return;
    this.db = db;
    this.from = time;
  }
}

/** Un lado del medidor: sube al instante y baja despacio, para que dé tiempo a verlo. Tiempos en segundos. */
export class MeterChannel {
  private readonly bar = new Falling(0);
  private readonly mark = new Falling(HOLD);

  /** Anota el pico, en amplitud, de lo que suena en ese instante. */
  feed(peak: number, time: number): void {
    this.bar.feed(toDb(peak), time);
    this.mark.feed(toDb(peak), time);
  }

  level(time: number): number { return this.bar.at(time); }
  hold(time: number): number { return this.mark.at(time); }
}
