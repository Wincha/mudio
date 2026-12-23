import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { EFFECTS, readParams } from '../../src/core/effects.ts';
import { BAND_TYPES, BANDS, bandOf, response, type Band } from '../../src/core/parametric.ts';

const at = (hz: number, ...bands: Partial<Band>[]) => response(bands.map((b): Band => ({ type: 'bell', freq: 1000, gain: 0, q: 1, ...b })), Float64Array.of(hz), 48000)[0];

test('la curva dice lo que hace cada tipo, y las bandas se suman', () => {
  expect(at(1000, { gain: 12 })).toBeCloseTo(12, 5);
  expect(at(40, { type: 'lowShelf', freq: 500, gain: -9 })).toBeCloseTo(-9, 0);
  expect(at(15000, { type: 'highShelf', freq: 2000, gain: 6 })).toBeCloseTo(6, 0);
  // Como mide el motor (`parametric_bands_do_what_their_type_says`).
  expect(at(400, { type: 'lowCut12', freq: 400, q: Math.SQRT1_2 })).toBeCloseTo(-3, 1);
  expect(at(200, { type: 'lowCut24', freq: 400, q: Math.SQRT1_2 })).toBeCloseTo(-24.1, 0);
  expect(at(2000, { type: 'highCut24', q: Math.SQRT1_2 })).toBeCloseTo(-24.4, 0);
  expect(at(1000, { type: 'notch' })).toBeLessThan(-60);
  expect(at(1000, { type: 'off', gain: 9 })).toBe(0);
  expect(at(1000, { gain: 6 }, { gain: -2 })).toBeCloseTo(4, 5);
});

test('los tipos y las bandas son los del motor, y de fábrica no cambia nada', () => {
  const rust = readFileSync('crates/dsp/src/fx/parametric.rs', 'utf8');
  const names = [...rust.matchAll(/^const ([A-Z0-9_]+): usize = (\d+);$/gm)].filter(([, n]) => n !== 'EACH');
  expect(names.map(([, n]) => n.toLowerCase().replace(/_(\w)/g, (_, c: string) => c.toUpperCase()))).toEqual([...BAND_TYPES]);
  expect(Number(/const BANDS: usize = (\d+)/.exec(rust)![1])).toBe(BANDS.length);
  const params = readParams('parametric', {});
  expect(EFFECTS.parametric.params).toHaveLength(BANDS.length * 4 + 1);
  expect([...response(BANDS.map((n) => bandOf(params, n)), Float64Array.of(50, 1000, 9000), 48000)].every((v) => Math.abs(v) < 1e-9)).toBe(true);
});
