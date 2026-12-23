import type { Spec } from './effects.ts';
import { number } from './effects.ts';

/** Alargar un sample sin cambiar su tono, seguir el tempo de la canción, o cambiar el tono sin que dure otra cosa. */

/** En el orden de `Mode` de `fx/stretch.rs`: para una voz o un instrumento solo, o para una mezcla. */
export const STRETCH_MODES = ['voice', 'music'] as const;
export interface Stretch {
  mode: (typeof STRETCH_MODES)[number];
  /** Lo que dura, sobre lo suyo. */
  time: number;
  /** El tempo al que está grabado: con él, dura lo que le toque al de la canción. Cero, no lo sigue. */
  bpm: number;
  /** Semitonos. */
  shift: number;
}
export const NO_STRETCH: Omit<Stretch, 'mode'> = { time: 1, bpm: 0, shift: 0 };
/** El tempo de un sample, de lo más lento a lo más rápido. */
export const [SLOWEST, FASTEST] = [20, 400];
export const STRETCH_SPECS = {
  time: { id: 'time', min: 0.25, max: 4, reset: 1, unit: 'percent', step: 0.01, exp: true },
  shift: { id: 'shift', min: -24, max: 24, reset: 0, unit: 'semitones', step: 0.1 },
  bpm: { id: 'bpm', min: SLOWEST, max: FASTEST, reset: 130, step: 0.1, unit: 'count' },
} as const satisfies Record<string, Spec>;

/** Lo que va a durar a ese tempo de la canción, sobre lo suyo. */
export const ratioOf = (s: Stretch | undefined, song: number) => (s ? s.time * (s.bpm > 0 ? s.bpm / song : 1) : 1);

/** Un tempo probable para un sample que dura eso: el que le da un número redondo de tiempos y queda más cerca del de la canción. */
export function guessTempo(seconds: number, song: number): number {
  if (!(seconds > 0)) return song;
  const near = (bpm: number) => Math.abs(Math.log2(bpm / song));
  const all = Array.from({ length: 12 }, (_, i) => (60 * 2 ** i) / seconds).concat([3, 6, 12, 24, 48].map((beats) => (60 * beats) / seconds))
    .filter((bpm) => bpm >= SLOWEST && bpm <= FASTEST);
  return all.length === 0 ? song : Math.round(all.reduce((a, b) => (near(b) < near(a) ? b : a)) * 100) / 100;
}

export function readStretch(raw: unknown): Stretch | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { mode, time, bpm, shift } = raw as Record<string, unknown>;
  const known = STRETCH_MODES.find((m) => m === mode);
  if (!known) return undefined;
  return { mode: known, time: number(time, 0.25, 4, 1), bpm: typeof bpm === 'number' && bpm > 0 ? number(bpm, SLOWEST, FASTEST, 0) : 0, shift: number(shift, -24, 24, 0) };
}
