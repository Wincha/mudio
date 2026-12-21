import { expect, test } from 'vitest';
import { correlation, loudest, peak, SCOPE, spectrum, trigger } from '../../src/core/analyzer.ts';

const RATE = 48000;
/** Lo que manda el motor: la izquierda y después la derecha. */
const block = (left: (i: number) => number, right = left) => {
  const out = new Float32Array(2 * SCOPE);
  for (let i = 0; i < SCOPE; i++) [out[i], out[SCOPE + i]] = [left(i), right(i)];
  return out;
};
const sine = (hz: number, gain: number, phase = 0) => (i: number) => gain * Math.sin(2 * Math.PI * hz * i / RATE + phase);

test('el pico del espectro dice la frecuencia y el nivel de un tono', () => {
  const db = new Float32Array(SCOPE / 2);
  for (const [hz, gain] of [[440, 0.5], [1000, 1], [87, 0.25], [5123, 0.1]]) {
    spectrum(block(sine(hz, gain)), db);
    const p = peak(db, RATE, -90)!;
    expect(Math.abs(p.hz - hz), `${hz}`).toBeLessThan(Math.max(1, hz * 0.005));
    expect(p.db).toBeCloseTo(20 * Math.log10(gain), 0);
  }
  // Mezcla los dos lados: lo que va solo a uno se oye la mitad.
  spectrum(block(sine(1000, 1), () => 0), db);
  expect(peak(db, RATE, -90)!.db).toBeCloseTo(-6, 0);
});

test('lo que no llega al suelo no tiene pico', () => {
  const db = new Float32Array(SCOPE / 2);
  spectrum(block(() => 0), db);
  expect(peak(db, RATE, -90)).toBeUndefined();
  spectrum(block(sine(440, 0.0001)), db);
  expect(peak(db, RATE, -60)).toBeUndefined();
  expect(peak(db, RATE, -90)).toBeDefined();
});

test('la onda empieza donde sube por cero, lo más tarde que quepa', () => {
  const samples = block(sine(1000, 0.5, 1));
  const span = 480;
  const at = trigger(samples, span);
  expect(at).toBeLessThanOrEqual(SCOPE - span);
  expect(samples[at - 1]).toBeLessThan(0);
  expect(samples[at]).toBeGreaterThanOrEqual(0);
  // El siguiente cruce, una vuelta (48 muestras) más tarde, ya no cabe.
  expect(at + 48).toBeGreaterThan(SCOPE - span);
  // Sin cruces, lo último.
  expect(trigger(block(() => 0.5), span)).toBe(SCOPE - span);
});

test('el nivel de pico y la correlación entre los lados', () => {
  expect(loudest(block(sine(100, 0.5), sine(100, 0.25)))).toBeCloseTo(-6.02, 1);
  expect(loudest(block(() => 0))).toBe(-Infinity);
  expect(correlation(block(sine(300, 0.5)))).toBeCloseTo(1, 5);
  expect(correlation(block(sine(300, 0.5), sine(300, -0.2)))).toBeCloseTo(-1, 5);
  expect(Math.abs(correlation(block(sine(300, 0.5), sine(300, 0.5, Math.PI / 2))))).toBeLessThan(0.05);
  expect(correlation(block(() => 0))).toBeNaN();
});
