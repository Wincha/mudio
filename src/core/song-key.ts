import { SCALES, type ScaleId } from './melody.ts';
import type { PatternNote } from './notes.ts';

/** En qué tonalidad está la canción. No suena: es una guía al escribir, y lo que se propone donde se elige una escala. */
export interface SongKey {
  /** De 0 (C) a 11 (B). */
  root: number;
  scale: ScaleId;
  /** En el piano roll solo se dibuja dentro de ella. */
  lock?: true;
}

export const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

const degree = (key: SongKey, note: number) => (((note - key.root) % 12) + 12) % 12;
export const isRoot = (key: SongKey, note: number) => degree(key, note) === 0;
export const inKey = (key: SongKey, note: number) => (SCALES[key.scale] as readonly number[]).includes(degree(key, note));

/** La nota de la escala más cercana. Entre dos igual de cerca, la de abajo. */
export function toKey(key: SongKey, note: number): number {
  for (let away = 0; away < 12; away++) {
    if (note - away >= 0 && inKey(key, note - away)) return note - away;
    if (note + away <= 127 && inKey(key, note + away)) return note + away;
  }
  return note;
}

/** Lleva esas notas a la escala. */
export function fitToKey(notes: readonly PatternNote[], key: SongKey): void {
  for (const n of notes) n.note = toKey(key, n.note);
}

/** La de un proyecto guardado, si tiene. */
export function readKey(raw: unknown): SongKey | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { root, scale, lock } = raw as Record<string, unknown>;
  if (!Number.isInteger(root) || (root as number) < 0 || (root as number) > 11 || typeof scale !== 'string' || !Object.hasOwn(SCALES, scale)) return undefined;
  return { root: root as number, scale: scale as ScaleId, ...(lock === true && { lock }) };
}
