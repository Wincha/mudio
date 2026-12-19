import { expect, test } from 'vitest';
import { FLOOR, MeterChannel, toDb } from '../../src/core/meter.ts';

test('pasa de amplitud a decibelios, con un mínimo', () => {
  expect(toDb(1)).toBe(0);
  expect(toDb(0.5)).toBeCloseTo(-6.02, 2);
  expect(toDb(0)).toBe(FLOOR);
});

test('sube al instante y baja poco a poco', () => {
  const m = new MeterChannel();
  m.feed(1, 0);
  expect(m.level(0)).toBe(0);
  expect(m.level(0.5)).toBeCloseTo(-15);
  // Un pico menor que lo que ya se ve no lo baja de golpe.
  m.feed(0.01, 0.5);
  expect(m.level(0.5)).toBeCloseTo(-15);
  m.feed(0.5, 0.6);
  expect(m.level(0.6)).toBeCloseTo(-6.02, 2);
  expect(m.level(60)).toBe(FLOOR);
});

test('la marca del pico espera un segundo antes de bajar', () => {
  const m = new MeterChannel();
  m.feed(1, 0);
  expect(m.hold(0.9)).toBe(0);
  expect(m.hold(1.5)).toBeCloseTo(-15);
  expect(m.hold(60)).toBe(FLOOR);
});
