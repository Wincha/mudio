import { valueAt, type Point } from './automation.ts';

/**
 * Un mando de lo que hace un canal con sus notas (su tiempo, su arpegio, su eco): un número entero de `min` a `max`,
 * como lo enseña su control. Se graba y se enlaza como los demás, de 0 a 1, y la canción lo aplica al compilar,
 * nota a nota, con el valor que tenga donde empieza cada una.
 */
export interface NoteKnob<T> {
  /** Lo que va detrás del canal en su identificador: `time.swing`, `arp.gate`… */
  id: string;
  min: number;
  max: number;
  get(from: T): number;
  set(from: T, position: number): T;
}

export const knobFraction = <T>(k: NoteKnob<T>, from: T) => (k.get(from) - k.min) / (k.max - k.min);
export const knobPosition = <T>(k: NoteKnob<T>, fraction: number) => Math.round(k.min + Math.min(1, Math.max(0, fraction)) * (k.max - k.min));

/** Lo que tiene en cada paso, con lo que se mueva solo. Sin nada que se mueva, nada. */
export function knobsOver<T>(knobs: readonly NoteKnob<T>[], base: T, lanes?: ReadonlyMap<string, readonly Point[]>): ((step: number) => T) | undefined {
  const moving = lanes && knobs.flatMap((k) => {
    const points = lanes.get(k.id);
    return points?.length ? [{ k, points }] : [];
  });
  if (!moving?.length) return undefined;
  return (step) => moving.reduce((now, { k, points }) => {
    const value = valueAt(points, step);
    return value === undefined ? now : k.set(now, knobPosition(k, value));
  }, base);
}
