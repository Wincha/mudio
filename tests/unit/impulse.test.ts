import { expect, test } from 'vitest';
import { impulseOf, impulseSeconds, LONGEST_IMPULSE, SPACES } from '../../src/core/impulse.ts';

// A menos frecuencia dice lo mismo y tarda la tercera parte.
const RATE = 16000;
const energy = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((sum, v) => sum + v * v, 0);
const shape = { size: 1, length: 1 };

test('cada sitio de fábrica dura lo que dice, con la energía justa y los dos lados distintos', () => {
  for (const space of SPACES) {
    if (space === 'file') continue;
    const [l, r] = impulseOf({ space, ...shape }, RATE);
    expect(l.length, space).toBe(Math.round(impulseSeconds({ space, ...shape }) * RATE));
    expect(Math.max(energy(l), energy(r)), space).toBeCloseTo(1, 3);
    expect(Math.min(energy(l), energy(r)), space).toBeGreaterThan(0.5);
    expect(l.every(Number.isFinite) && r.every(Number.isFinite), space).toBe(true);
    expect(l.some((v, i) => Math.abs(v - r[i]) > 1e-4), space).toBe(true);
    // Siempre la misma.
    const again = impulseOf({ space, ...shape }, RATE)[0];
    expect(again.every((v, i) => v === l[i]), space).toBe(true);
  }
});

test('las salas se apagan, y la del revés crece', () => {
  const thirds = (space: 'hall' | 'reverse') => {
    const [x] = impulseOf({ space, ...shape }, RATE);
    const third = Math.floor(x.length / 3);
    return [0, 1, 2].map((i) => energy(x, i * third, (i + 1) * third));
  };
  const [a, b, c] = thirds('hall');
  expect(a > b * 4 && b > c * 4).toBe(true);
  const [d, , f] = thirds('reverse');
  expect(f).toBeGreaterThan(d * 10);
});

test('el tamaño la alarga y la duración la recorta sin cortar en seco', () => {
  expect(impulseOf({ space: 'studio', size: 2, length: 1 }, RATE)[0].length).toBe(Math.round(1.6 * RATE));
  const [short] = impulseOf({ space: 'hall', size: 1, length: 0.25 }, RATE);
  expect(short.length).toBe(Math.round(0.6 * RATE));
  expect(energy(short, short.length - 160)).toBeLessThan(1e-5);
  expect(impulseSeconds({ space: 'church', size: 4, length: 1 })).toBe(LONGEST_IMPULSE);
});

test('la de un archivo va a la frecuencia del motor, en mono suena en los dos lados, y sin archivo es una sala', () => {
  const own = { sampleRate: 8000, channels: [Float32Array.from({ length: 800 }, (_, i) => Math.exp(-i / 100))] };
  const [l, r] = impulseOf({ space: 'file', ...shape }, RATE, own);
  expect(l.length).toBe(1600);
  expect(l).toEqual(r);
  expect(l[400] / l[0]).toBeCloseTo(Math.exp(-2), 2);
  expect(impulseOf({ space: 'file', ...shape }, RATE)[0]).toEqual(impulseOf({ space: 'room', ...shape }, RATE)[0]);
  // Un archivo en silencio no da nada raro.
  expect(impulseOf({ space: 'file', ...shape }, RATE, { sampleRate: RATE, channels: [new Float32Array(10)] })[0].every((v) => v === 0)).toBe(true);
});
