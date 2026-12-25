import { expect, test } from 'vitest';
import { HeardClock } from '../../src/core/live-clock.ts';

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
