import { fft } from './analyzer.ts';
import { gainTo, type Loudness } from './loudness.ts';

// Comparar la canción con otra ya acabada: la misma sonoridad para las dos, y en qué frecuencias se diferencian.

/** El centro de cada tercio de octava, en Hz. */
export const BANDS = [25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000,
  12500, 16000] as const;
/** Dónde acaban los graves y dónde los medios. */
const LOW = 200;
const HIGH = 4000;
const SIZE = 8192;
/** Por debajo de esto, en dB, no suena nada. */
const QUIET = -60;
/** Sin haber oído la canción, la referencia suena así, en LUFS. */
const CALM = -14;

/** Lo que suena de media en cada tercio de octava, sin contar los silencios. */
export class Balance {
  private readonly window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  private readonly re = new Float64Array(SIZE);
  private readonly im = new Float64Array(SIZE);
  private readonly block = new Float32Array(SIZE);
  /** A qué banda va cada frecuencia de la FFT. */
  private readonly place: Int8Array;
  private readonly power = new Float64Array(BANDS.length);
  private filled = 0;
  private blocks = 0;

  constructor(rate: number) {
    const edge = 2 ** (1 / 6);
    this.place = Int8Array.from({ length: SIZE / 2 }, (_, i) => BANDS.findIndex((hz) => i * rate / SIZE >= hz / edge && i * rate / SIZE < hz * edge));
  }

  push([l, r]: readonly [Float32Array, Float32Array]): void {
    for (let at = 0; at < l.length;) {
      const some = Math.min(l.length - at, SIZE - this.filled);
      for (let i = 0; i < some; i++) this.block[this.filled + i] = (l[at + i] + r[at + i]) / 2;
      this.filled += some;
      at += some;
      if (this.filled < SIZE) continue;
      this.filled = 0;
      this.add();
    }
  }

  private add(): void {
    let energy = 0;
    for (let i = 0; i < SIZE; i++) {
      energy += this.block[i] ** 2;
      this.re[i] = this.block[i] * this.window[i];
      this.im[i] = 0;
    }
    if (10 * Math.log10(energy / SIZE) < QUIET) return;
    fft(this.re, this.im);
    this.blocks++;
    // La ventana deja 3/8 de la energía, y la otra mitad del espectro es igual.
    const scale = 2 / (SIZE * SIZE * 0.375);
    this.place.forEach((band, i) => { if (band >= 0) this.power[band] += scale * (this.re[i] ** 2 + this.im[i] ** 2); });
  }

  /** En dB. Sin nada que haya sonado, menos infinito. */
  levels(): number[] {
    return Array.from(this.power, (p) => 10 * Math.log10(p / Math.max(1, this.blocks)));
  }
}

/** Lo que tiene de más una que otra en graves, medios y agudos, en dB. `louder`, lo que suena más alta entera: eso no cuenta. */
export function tilt(own: readonly number[], other: readonly number[], louder: number): [number, number, number] {
  const part = (levels: readonly number[], from: number, to: number) =>
    10 * Math.log10(levels.reduce((sum, db, i) => sum + (BANDS[i] >= from && BANDS[i] < to ? 10 ** (db / 10) : 0), 1e-12));
  const diff = (from: number, to: number) => part(own, from, to) - part(other, from, to) - louder;
  return [diff(0, LOW), diff(LOW, HIGH), diff(HIGH, Infinity)];
}

/** Cuánto se multiplica la referencia para sonar como la canción. */
export const matchGain = (song: number, reference: Loudness): number => 10 ** (gainTo(Number.isFinite(song) ? song : CALM, reference) / 20);

/** La sonoridad de la canción antes del volumen general, que también le llega a la referencia. */
export const heardLoudness = (lufs: number, volume: number): number => (volume > 0 ? lufs - 20 * Math.log10(volume) : -Infinity);
