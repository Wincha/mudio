import { STEPS, type PatternNote } from './notes.ts';
import { random } from './melody.ts';

/**
 * Cuantizar en parte, dar groove y humanizar, en este orden: cada nota va hacia la rejilla lo que se diga, se retrasa o se
 * adelanta según su sitio en el compás y, al final, un poco al azar. Puro.
 */
export interface Groove {
  /** Lo que se corre cada paso del compás, en pasos, y por cuánto se multiplica su fuerza. */
  shift: readonly number[];
  level: readonly number[];
}

const each = (at: (step: number) => number) => Array.from({ length: STEPS }, (_, i) => at(i));
const FLAT = each(() => 1);
/** Los de fábrica. Solo se usan aquí: no se guardan, se pueden cambiar. */
export const GROOVES = {
  /** Las semicorcheas pares, tarde. Con todo, llegan al tresillo. */
  swing: { shift: each((i) => (i % 2 ? 1 / 3 : 0)), level: each((i) => (i % 2 ? 0.88 : 1)) },
  /** Lo mismo en corcheas. */
  shuffle: { shift: each((i) => (i % 4 === 2 ? 2 / 3 : i % 4 === 3 ? 1 / 3 : i % 4 === 1 ? 1 / 3 : 0)), level: each((i) => (i % 4 === 0 ? 1 : 0.88)) },
  /** El dos y el cuatro, atrás. */
  laidBack: { shift: each((i) => (i % 8 === 4 ? 0.18 : i % 2 ? 0.14 : 0.06)), level: each((i) => (i % 8 === 4 ? 1.08 : i % 2 ? 0.85 : 1)) },
  /** Todo menos el tiempo fuerte, un poco antes. */
  pushed: { shift: each((i) => (i % 4 === 0 ? 0 : -0.12)), level: each((i) => (i % 4 === 2 ? 1.05 : 0.92)) },
  /** Sin orden aparente, como de un ritmo de hip hop tocado a mano, pero igual en cada compás. */
  drunk: { shift: [0, 0.24, 0.1, 0.31, 0.14, 0.2, -0.06, 0.28, 0.04, 0.27, 0.12, 0.22, 0.2, 0.16, -0.04, 0.3], level: [1, 0.7, 0.88, 0.74, 1.05, 0.66, 0.92, 0.8, 0.96, 0.72, 0.9, 0.7, 1.08, 0.68, 0.94, 0.78] },
  /** Semicorcheas de samba: la segunda y la tercera se juntan. */
  samba: { shift: each((i) => [0, 0.12, -0.1, -0.04][i % 4]), level: each((i) => [1, 0.72, 0.8, 1.02][i % 4]) },
  /** Solo acentos, sin mover nada: a contratiempo. */
  offbeat: { shift: each(() => 0), level: each((i) => (i % 4 === 2 ? 1.12 : i % 4 === 0 ? 0.92 : 0.72)) },
} as const satisfies Record<string, Groove>;
export type GrooveId = keyof typeof GROOVES;

export interface FeelOptions {
  /** La rejilla, en pasos, y cuánto se acerca cada nota a ella, de 0 a 1. */
  snap: number;
  strength: number;
  /** También los finales. */
  ends: boolean;
  /** De 0 a 1. */
  amount: number;
  /** Hasta cuánto se mueve cada nota al azar, en pasos, y cuánto cambia su fuerza. */
  timing: number;
  force: number;
  seed: number;
}
export const FEEL: FeelOptions = { snap: 1, strength: 0, ends: false, amount: 0.5, timing: 0.08, force: 0.12, seed: 1 };

const SHORTEST = 1 / 24;
const round = (x: number) => Math.round(x * 1e4) / 1e4;

/** Cómo quedan esas notas, en su orden. Las de un acorde se mueven casi juntas. */
export function feel(notes: readonly PatternNote[], o: FeelOptions, groove?: Groove): PatternNote[] {
  const next = random(o.seed);
  /** De -1 a 1, más a menudo cerca de cero. */
  const some = () => next() - next();
  const together = new Map<number, number>();
  return notes.map((n) => {
    const toGrid = (x: number) => x + (Math.round(x / o.snap) * o.snap - x) * o.strength;
    let start = toGrid(n.start);
    let velocity = n.velocity;
    if (groove) {
      const place = ((Math.round(start) % STEPS) + STEPS) % STEPS;
      start += groove.shift[place] * o.amount;
      velocity *= 1 + (groove.level[place] - 1) * o.amount;
    }
    const chord = Math.round(n.start * 1e4);
    if (!together.has(chord)) together.set(chord, some());
    start += (together.get(chord)! * 0.75 + some() * 0.25) * o.timing;
    velocity *= 1 + some() * o.force;
    // Un paso del rack no dura: sigue sin durar.
    const end = o.ends ? toGrid(n.start + n.length) : undefined;
    return {
      ...n, start: round(Math.max(0, start)), velocity: round(Math.min(1, Math.max(0.01, velocity))),
      ...(end !== undefined && n.length > 0 && { length: round(Math.max(SHORTEST, end - Math.max(0, start))) }),
    };
  });
}

/** El groove de unas notas: lo que se sale cada una de su paso, y su fuerza comparada con las demás. Nada si no hay notas. */
export function grooveOf(notes: readonly PatternNote[]): Groove | undefined {
  if (notes.length === 0) return undefined;
  const mean = (all: readonly number[]) => all.reduce((a, b) => a + b, 0) / all.length;
  const usual = mean(notes.map((n) => n.velocity)) || 1;
  const places = Map.groupBy(notes, (n) => Math.round(n.start) % STEPS);
  const at = <T>(i: number, of: (all: PatternNote[]) => T, reset: T) => (places.has(i) ? of(places.get(i)!) : reset);
  return {
    shift: each((i) => at(i, (all) => mean(all.map((n) => n.start - Math.round(n.start))), 0)),
    level: each((i) => at(i, (all) => mean(all.map((n) => n.velocity)) / usual, FLAT[i])),
  };
}
