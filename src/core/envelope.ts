import { number } from './effects.ts';
import type { Envelope } from './types.ts';

/** Los tramos que duran, en orden. */
export const STAGES = ['delay', 'attack', 'hold', 'decay', 'release'] as const;
export type Stage = (typeof STAGES)[number];
/** Los que se pueden curvar, y con qué. */
export const TENSIONS = { attack: 'attackTension', decay: 'decayTension', release: 'releaseTension' } as const;

const tension = [-1, 1] as const;
const time = [0, 60] as const;
const LIMITS: Record<keyof Envelope, readonly [number, number]> = {
  delay: time, attack: time, hold: time, decay: time, sustain: [0, 1], release: time,
  attackTension: tension, decayTension: tension, releaseTension: tension, tempo: [0, 1],
};

/** Lee una que puede venir de cualquier sitio, o ser de antes de que tuviera todo esto. */
export function readEnvelope(raw: Readonly<Record<string, unknown>>, reset: Envelope): Envelope {
  const read = Object.fromEntries(Object.entries(LIMITS).map(([key, [min, max]]) => [key, number(raw[key], min, max, reset[key as keyof Envelope])]));
  return { ...read as unknown as Envelope, tempo: Math.round(read.tempo) };
}

/** Pasos de unas negras. Caen en cuartos de paso, y las largas en pasos enteros. Igual que `beats` en `shape.rs`. */
export function toSteps(beats: number): number {
  const steps = beats * 4;
  return steps < 4 ? Math.round(steps * 4) / 4 : Math.round(steps);
}

/** Lo que dura cada tramo, en segundos. */
export function inSeconds<T extends Partial<Envelope>>(e: T, stepSeconds: number): T {
  if (!e.tempo) return e;
  return { ...e, ...Object.fromEntries(STAGES.map((s) => [s, toSteps(e[s] ?? 0) * stepSeconds])) };
}

/** La misma, con los tiempos en negras o en segundos, y casi lo mismo de larga. */
export function follow(e: Envelope, tempo: boolean, stepSeconds: number): Partial<Envelope> {
  if (Boolean(e.tempo) === tempo) return {};
  const times = tempo ? STAGES.map((s) => [s, toSteps(e[s] / stepSeconds / 4) / 4]) : Object.entries(inSeconds(e, stepSeconds)).filter(([s]) => STAGES.includes(s as Stage));
  return { ...Object.fromEntries(times), tempo: Number(tempo) };
}

/** Lo que se ha recorrido de un tramo, de 0 a 1. En positivo va primero deprisa; en negativo, primero despacio. Igual que en `shape.rs`. */
export const curve = (done: number, tension: number) => (tension === 0 ? done : Math.expm1(-6 * tension * done) / Math.expm1(-6 * tension));
