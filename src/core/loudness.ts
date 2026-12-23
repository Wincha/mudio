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

/** Energía de cada décima de segundo, con todos los lados sumados. */
function energies({ channels, sampleRate }: SampleData): Float64Array {
  const step = Math.round(sampleRate / 10);
  const out = new Float64Array(Math.floor(channels[0].length / step));
  const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = weighting(sampleRate);
  for (const x of channels) {
    let [p1, p2, q1, q2] = [0, 0, 0, 0];
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let k = i * step; k < (i + 1) * step; k++) {
        const y = b0 * x[k] + p1;
        p1 = b1 * x[k] - a1 * y + p2;
        p2 = b2 * x[k] - a2 * y;
        const z = y + q1;
        q1 = -2 * y - c1 * z + q2;
        q2 = y - c2 * z;
        sum += z * z;
      }
      out[i] += sum / step;
    }
  }
  return out;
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

const TAPS = 12;
/** Los tres puntos entre cada dos muestras: lo que da el conversor al unirlas. */
const BETWEEN = [1, 2, 3].map((n) => Float64Array.from({ length: TAPS }, (_, k) => {
  const d = k - TAPS / 2 + 1 - n / 4;
  return (Math.sin(Math.PI * d) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos(Math.PI * d / (TAPS / 2)));
}));

export function truePeak({ channels }: SampleData): number {
  let top = 0;
  for (const x of channels) {
    let own = 0;
    for (let i = 0; i < x.length; i++) own = Math.max(own, Math.abs(x[i]));
    top = Math.max(top, own);
    // Entre dos muestras muy por debajo del pico no puede haber otro mayor.
    const worth = top * 0.6;
    for (let i = 0; i < x.length - 1; i++) {
      if (Math.abs(x[i]) < worth && Math.abs(x[i + 1]) < worth) continue;
      for (const taps of BETWEEN) {
        let sum = 0;
        for (let k = 0; k < TAPS; k++) sum += (x[i + k - TAPS / 2 + 1] ?? 0) * taps[k];
        top = Math.max(top, Math.abs(sum));
      }
    }
  }
  return 20 * Math.log10(top);
}

export function measure(audio: SampleData): Loudness {
  const energy = energies(audio);
  // Lo muy corto se mide entero, en vez de no medirse.
  const short = energy.length < 4;
  const blocks = short ? [energy.reduce((a, b) => a + b, 0) / Math.max(1, energy.length)] : windows(energy, 4);
  const mean = (all: number[]) => all.reduce((a, b) => a + b, 0) / all.length;
  const heard = blocks.filter((e) => level(e) > -70);
  const gate = heard.length > 0 ? level(mean(heard)) - 10 : 0;
  const kept = heard.filter((e) => level(e) > gate);
  return {
    integrated: kept.length > 0 ? level(mean(kept)) : -Infinity,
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
