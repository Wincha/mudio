/**
 * Troceador de samples: parte el sample en trozos (por sus golpes, al tempo o en partes iguales) y cada nota, desde
 * C5, toca uno sin transponerlo. Los trozos son el segundo del sample en que empieza cada uno; acaba donde empieza el
 * siguiente, y el último, al final del fragmento.
 */

/** La nota del primer trozo. */
export const SLICE_ROOT = 60;
/** Los que caben hasta la última nota MIDI. */
export const MAX_SLICES = 128 - SLICE_ROOT;

export type SliceOptions =
  /** Por golpes: `sensitivity` de 0 a 1 (más, también los flojos) y `minimum`, segundos entre uno y el siguiente. */
  | { mode: 'transients'; sensitivity: number; minimum: number }
  /** Cada tantos pasos de semicorchea, al tempo. */
  | { mode: 'beats'; steps: number; tempo: number }
  | { mode: 'equal'; parts: number };
export const SLICE_MODES = ['transients', 'beats', 'equal'] as const;

/** Lo que se mira de cada vez al buscar golpes, en segundos. */
const HOP = 0.005;
/** Cuántos trozos de antes hacen de referencia para ver si sube. */
const BEFORE = 4;

const round = (x: number) => Math.round(x * 1e6) / 1e6;

/** Los trozos de `x` (mono) entre `start` y `end` segundos. El primero empieza siempre en `start`. */
export function sliceSample(x: Float32Array, rate: number, o: SliceOptions, cut: { start: number; end: number }): number[] {
  const length = x.length / rate;
  const start = Math.min(Math.max(0, cut.start), length);
  const end = Math.min(cut.end, length);
  if (!(end > start)) return [round(start)];
  const found: number[] = [];
  if (o.mode === 'equal') {
    const parts = Math.max(1, Math.round(o.parts));
    for (let i = 0; i < parts; i++) found.push(start + ((end - start) * i) / parts);
  } else if (o.mode === 'beats') {
    const every = (Math.max(1, o.steps) * 60) / o.tempo / 4;
    for (let t = start; t < end - 1e-9; t += every) found.push(t);
  } else {
    found.push(start, ...transients(x, rate, o, start, end));
  }
  return found.slice(0, MAX_SLICES).map(round);
}

/** Dónde entra un golpe: la energía sube de repente y llega cerca de lo más fuerte del fragmento. */
function transients(x: Float32Array, rate: number, o: { sensitivity: number; minimum: number }, start: number, end: number): number[] {
  const hop = Math.max(1, Math.round(rate * HOP));
  const from = Math.round(start * rate);
  const to = Math.round(end * rate);
  const levels: number[] = [];
  for (let at = from; at < to; at += hop) {
    let sum = 0;
    // La diferencia entre muestras: los golpes traen agudos, y así cuentan más que un bajo que sube despacio.
    for (let i = at; i < Math.min(at + hop, to); i++) {
      const d = x[i] - (i > 0 ? x[i - 1] : 0);
      sum += d * d;
    }
    levels.push(10 * Math.log10(sum / hop + 1e-12));
  }
  const sensitivity = Math.min(1, Math.max(0, o.sensitivity));
  const loudest = Math.max(...levels);
  // Con más sensibilidad, valen golpes más flojos y subidas más pequeñas.
  const floor = loudest - (6 + 60 * sensitivity);
  const rise = 12 - 8 * sensitivity;
  const found: number[] = [];
  let last = start;
  for (let k = 1; k < levels.length; k++) {
    const before = levels.slice(Math.max(0, k - BEFORE), k);
    const reference = before.reduce((a, b) => a + b, 0) / before.length;
    const t = start + (k * hop) / rate;
    if (levels[k] >= floor && levels[k] - reference >= rise && t - last >= o.minimum) {
      found.push(t);
      last = t;
    }
  }
  return found;
}

/** Lo que toca esa nota: de dónde a dónde del sample, en segundos. Fuera de los trozos, nada. */
export function sliceAt(slices: readonly number[], note: number, end: number): { start: number; end: number } | undefined {
  const i = note - SLICE_ROOT;
  if (i < 0 || i >= slices.length) return undefined;
  return { start: slices[i], end: slices[i + 1] ?? end };
}

/** Todos los trozos puestos en el patrón donde suenan en el sample, desde `origin` segundos, en pasos. */
export function sliceSteps(slices: readonly number[], end: number, stepSeconds: number, origin: number): { step: number; length: number; note: number }[] {
  return slices.map((s, i) => ({
    step: round((s - origin) / stepSeconds), length: round(((slices[i + 1] ?? end) - s) / stepSeconds), note: SLICE_ROOT + i,
  }));
}

/** Los trozos guardados, que pueden venir de cualquier sitio. */
export function readSlices(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0);
  return [...new Set(ok)].sort((a, b) => a - b).slice(0, MAX_SLICES);
}
