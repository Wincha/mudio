import { expect, test } from 'vitest';
import { HeardClock, LiveClock } from '../../src/core/live-clock.ts';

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

test('lo que se oye a una hora no va a saltos, aunque el reloj del audio sí', () => {
  let wall = 0;
  // Avanza de 10 en 10 ms, y a veces se para y se pone al día.
  let stuck = 0;
  const ctx = { get currentTime() { return Math.floor((wall - stuck) / 10) / 100; } };
  const clock = new HeardClock(ctx, () => wall);
  const errors: number[] = [];
  for (wall = 0; wall < 3000; wall += 7) {
    stuck = wall % 500 < 20 ? 18 : 0;
    const heard = clock.at(wall);
    if (wall > 200) errors.push(Math.abs(heard * 1000 - wall));
  }
  expect(Math.max(...errors)).toBeLessThan(2);
  // Vale para una hora que ya ha pasado.
  expect(clock.at(wall - 100) * 1000).toBeCloseTo(wall - 100, -1);
});

test('si el audio se para de verdad, el reloj de lo que se oye se vuelve a ajustar', () => {
  let wall = 1000;
  let lost = 0;
  const clock = new HeardClock({ get currentTime() { return (wall - lost) / 1000; } }, () => wall);
  expect(clock.at(1000)).toBeCloseTo(1, 3);
  // Mucho, enseguida; y poco, en cuanto olvida lo de antes.
  [wall, lost] = [1500, 300];
  expect(clock.at(1500)).toBeCloseTo(1.2, 3);
  lost = 330;
  for (; wall < 2700; wall += 16) clock.at(wall);
  expect(clock.at(wall)).toBeCloseTo((wall - 330) / 1000, 2);
});
