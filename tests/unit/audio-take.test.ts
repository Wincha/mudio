import { expect, test } from 'vitest';
import { AudioTake } from '../../src/core/audio-take.ts';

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
