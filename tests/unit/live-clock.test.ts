import { expect, test } from 'vitest';
import { LiveClock } from '../../src/core/live-clock.ts';

const SR = 48000;
const T0 = 1_700_000_000_000;

/** Dispositivo que pide bloques de 480 frames cada 10 ms. */
function run(clock: LiveClock, from: number, blocks: number, stallMs = 0): number {
  for (let b = from; b < from + blocks; b++) clock.observe((b + 1) * 480, T0 + b * 10 + stallMs);
  return (from + blocks) * 480;
}

test('el retraso es el mismo caiga donde caiga la pulsación dentro del bloque', () => {
  const clock = new LiveClock(SR);
  const next = run(clock, 0, 100);
  const delays = [0, 3, 6, 9].map((ms) => clock.frameAt(T0 + 990 + ms, next) - ms * 48);
  expect(new Set(delays)).toEqual(new Set([next]));
});

test('nunca cae en el pasado ni se aleja más de 50 ms', () => {
  const clock = new LiveClock(SR);
  const next = run(clock, 0, 100);
  expect(clock.frameAt(T0 + 500, next)).toBe(next);
  expect(clock.frameAt(T0 + 5000, next)).toBe(next + 2400);
});

test('sin referencia todavía, suena cuanto antes', () => {
  expect(new LiveClock(SR).frameAt(T0, 128)).toBe(128);
});

test('tras una pausa del audio se vuelve a ajustar enseguida', () => {
  const clock = new LiveClock(SR);
  run(clock, 0, 100);
  const next = run(clock, 100, 1, 30_000);
  expect(clock.frameAt(T0 + 1000 + 30_000 + 4, next)).toBe(next + 4 * 48);
});

test('olvida un bloque adelantado al cabo de unos segundos', () => {
  const clock = new LiveClock(SR);
  clock.observe(480 + 960, T0);
  const next = run(clock, 1, 500);
  expect(clock.frameAt(T0 + 5000, next)).toBe(next);
});
