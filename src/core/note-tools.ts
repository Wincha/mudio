import type { PatternNote } from './notes.ts';
import { burnNotes, NO_NOTE_FX, type ArpMode } from './note-fx.ts';

// Herramientas del piano roll sobre un grupo de notas: las elegidas o, si no hay, todas.
// Las que cambian notas lo hacen sobre las mismas; las que crean, las devuelven.

const HIGHEST = 127;
/** Lo que se tolera al comparar inicios, para que un acorde cuente como tal aunque no cuadre al milésimo. */
const SAME = 1e-6;

/** Cada inicio a la rejilla de `snap` pasos. La duración no cambia. */
export function quantize(notes: PatternNote[], snap: number): void {
  for (const n of notes) n.start = Math.round(n.start / snap) * snap;
}

/** Las que suenan: una que desliza cae dentro de otra, y no la corta. */
const sounding = (notes: readonly PatternNote[]) => notes.filter((n) => !n.slide);

/** Cada nota dura hasta la siguiente que empiece después. La última no cambia. */
export function legato(all: PatternNote[]): void {
  const notes = sounding(all);
  const starts = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b);
  for (const n of notes) {
    const next = starts.find((s) => s > n.start + SAME);
    if (next !== undefined) n.length = next - n.start;
  }
}

/** Parte cada nota en trozos de `size` pasos. Un paso del rack no dura: cuenta como uno entero. */
export function chop(notes: readonly PatternNote[], size: number): PatternNote[] {
  return notes.flatMap((n) => {
    const length = n.length || 1;
    if (size >= length) return [n];
    const pieces: PatternNote[] = [];
    for (let at = 0; at < length - SAME; at += size) {
      pieces.push({ ...n, start: n.start + at, length: Math.min(size, length - at) });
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

/** Las notas de cada tecla, por orden. */
const byKey = (notes: readonly PatternNote[]) =>
  Map.groupBy(sounding(notes).sort((a, b) => a.start - b.start || b.length - a.length), (n) => n.note).values();

/** Cada nota acaba donde empieza la siguiente de su tecla. De las que empiezan a la vez en la misma, se queda la más larga: devuelve las otras. */
export function unoverlap(notes: PatternNote[]): PatternNote[] {
  const gone: PatternNote[] = [];
  for (const key of byKey(notes)) {
    let last: PatternNote | undefined;
    for (const n of key) {
      if (last && Math.abs(n.start - last.start) < SAME) {
        gone.push(n);
        continue;
      }
      if (last && last.length > 0 && last.start + last.length > n.start + SAME) last.length = n.start - last.start;
      last = n;
    }
  }
  return gone;
}

/** Junta en una las notas de la misma tecla que acaban justo donde empieza la siguiente. Devuelve las que sobran. */
export function glue(notes: PatternNote[]): PatternNote[] {
  const gone: PatternNote[] = [];
  for (const key of byKey(notes)) {
    let held: PatternNote | undefined;
    for (const n of key) {
      if (held && n.length > 0 && Math.abs(held.start + held.length - n.start) < SAME) {
        held.length += n.length;
        gone.push(n);
      } else {
        // Un paso del rack no dura: no se pega a nada.
        held = n.length > 0 ? n : undefined;
      }
    }
  }
  return gone;
}

/** Una copia de las notas justo detrás de ellas, contando lo que ocupan redondeado a la rejilla de `snap` pasos (sin ella, tal cual). */
export function duplicate(notes: readonly PatternNote[], snap: number): PatternNote[] {
  if (notes.length === 0) return [];
  const from = Math.min(...notes.map((n) => n.start));
  // Un paso del rack ocupa uno.
  const span = Math.max(...notes.map((n) => n.start + (n.length || 1))) - from;
  const shift = snap > 0 ? Math.ceil(span / snap - SAME) * snap : span;
  return notes.map((n) => ({ ...n, start: n.start + shift }));
}

/** Delante de cada nota, `gap` pasos antes, otra igual con la mitad de fuerza que dura eso. La que no cabe antes del principio, no. */
export function flam(notes: readonly PatternNote[], gap: number): PatternNote[] {
  return notes.filter((n) => n.start - gap > -SAME).map((n) => ({ ...n, start: Math.max(0, n.start - gap), length: gap, velocity: n.velocity / 2 }));
}

/** Cada acorde, nota a nota, cada `time` pasos mientras dura, como el arpegiador del canal pero escrito en las notas. */
export function arpeggiate(notes: readonly PatternNote[], time: number, mode: Exclude<ArpMode, 'off'>): PatternNote[] {
  const fx = { ...NO_NOTE_FX, arp: { mode, time, gate: 1, range: 1, repeat: 1 } };
  return burnNotes([...notes], fx, Infinity).notes.map((n) => ({ ...n, velocity: Math.round(n.velocity * 1e6) / 1e6 }));
}
