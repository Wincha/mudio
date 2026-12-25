import type { SampleData } from './types.ts';

/** Sonoridad de un audio ya hecho, como la miden las plataformas (ITU-R BS.1770-4 y EBU R 128). Pura. */
export interface Loudness {
  /** La de todo, en LUFS, sin contar los silencios. Sin nada que suene, menos infinito. */
  integrated: number;
  /** La mayor de tres segundos seguidos. */
  loudest: number;
  /** El pico de verdad, entre muestras incluido, en dBTP. */
  peak: number;
}

type Biquad = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];

/** El filtro que imita lo que oímos: realza los agudos, por la cabeza, y quita lo muy grave. */
function weighting(rate: number): Biquad[] {
  const shelf = Math.tan(Math.PI * 1681.974450955533 / rate);
  const [q1, high] = [0.7071752369554196, 10 ** (3.999843853973347 / 20)];
  const band = high ** 0.4996667741545416;
  const a = 1 + shelf / q1 + shelf * shelf;
  const low = Math.tan(Math.PI * 38.13547087602444 / rate);
  const q2 = 0.5003270373238773;
  const c = 1 + low / q2 + low * low;
  return [
    [(high + band * shelf / q1 + shelf * shelf) / a, 2 * (shelf * shelf - high) / a, (high - band * shelf / q1 + shelf * shelf) / a, 2 * (shelf * shelf - 1) / a, (1 - shelf / q1 + shelf * shelf) / a],
    [1, -2, 1, 2 * (low * low - 1) / c, (1 - low / q2 + low * low) / c],
  ];
}

/** Un lado ya filtrado, a trozos: recuerda por dónde iba. */
function weigher(rate: number): (x: Float32Array, from: number, to: number) => number {
  const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = weighting(rate);
  let kept = [0, 0, 0, 0];
  return (x, from, to) => {
    let [p1, p2, q1, q2] = kept;
    let sum = 0;
    for (let k = from; k < to; k++) {
      const y = b0 * x[k] + p1;
      p1 = b1 * x[k] - a1 * y + p2;
      p2 = b2 * x[k] - a2 * y;
      const z = y + q1;
      q1 = -2 * y - c1 * z + q2;
      q2 = y - c2 * z;
      sum += z * z;
    }
    kept = [p1, p2, q1, q2];
    return sum;
  };
}

/** Energía de cada décima de segundo, con todos los lados sumados. */
function energies({ channels, sampleRate }: SampleData): Float64Array {
  const step = Math.round(sampleRate / 10);
  const out = new Float64Array(Math.floor(channels[0].length / step));
  for (const x of channels) {
    const weigh = weigher(sampleRate);
    for (let i = 0; i < out.length; i++) out[i] += weigh(x, i * step, (i + 1) * step) / step;
  }
  return out;
}

/** La sonoridad de lo que va sonando: la de ahora (0,4 s), la de los últimos tres segundos y la de todo desde que empezó. */
export class LiveLoudness {
  private readonly step: number;
  private readonly sides: ReturnType<typeof weigher>[];
  private sum = 0;
  private filled = 0;
  private energy: number[] = [];
  /** Lo de tres segundos, a cada décima: para dibujarlo. */
  readonly history: number[] = [];

  constructor(rate: number) {
    this.step = Math.round(rate / 10);
    this.sides = [weigher(rate), weigher(rate)];
  }

  push(sides: readonly [Float32Array, Float32Array]): void {
    const { length } = sides[0];
    for (let at = 0; at < length;) {
      const to = Math.min(length, at + this.step - this.filled);
      sides.forEach((x, i) => { this.sum += this.sides[i](x, at, to); });
      this.filled += to - at;
      at = to;
      if (this.filled < this.step) continue;
      this.energy.push(this.sum / this.step);
      this.history.push(this.recent(30));
      [this.sum, this.filled] = [0, 0];
    }
  }

  private recent(tenths: number): number {
    const last = this.energy.slice(-tenths);
    return last.length > 0 ? level(last.reduce((a, b) => a + b, 0) / last.length) : -Infinity;
  }
  get now(): number { return this.recent(4); }
  get short(): number { return this.recent(30); }
  get integrated(): number { return gated(windows(Float64Array.from(this.energy), Math.min(4, Math.max(1, this.energy.length)))); }
}

const level = (energy: number) => -0.691 + 10 * Math.log10(energy);

/** La media de cada ventana de esas décimas, a cada décima. */
function windows(energy: Float64Array, length: number): number[] {
  const out: number[] = [];
  let sum = 0;
  energy.forEach((e, i) => {
    sum += e - (i >= length ? energy[i - length] : 0);
    if (i >= length - 1) out.push(Math.max(0, sum) / length);
  });
  return out;
}

/** La media de esas energías sin contar los silencios ni lo que queda muy por debajo. */
function gated(blocks: readonly number[]): number {
  const mean = (all: readonly number[]) => all.reduce((a, b) => a + b, 0) / all.length;
  const heard = blocks.filter((e) => level(e) > -70);
  const gate = heard.length > 0 ? level(mean(heard)) - 10 : 0;
  const kept = heard.filter((e) => level(e) > gate);
  return kept.length > 0 ? level(mean(kept)) : -Infinity;
}

const TAPS = 12;
/** Las muestras de antes que entran en cada punto. */
const BEFORE = TAPS / 2 - 1;
/** Los tres puntos entre cada dos muestras: lo que da el conversor al unirlas. */
const BETWEEN = [1, 2, 3].map((n) => Float64Array.from({ length: TAPS }, (_, k) => {
  const d = k - BEFORE - n / 4;
  return (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos(Math.PI * d / (TAPS / 2)));
}));

/** Lo más alto de los tres puntos que hay detrás de una muestra, con todas las que hacen falta. */
function between(x: Float32Array, i: number): number {
  let top = 0;
  for (const taps of BETWEEN) {
    let sum = 0;
    for (let k = 0; k < TAPS; k++) sum += x[i - BEFORE + k] * taps[k];
    top = Math.max(top, Math.abs(sum));
  }
  return top;
}

export function truePeak({ channels }: SampleData): number {
  let top = 0;
  for (const x of channels) {
    let own = 0;
    for (let i = 0; i < x.length; i++) own = Math.max(own, Math.abs(x[i]));
    top = Math.max(top, own);
    // Entre dos muestras muy por debajo del pico no puede haber otro mayor.
    const worth = top * 0.6;
    const inside = x.length - TAPS + BEFORE;
    for (let i = 0; i < x.length - 1; i++) {
      if (Math.abs(x[i]) < worth && Math.abs(x[i + 1]) < worth) continue;
      // Al principio y al final, con silencio alrededor.
      const near = i >= BEFORE && i <= inside ? x : Float32Array.from({ length: TAPS }, (_, k) => x[i - BEFORE + k] ?? 0);
      top = Math.max(top, between(near, near === x ? i : BEFORE));
    }
  }
  return 20 * Math.log10(top);
}

export function measure(audio: SampleData): Loudness {
  const energy = energies(audio);
  // Lo muy corto se mide entero, en vez de no medirse.
  const short = energy.length < 4;
  const blocks = short ? [energy.reduce((a, b) => a + b, 0) / Math.max(1, energy.length)] : windows(energy, 4);
  return {
    integrated: gated(blocks),
    loudest: Math.max(-Infinity, ...(energy.length < 30 ? blocks : windows(energy, 30)).map(level)),
    peak: truePeak(audio),
  };
}

/** Lo más alto que puede quedar el pico al llevarlo a un nivel: por encima, al comprimirlo para la red puede distorsionar. */
export const CEILING = -1;

/** Los dB que hay que subir o bajar para llegar a esos LUFS, sin que el pico pase del techo. */
export function gainTo(target: number, { integrated, peak }: Loudness): number {
  return Number.isFinite(integrated) ? Math.min(target - integrated, CEILING - peak) : 0;
}

export function amplify({ channels, sampleRate }: SampleData, db: number): SampleData {
  const gain = 10 ** (db / 20);
  return { sampleRate, channels: channels.map((x) => x.map((v) => v * gain)) };
}
