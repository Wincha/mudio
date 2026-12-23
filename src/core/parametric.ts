/**
 * El ecualizador paramétrico: sus bandas, y la curva que hacen, con las mismas cuentas que el motor
 * (`fx/parametric.rs` y `fx/filters.rs`). Puro.
 */

/** En el orden de `BAND_TYPES` del motor. Se guarda el lugar: solo se añade al final. */
export const BAND_TYPES = ['off', 'bell', 'lowShelf', 'highShelf', 'lowCut12', 'lowCut24', 'highCut12', 'highCut24', 'notch'] as const;
export type BandType = (typeof BAND_TYPES)[number];
export const BANDS = [1, 2, 3, 4, 5, 6, 7] as const;
type BandNumber = (typeof BANDS)[number];
export interface Band { type: BandType; freq: number; gain: number; q: number }

/** Si la ganancia le hace algo, y la anchura. */
export const usesGain = (type: BandType) => type === 'bell' || type === 'lowShelf' || type === 'highShelf';
export const usesQ = (type: BandType) => type !== 'off' && type !== 'lowShelf' && type !== 'highShelf';

const START: readonly [BandType, number][] = [['lowShelf', 80], ['bell', 200], ['bell', 500], ['bell', 1200], ['bell', 3000], ['bell', 6500], ['highShelf', 12000]];
export const [GAIN, Q_MIN, Q_MAX] = [18, 0.1, 20];
/** Los parámetros, banda a banda, en el orden del motor. */
const EACH = BANDS.flatMap((n) => {
  const [type, freq] = START[n - 1];
  return [
    { id: `type${n}` as `type${BandNumber}`, min: 0, max: BAND_TYPES.length - 1, reset: BAND_TYPES.indexOf(type), step: 1, choices: BAND_TYPES },
    { id: `freq${n}` as `freq${BandNumber}`, min: 20, max: 20000, reset: freq, unit: 'hertz' as const, exp: true },
    { id: `gain${n}` as `gain${BandNumber}`, min: -GAIN, max: GAIN, reset: 0, unit: 'decibels' as const, step: 0.1 },
    { id: `q${n}` as `q${BandNumber}`, min: Q_MIN, max: Q_MAX, reset: 1, unit: 'count' as const, exp: true },
  ];
});
/** Detrás, qué se ecualiza: los dos lados, lo del centro o lo que los distingue. */
export const PARAMETRIC_PARAMS = [...EACH, { id: 'place' as const, min: 0, max: 2, reset: 0, step: 1, choices: ['stereo', 'onlyMiddle', 'onlySides'] as const }];

export const bandOf = (params: Readonly<Record<string, number>>, n: number): Band =>
  ({ type: BAND_TYPES[params[`type${n}`]] ?? 'off', freq: params[`freq${n}`], gain: params[`gain${n}`], q: params[`q${n}`] });

type Biquad = readonly [b0: number, b1: number, b2: number, a0: number, a1: number, a2: number];
const FOURTH = [0.5411961, 1.306563];

function biquads({ type, freq, gain, q }: Band, rate: number): Biquad[] {
  const w = 2 * Math.PI * Math.min(freq, rate * 0.48) / rate;
  const [sin, cos] = [Math.sin(w), Math.cos(w)];
  const a = 10 ** (gain / 40);
  const cut = (high: boolean, q: number): Biquad => {
    const alpha = sin / (2 * q);
    const b = high ? 1 - cos : 1 + cos;
    return [b / 2, high ? b : -b, b / 2, 1 + alpha, -2 * cos, 1 - alpha];
  };
  const alpha = sin / (2 * q);
  switch (type) {
    case 'off': return [];
    case 'bell': return [[1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a]];
    case 'lowShelf':
    case 'highShelf': {
      const root = 2 * Math.sqrt(a) * sin * Math.SQRT1_2;
      const s = type === 'highShelf' ? -1 : 1;
      const [p, m] = [a + 1, a - 1];
      return [[a * (p - s * m * cos + root), s * 2 * a * (m - s * p * cos), a * (p - s * m * cos - root), p + s * m * cos + root, -s * 2 * (m + s * p * cos), p + s * m * cos - root]];
    }
    case 'notch': return [[1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha]];
    case 'lowCut12': return [cut(false, q)];
    case 'highCut12': return [cut(true, q)];
    default: return [cut(type === 'highCut24', FOURTH[0]), cut(type === 'highCut24', FOURTH[1] * q / Math.SQRT1_2)];
  }
}

/** Lo que sube o baja cada una de esas frecuencias, en dB, con todas las bandas. */
export function response(bands: readonly Band[], hz: Float64Array, rate: number): Float64Array {
  const all = bands.flatMap((b) => biquads(b, rate));
  return hz.map((f) => {
    const w = 2 * Math.PI * f / rate;
    const [c1, s1, c2, s2] = [Math.cos(w), Math.sin(w), Math.cos(2 * w), Math.sin(2 * w)];
    let db = 0;
    for (const [b0, b1, b2, a0, a1, a2] of all) {
      const over = (b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2;
      const under = (a0 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2;
      db += 10 * Math.log10(Math.max(1e-12, over / under));
    }
    return db;
  });
}
