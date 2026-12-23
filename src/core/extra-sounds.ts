import type { FontSample } from './sf2.ts';
import type { SampleData } from './types.ts';
import { ZONE, type Zone } from './zones.ts';

// Sonidos de fábrica que usan las canciones y no están en la lista de samples: uno largo para el granular y un piano de
// muchas muestras. Se calculan la primera vez que se piden. Se guardan por nombre, como los de `kit.ts`.

const RATE = 32000;

/** Suma a `out` un seno que se apaga, con una recurrencia: sin llamar al seno en cada muestra. */
function partial(out: Float32Array, freq: number, level: number, decay: number, phase = 0): void {
  if (freq > RATE * 0.45) return;
  const w = (2 * Math.PI * freq) / RATE;
  const fall = Math.exp(-1 / (decay * RATE));
  const a = 2 * Math.cos(w) * fall;
  const b = fall * fall;
  let y1 = (level * Math.sin(phase - w)) / fall;
  let y2 = (level * Math.sin(phase - 2 * w)) / b;
  for (let i = 0; i < out.length; i++) {
    const y = a * y1 - b * y2;
    out[i] += y;
    y2 = y1;
    y1 = y;
  }
}

/** Cristal frotado: un do con sus armónicos, cada uno a su ritmo, y distinto en cada lado. */
function glass(): SampleData {
  const side = (shift: number) => {
    const x = new Float32Array(RATE * 5);
    [1, 2, 3, 4.02, 5.01, 6.7, 8.1].forEach((n, i) => {
      for (const off of [-0.4, 0.5]) partial(x, 261.626 * n + off + shift * (i % 3), 0.14 / (i + 1) ** 0.8, 9 / (1 + i * 0.4), i * 1.7 + shift);
    });
    // Entra despacio y acaba en silencio.
    return x.map((v, i) => v * Math.min(1, i / (0.4 * RATE)) * Math.min(1, (x.length - i) / (0.3 * RATE)));
  };
  return { sampleRate: RATE, channels: [side(0), side(0.6)] };
}

/** Un piano sencillo: una muestra cada seis teclas, con sus dos cuerdas y su macillo, y más oscuro cuando se toca flojo. */
function piano(): SampleData {
  const samples: FontSample[] = [];
  const zones: Zone[] = [];
  for (let key = 27; key <= 99; key += 6) {
    const f = 440 * 2 ** ((key - 69) / 12);
    const last = 5 * Math.min(1.4, Math.max(0.25, (261.6 / f) ** 0.55));
    const x = new Float32Array(Math.round(RATE * Math.min(4.5, last * 1.4)));
    for (let n = 1; n <= 24; n++) {
      // Las cuerdas de verdad no dan armónicos exactos, y el macillo pega a un octavo de ellas.
      const freq = n * f * Math.sqrt(1 + 0.0004 * n * n);
      const level = (0.05 + Math.abs(Math.sin((n * Math.PI) / 8))) * n ** -1.15;
      const decay = last / (3 * (1 + 0.18 * n));
      partial(x, freq * 0.9998, level * 0.6, decay);
      partial(x, freq * 1.0002, level * 0.4, decay * 2.2);
    }
    // El golpe del macillo, con ruido de semilla fija.
    let seed = key;
    let low = 0;
    for (let i = 0; i < 0.03 * RATE; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      low += 0.12 * (seed / 2 ** 31 - low);
      x[i] += 0.8 * low * Math.exp(-i / (0.006 * RATE));
    }
    const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const pcm = Int16Array.from(x, (v, i) => Math.round((27000 * v * Math.min(1, i / 20) * Math.min(1, (x.length - i) / (0.2 * RATE))) / top));
    const zone: Zone = {
      ...ZONE, sample: samples.length, keyLow: key === 27 ? 0 : key - 3, keyHigh: key === 99 ? 127 : key + 2, root: key, end: pcm.length, release: 0.25,
      pan: (key - 63) / 120,
    };
    samples.push({ name: `Piano ${key}`, rate: RATE, pcm });
    zones.push(
      { ...zone, velocityHigh: 60, cutoff: Math.min(20000, 5 * f + 500) },
      { ...zone, velocityLow: 61, velocityHigh: 100, cutoff: Math.min(20000, 11 * f + 1200) },
      { ...zone, velocityLow: 101 },
    );
  }
  return { sampleRate: RATE, channels: [new Float32Array(1)], bank: { name: 'Piano', zones, samples } };
}

const EXTRAS: Record<string, () => SampleData> = { Glass: glass, Piano: piano };
/** Uno por su nombre, si lo hay. */
export const extraSound = (name: string): SampleData | undefined => (Object.hasOwn(EXTRAS, name) ? EXTRAS[name]() : undefined);
