import { expect, test } from 'vitest';
import { recolor, soften, type ColorStep } from '../../src/core/retouch.ts';

const of = (rgba: number[], ...steps: ColorStep[]) => {
  const pixels = Uint8ClampedArray.from(rgba);
  recolor(pixels, steps);
  return [...pixels];
};

test('los retoques de color dan lo que dice el estándar, uno detrás de otro', () => {
  expect(of([255, 0, 0, 255], ['invert', 1])).toEqual([0, 255, 255, 255]);
  expect(of([255, 0, 0, 200], ['grayscale', 1])).toEqual([54, 54, 54, 200]);
  expect(of([255, 255, 255, 255], ['sepia', 1])).toEqual([255, 255, 239, 255]);
  expect(of([200, 100, 50, 255], ['brightness', 0.5])).toEqual([100, 50, 25, 255]);
  expect(of([200, 100, 50, 255], ['contrast', 2])).toEqual([255, 72, 0, 255]);
  expect(of([200, 100, 50, 255], ['saturate', 1])).toEqual([200, 100, 50, 255]);
  expect(of([200, 100, 50, 255], ['saturate', 0])).toEqual([118, 118, 118, 255]);
  // Lo que se pasa de blanco no vuelve al oscurecer después.
  expect(of([200, 200, 200, 255], ['brightness', 2], ['contrast', 0.5])).toEqual([191, 191, 191, 255]);
});

test('el desenfoque reparte sin perder luz, y lo transparente no oscurece', () => {
  const [width, height] = [21, 21];
  const pixels = new Uint8ClampedArray(width * height * 4);
  // Un cuadro rojo en medio de nada.
  for (let y = 7; y < 14; y++) for (let x = 7; x < 14; x++) pixels.set([255, 0, 0, 255], (y * width + x) * 4);
  const light = () => pixels.reduce((sum, v, i) => sum + (i % 4 === 3 ? v : 0), 0);
  const before = light();
  soften(pixels, width, height, 1.5);
  expect(light() / before).toBeCloseTo(1, 1);
  const at = (x: number, y: number) => [...pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4)];
  expect(at(10, 10)[3]).toBeGreaterThan(230);
  // En el borde, medio transparente, y el mismo rojo.
  expect(at(6, 10)[3]).toBeGreaterThan(60);
  expect(at(6, 10)[3]).toBeLessThan(130);
  expect(at(6, 10)[0]).toBeGreaterThan(250);
  expect(at(0, 0)).toEqual([0, 0, 0, 0]);
});
