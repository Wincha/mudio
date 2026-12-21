import { expect, test } from 'vitest';
import { FILL_DEFAULTS, fillSequence, fillSteps, type FillOptions } from '../../src/core/fill.ts';

const shape = (on: readonly boolean[]) => on.map((x) => (x ? 'x' : '.')).join('');
const o = (change: Partial<FillOptions>): FillOptions => ({ ...FILL_DEFAULTS, ...change });

test('cada tantos pasos, euclídeo y desplazado', () => {
  expect(shape(fillSequence(o({ mode: 'every', length: 8, every: 3 })))).toBe('x..x..x.');
  // Los golpes, repartidos lo más igual que se puede: el tresillo y el cinquillo.
  expect(shape(fillSequence(o({ mode: 'euclid', length: 8, hits: 3 })))).toBe('x..x..x.');
  expect(shape(fillSequence(o({ mode: 'euclid', length: 8, hits: 5 })))).toBe('x.xx.xx.');
  expect(shape(fillSequence(o({ mode: 'euclid', length: 4, hits: 0 })))).toBe('....');
  expect(shape(fillSequence(o({ mode: 'euclid', length: 4, hits: 9 })))).toBe('xxxx');
  expect(shape(fillSequence(o({ mode: 'every', length: 8, every: 4, shift: 1 })))).toBe('.x...x..');
});

test('al azar, con la misma semilla sale lo mismo; a mano, lo que se marque', () => {
  const dice = o({ mode: 'random', length: 16, density: 0.5, seed: 7 });
  expect(fillSequence(dice)).toEqual(fillSequence({ ...dice }));
  expect(fillSequence(dice)).not.toEqual(fillSequence({ ...dice, seed: 8 }));
  expect(fillSequence({ ...dice, density: 0 }).some(Boolean)).toBe(false);
  expect(fillSequence({ ...dice, density: 1 }).every(Boolean)).toBe(true);
  expect(shape(fillSequence(o({ mode: 'manual', length: 4, manual: [true, false, false, true, true] })))).toBe('x..x');
  // Lo que falta, apagado.
  expect(shape(fillSequence(o({ mode: 'manual', length: 3, manual: [false, true] })))).toBe('.x.');
});

test('la secuencia se repite hasta llenar el patrón', () => {
  expect(fillSteps(o({ mode: 'every', length: 3, every: 3 }), 8)).toEqual([0, 3, 6]);
  expect(fillSteps(o({ mode: 'euclid', length: 8, hits: 3 }), 16)).toEqual([0, 3, 6, 8, 11, 14]);
});
