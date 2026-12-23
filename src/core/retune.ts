import { SCALES, type ScaleId } from './melody.ts';
import { HOP, melodyTrack } from './transcribe.ts';

/**
 * Editor de tono: las notas de una voz grabada, cada una con el tono que tiene y el que se quiere. El sonido lo calcula
 * `fx/retune.rs`, una vez, sobre el sample cargado y antes de sus efectos. Puro.
 */

export interface TunedNote {
  /** Segundos del sample. */
  start: number;
  end: number;
  /** El tono que tiene, en semitonos con decimales, y el que tiene que tener. */
  pitch: number;
  to: number;
  /** Cuánto queda de lo que se mueve dentro de la nota, el vibrato y lo que resbala: 0, nada; 1, como se cantó. */
  keep: number;
}

/** Lo más que se mueve una nota, en semitonos: más allá ya no suena a la misma voz. */
export const MOST_MOVE = 12;
/** Lo más corto que puede quedar al cortar, en segundos. */
const SHORTEST = 0.04;
/** Las que se leen de un archivo, como mucho. */
const MOST_NOTES = 20000;

/** Las notas que se oyen, cada una donde está, y el tono en cada mirada (cada `HOP` segundos), para dibujarlo. */
export function listenNotes(x: Float32Array, rate: number): { notes: TunedNote[]; contour: (number | undefined)[] } {
  const { spans, contour } = melodyTrack(x, rate);
  return { contour, notes: spans.map(({ start, end, pitch }) => ({ start, end, pitch, to: pitch, keep: 1 })) };
}

const same = (n: TunedNote) => Math.abs(n.to - n.pitch) < 1e-6 && n.keep === 1;
/** Si hay algo que calcular. */
export const changesTune = (notes: readonly TunedNote[] | undefined) => !!notes?.some((n) => !same(n));

/** Si suenan igual. */
export const sameTuned = (a: readonly TunedNote[] | undefined, b: readonly TunedNote[] | undefined) =>
  a === b || (!changesTune(a) && !changesTune(b)) || JSON.stringify(a) === JSON.stringify(b);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const within = (pitch: number, to: number) => clamp(to, Math.max(0, pitch - MOST_MOVE), Math.min(127, pitch + MOST_MOVE));

/** La nota de la escala que está más cerca. */
export function nearestIn(pitch: number, key: number, scale: ScaleId): number {
  const degrees: readonly number[] = SCALES[scale];
  let best = NaN;
  for (let n = Math.max(0, Math.floor(pitch) - 6); n <= Math.min(127, Math.ceil(pitch) + 6); n++) {
    if (degrees.includes((n - key + 120) % 12) && !(Math.abs(n - pitch) >= Math.abs(best - pitch))) best = n;
  }
  return best;
}

/** Lleva todas a la escala, o solo las elegidas. `amount`, de 0 (como se cantó) a 1 (en su sitio). */
export const correctAll = (notes: readonly TunedNote[], key: number, scale: ScaleId, amount: number, only?: ReadonlySet<number>): TunedNote[] =>
  notes.map((n, i) => (only && !only.has(i) ? n : { ...n, to: n.pitch + (nearestIn(n.pitch, key, scale) - n.pitch) * amount }));

/** Sube o baja las elegidas, a notas enteras; con `fine`, lo justo que se diga. */
export const moveNotes = (notes: readonly TunedNote[], chosen: ReadonlySet<number>, by: number, fine = false): TunedNote[] =>
  notes.map((n, i) => (chosen.has(i) ? { ...n, to: within(n.pitch, fine ? n.to + by : Math.round(n.to) + Math.round(by)) } : n));

/** El tono medio de un trozo. */
function middle(contour: readonly (number | undefined)[], from: number, to: number): number | undefined {
  const heard = contour.slice(Math.round(from / HOP), Math.round(to / HOP)).filter((p) => p !== undefined);
  return heard.length > 0 ? heard.reduce((a, b) => a + b, 0) / heard.length : undefined;
}
/** El trozo de una nota: con su propio tono, y movido lo mismo que ella. */
function part(n: TunedNote, start: number, end: number, contour: readonly (number | undefined)[]): TunedNote {
  const pitch = middle(contour, start, end) ?? n.pitch;
  return { ...n, start, end, pitch, to: within(pitch, pitch + n.to - n.pitch) };
}

/** La corta en dos por ahí. */
export function splitNote(notes: readonly TunedNote[], i: number, at: number, contour: readonly (number | undefined)[]): TunedNote[] {
  const n = notes[i];
  if (!n || at - n.start < SHORTEST || n.end - at < SHORTEST) return [...notes];
  return notes.toSpliced(i, 1, part(n, n.start, at, contour), part(n, at, n.end, contour));
}

/** La junta con la siguiente. */
export function joinNotes(notes: readonly TunedNote[], i: number, contour: readonly (number | undefined)[]): TunedNote[] {
  const [n, next] = [notes[i], notes[i + 1]];
  if (!n || !next) return [...notes];
  return notes.toSpliced(i, 2, part(n, n.start, next.end, contour));
}

/** Lee las de un archivo. Sin ninguna que valga, nada. */
export function readTuned(raw: unknown): TunedNote[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const notes = raw.slice(0, MOST_NOTES).flatMap((one): TunedNote[] => {
    const { start, end, pitch, to, keep } = (one ?? {}) as Record<string, unknown>;
    if (![start, end, pitch, to, keep].every((v) => typeof v === 'number' && Number.isFinite(v))) return [];
    const own = clamp(pitch as number, 0, 127);
    return [{ start: Math.max(0, start as number), end: end as number, pitch: own, to: within(own, to as number), keep: clamp(keep as number, 0, 1) }];
  }).sort((a, b) => a.start - b.start);
  // El motor las quiere seguidas: la que pisa a otra acaba donde empieza esa.
  const clean = notes.map((n, i) => ({ ...n, end: Math.min(n.end, notes[i + 1]?.start ?? Infinity) })).filter((n) => n.end > n.start);
  return clean.length > 0 ? clean : undefined;
}
