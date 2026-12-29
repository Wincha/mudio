import { expect, test } from 'vitest';
import { AudioTake, overloads, lapsOf } from '../../src/core/audio-take.ts';

const chunk = (frame: number, ...x: number[]) => ({ frame, sides: [Float32Array.from(x), Float32Array.from(x, (v) => -v)] as [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] });

test('lo grabado empieza en su frame, y lo que falta es silencio', () => {
  const take = new AudioTake();
  expect(take.cut(0)).toBeUndefined();
  take.push(chunk(10, 1, 2, 3));
  take.push(chunk(15, 4, 5));
  expect([...take.cut(11)![0]]).toEqual([2, 3, 0, 0, 4, 5]);
  expect([...take.cut(11)![1]]).toEqual([-2, -3, 0, 0, -4, -5].map((x) => x + 0));
  // Desde antes de lo primero que llegó, y desde después de todo.
  expect([...take.cut(8)![0]]).toEqual([0, 0, 1, 2, 3, 0, 0, 4, 5]);
  expect(take.cut(17)).toBeUndefined();
});

test('lo grabado en bucle se parte en vueltas: la primera puede empezar a medias, y la última, quedarse corta', () => {
  // Desde el paso 20 de un bucle de 16 a 32, a 0,1 s el paso: 1,2 s y después vueltas de 1,6.
  const loop = { start: 16, end: 32, first: 1.2, lap: 1.6 };
  expect(lapsOf(4.4 + 1, 20, loop)).toEqual({
    clips: [{ start: 20, skip: 0, length: 12 }, { start: 16, skip: 1.2, length: 16 }, { start: 16, skip: 2.8, length: 16 }, { start: 16, skip: 4.4 }],
    // Suena la última entera.
    best: 2,
  });
  // Lo que apenas empieza otra vuelta no es una toma.
  expect(lapsOf(1.2 + 0.2, 20, loop)).toEqual({ clips: [{ start: 20, skip: 0, length: 12 }], best: 0 });
  // Sin llegar al final de la primera, es lo que hay.
  expect(lapsOf(0.5, 20, loop)).toEqual({ clips: [{ start: 20, skip: 0 }], best: 0 });
});

test('cuántas veces ha saturado la entrada: cada racha pegada al tope, y las que van seguidas, una', () => {
  const rate = 1000;
  const x = new Float32Array(3 * rate).fill(0.5);
  expect(overloads([x], rate)).toBe(0);
  // Un pico suelto no es saturar.
  x[10] = 1;
  expect(overloads([x], rate)).toBe(0);
  x.fill(1, 100, 104);
  x.fill(-1, 110, 115);
  x.fill(1, 2000, 2003);
  expect(overloads([x], rate)).toBe(2);
  const other = new Float32Array(3 * rate);
  other.fill(1, 1200, 1205);
  expect(overloads([x, other], rate)).toBe(3);
});
