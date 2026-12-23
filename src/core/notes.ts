import type { NoteEvent } from './step-sequencer.ts';

/** Pasos de un compás, que son también los que se ven a la vez. */
export const STEPS = 16;
export const MAX_STEPS = 512;

/** C5, el do central. */
export const STEP_NOTE = 60;
/** La velocidad de fábrica. Con ella el sample suena a su nivel original. */
export const DEFAULT_VELOCITY = 0.78;

/** Nota de un patrón. Los pasos del rack y las notas del piano roll son lo mismo. */
export interface PatternNote {
  /** En pasos desde el principio del patrón, con decimales. */
  start: number;
  /** En pasos. Cero es un paso del rack: suena entero o, con envolvente, un paso. */
  length: number;
  /** Nota MIDI. */
  note: number;
  /** Centésimas de semitono. */
  fine: number;
  velocity: number;
  /** De -1 a 1. */
  pan: number;
  /** De 0 a 1, lo probable que es que suene en cada vuelta. Sin ella, siempre. */
  chance?: number;
  /** La sílaba que canta, si el canal es una voz. Con un guion delante, sigue una palabra. Ver `speech.ts`. */
  text?: string;
  /** No suena: lleva a su altura lo que esté sonando, a lo largo de lo que dura. */
  slide?: boolean;
}

/** La nota como la entiende el hilo de audio. */
export function noteEvent(n: PatternNote): NoteEvent {
  const e: NoteEvent = { start: n.start, length: n.length, note: n.note + n.fine / 100, gain: n.velocity / DEFAULT_VELOCITY, pan: n.pan };
  if (n.chance !== undefined) e.chance = n.chance;
  if (n.text) e.text = n.text;
  if (n.slide) e.slide = true;
  return e;
}

export const stepNote = (start: number): PatternNote =>
  ({ start, length: 0, note: STEP_NOTE, fine: 0, velocity: DEFAULT_VELOCITY, pan: 0 });

/** Paso del rack al que pertenece la nota. */
export const stepOf = (n: PatternNote) => Math.floor(n.start);

/** Con notas que duran, el canal ya no cabe en los botones de pasos. */
export const isRoll = (notes: readonly PatternNote[]) => notes.some((n) => n.length > 0);

/** Lo que dura el patrón: compases enteros hasta donde acabe la última nota de cualquier canal. */
export function patternLength(channels: Iterable<readonly PatternNote[]>): number {
  let end = 1;
  for (const notes of channels) {
    for (const n of notes) end = Math.max(end, n.length > 0 ? n.start + n.length : stepOf(n) + 1);
  }
  // El margen absorbe los decimales de los tresillos.
  return Math.ceil(end / STEPS - 1e-9) * STEPS;
}
