import { random } from './melody.ts';

/**
 * Relleno avanzado de los pasos de un canal: una secuencia corta, que se repite hasta llenar el patrón.
 * Cada tantos pasos, los golpes repartidos lo más igual posible (euclídeo), al azar con semilla o a mano.
 */
export const FILL_MODES = ['every', 'euclid', 'random', 'manual'] as const;
export type FillMode = (typeof FILL_MODES)[number];

export interface FillOptions {
  mode: FillMode;
  /** Pasos de la secuencia. */
  length: number;
  /** Uno de cada tantos. */
  every: number;
  /** Los que suenan, en el euclídeo. */
  hits: number;
  /** Pasos que se corre la secuencia hacia delante. Lo que sale por el final entra por el principio. */
  shift: number;
  /** De 0 a 1: los que suenan, al azar. */
  density: number;
  seed: number;
  /** Los marcados a mano. */
  manual?: readonly boolean[];
}

export const MAX_FILL = 64;
export const FILL_DEFAULTS: FillOptions = { mode: 'euclid', length: 16, every: 4, hits: 5, shift: 0, density: 0.5, seed: 1 };

/** `hits` golpes en `length` pasos, repartidos como el algoritmo de Bjorklund. */
function euclid(hits: number, length: number): boolean[] {
  if (hits <= 0) return Array<boolean>(length).fill(false);
  if (hits >= length) return Array<boolean>(length).fill(true);
  let a: boolean[][] = Array.from({ length: hits }, () => [true]);
  let b: boolean[][] = Array.from({ length: length - hits }, () => [false]);
  while (b.length > 1) {
    const m = Math.min(a.length, b.length);
    const joined = a.slice(0, m).map((x, i) => [...x, ...b[i]]);
    b = a.length > m ? a.slice(m) : b.slice(m);
    a = joined;
  }
  return [...a, ...b].flat();
}

/** La secuencia, ya desplazada. */
export function fillSequence(o: FillOptions): boolean[] {
  const { length } = o;
  const pick = random(o.seed);
  const base = o.mode === 'every' ? Array.from({ length }, (_, i) => i % Math.max(1, o.every) === 0)
    : o.mode === 'euclid' ? euclid(o.hits, length)
    : o.mode === 'random' ? Array.from({ length }, () => pick() < o.density)
    : Array.from({ length }, (_, i) => o.manual?.[i] === true);
  const out = Array<boolean>(length);
  base.forEach((on, i) => { out[(i + o.shift) % length] = on; });
  return out;
}

/** Los pasos que se encienden en un patrón de esa duración. */
export function fillSteps(o: FillOptions, patternLength: number): number[] {
  const sequence = fillSequence(o);
  return Array.from({ length: patternLength }, (_, i) => i).filter((i) => sequence[i % sequence.length]);
}
