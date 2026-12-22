import { expect, test } from 'vitest';
import { readSlices, SLICE_ROOT, sliceAt, sliceSample, sliceSteps } from '../../src/core/slicer.ts';

const RATE = 48000;
/** Golpes que caen de golpe y se apagan, a esos segundos, sobre un fondo muy flojo. */
function hits(at: number[], seconds: number, loud = 0.8): Float32Array {
  const x = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < x.length; i++) x[i] = 0.001 * Math.sin(i * 0.37);
  for (const t of at) {
    const from = Math.round(t * RATE);
    for (let i = 0; i < RATE * 0.2 && from + i < x.length; i++) x[from + i] += loud * Math.exp(-i / (RATE * 0.04)) * Math.sin(2 * Math.PI * 180 * i / RATE);
  }
  return x;
}

test('por golpes: cada trozo empieza donde entra un golpe, a menos de 10 ms', () => {
  const at = [0, 0.5, 0.75, 1.3, 1.6];
  const found = sliceSample(hits(at, 2), RATE, { mode: 'transients', sensitivity: 0.5, minimum: 0.05 }, { start: 0, end: 2 });
  expect(found).toHaveLength(at.length);
  found.forEach((s, i) => expect(Math.abs(s - at[i])).toBeLessThan(0.01));
});

test('la sensibilidad decide si cuentan los golpes flojos, y el largo mínimo junta los que van muy seguidos', () => {
  const x = hits([0, 1], 2);
  const soft = hits([0.5], 2, 0.06);
  for (let i = 0; i < x.length; i++) x[i] += soft[i];
  const opts = (sensitivity: number, minimum = 0.05) => ({ mode: 'transients' as const, sensitivity, minimum });
  expect(sliceSample(x, RATE, opts(0.1), { start: 0, end: 2 })).toHaveLength(2);
  expect(sliceSample(x, RATE, opts(0.9), { start: 0, end: 2 })).toHaveLength(3);
  expect(sliceSample(hits([0, 0.1, 0.5], 1), RATE, opts(0.5, 0.2), { start: 0, end: 1 })).toHaveLength(2);
});

test('al tempo y en partes iguales, dentro del fragmento elegido', () => {
  const x = new Float32Array(RATE * 2);
  // A 120, una negra son 0,5 s.
  expect(sliceSample(x, RATE, { mode: 'beats', steps: 4, tempo: 120 }, { start: 0, end: 2 })).toEqual([0, 0.5, 1, 1.5]);
  expect(sliceSample(x, RATE, { mode: 'equal', parts: 4 }, { start: 0.4, end: 1.2 })).toEqual([0.4, 0.6, 0.8, 1]);
  // El final infinito es el del sample.
  expect(sliceSample(x, RATE, { mode: 'equal', parts: 2 }, { start: 0, end: Infinity })).toEqual([0, 1]);
});

test('cada nota desde C5 toca su trozo, hasta donde empieza el siguiente', () => {
  const slices = [0, 0.5, 1.25];
  expect(sliceAt(slices, SLICE_ROOT, 2)).toEqual({ start: 0, end: 0.5 });
  expect(sliceAt(slices, SLICE_ROOT + 2, 2)).toEqual({ start: 1.25, end: 2 });
  expect(sliceAt(slices, SLICE_ROOT + 3, 2)).toBeUndefined();
  expect(sliceAt(slices, SLICE_ROOT - 1, 2)).toBeUndefined();
});

test('los trozos en el patrón: cada uno en su sitio, con su largo y su nota', () => {
  // A 120, un paso son 0,125 s.
  expect(sliceSteps([0.25, 0.5, 1.25], 2, 0.125, 0.25)).toEqual([
    { step: 0, length: 2, note: SLICE_ROOT }, { step: 2, length: 6, note: SLICE_ROOT + 1 }, { step: 8, length: 6, note: SLICE_ROOT + 2 },
  ]);
});

test('los trozos de un archivo se ordenan y se corrigen', () => {
  expect(readSlices([0.5, 'x', 0, -1, 0.5, 2])).toEqual([0, 0.5, 2]);
  expect(readSlices(undefined)).toEqual([]);
});
