import type { PatternNote } from './notes.ts';

// Herramientas del piano roll sobre un grupo de notas: las elegidas o, si no hay, todas.
// Las que cambian notas lo hacen sobre las mismas; las que crean, las devuelven.

const HIGHEST = 127;
/** Lo que se tolera al comparar inicios, para que un acorde cuente como tal aunque no cuadre al milésimo. */
const SAME = 1e-6;

/** Cada inicio a la rejilla de `snap` pasos. La duración no cambia. */
export function quantize(notes: PatternNote[], snap: number): void {
  for (const n of notes) n.start = Math.round(n.start / snap) * snap;
}

/** Cada nota dura hasta la siguiente que empiece después. La última no cambia. */
export function legato(notes: PatternNote[]): void {
  const starts = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b);
  for (const n of notes) {
    const next = starts.find((s) => s > n.start + SAME);
    if (next !== undefined) n.length = next - n.start;
  }
}

/** Parte cada nota en trozos de `size` pasos. Un paso del rack no dura: se queda como está. */
export function chop(notes: readonly PatternNote[], size: number): PatternNote[] {
  return notes.flatMap((n) => {
    if (n.length <= 0) return [n];
    const pieces: PatternNote[] = [];
    for (let at = 0; at < n.length - SAME; at += size) {
      pieces.push({ ...n, start: n.start + at, length: Math.min(size, n.length - at) });
    }
    return pieces;
  });
}

/** Cada acorde se toca nota a nota, `delay` pasos después de la anterior: de la más grave a la más aguda (`up`) o al revés. */
export function strum(notes: PatternNote[], delay: number, way: 'up' | 'down'): void {
  const chords = Map.groupBy(notes, (n) => Math.round(n.start / SAME));
  for (const chord of chords.values()) {
    const order = chord.toSorted((a, b) => (way === 'up' ? a.note - b.note : b.note - a.note));
    order.forEach((n, i) => { n.start += i * delay; });
  }
}

/** Da la vuelta a las notas en el tiempo o en altura, sin salir de lo que ocupan. */
export function flip(notes: PatternNote[], axis: 'time' | 'pitch'): void {
  if (notes.length === 0) return;
  if (axis === 'pitch') {
    const sum = Math.min(...notes.map((n) => n.note)) + Math.max(...notes.map((n) => n.note));
    for (const n of notes) n.note = sum - n.note;
    return;
  }
  const sum = Math.min(...notes.map((n) => n.start)) + Math.max(...notes.map((n) => n.start + n.length));
  for (const n of notes) n.start = sum - n.start - n.length;
}

/** Intervalos de cada acorde, en semitonos sobre la nota que se tiene. Solo se usan aquí: se pueden cambiar. */
export const CHORDS = {
  major: [4, 7], minor: [3, 7], diminished: [3, 6], augmented: [4, 8], sus2: [2, 7], sus4: [5, 7],
  seventh: [4, 7, 10], major7: [4, 7, 11], minor7: [3, 7, 10], power: [7, 12],
} as const satisfies Record<string, readonly number[]>;
export type ChordName = keyof typeof CHORDS;

/** Las notas que hacen de cada una un acorde: encima, a la vez, iguales en todo lo demás. */
export function chord(notes: readonly PatternNote[], intervals: readonly number[]): PatternNote[] {
  return notes.flatMap((n) => intervals.filter((i) => n.note + i <= HIGHEST).map((i) => ({ ...n, note: n.note + i })));
}
