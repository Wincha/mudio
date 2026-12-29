import { expect, test } from 'vitest';
import { BANDS, Balance, heardLoudness, matchGain, tilt } from '../../src/core/reference.ts';

const RATE = 48000;
const sine = (hz: number, amplitude: number, seconds = 2) => Float32Array.from({ length: RATE * seconds }, (_, i) => amplitude * Math.sin((2 * Math.PI * hz * i) / RATE));
const sum = (...all: Float32Array[]) => all[0].map((_, i) => all.reduce((s, x) => s + x[i], 0));
const balanceOf = (x: Float32Array) => {
  const b = new Balance(RATE);
  // A trozos desiguales, como llega lo que suena.
  for (let at = 0; at < x.length; at += 700) b.push([x.subarray(at, at + 700), x.subarray(at, at + 700)]);
  return b.levels();
};

test('el reparto de frecuencias pone cada sonido en su tercio de octava', () => {
  const levels = balanceOf(sine(1000, 0.5));
  const top = levels.indexOf(Math.max(...levels));
  expect(BANDS[top]).toBe(1000);
  expect(levels[top]).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 0);
  // El silencio no cuenta en la media.
  const half = new Float32Array(RATE * 4);
  half.set(sine(1000, 0.5), 0);
  expect(balanceOf(half)[top]).toBeCloseTo(levels[top], 0);
});

test('dice cuántos decibelios hay de más o de menos en graves, medios y agudos, a igual sonoridad', () => {
  const own = balanceOf(sum(sine(80, 0.4), sine(1000, 0.2), sine(8000, 0.05)));
  const other = balanceOf(sum(sine(80, 0.2), sine(1000, 0.2), sine(8000, 0.1)));
  const [low, mid, high] = tilt(own, other, 0);
  expect(low).toBeCloseTo(6, 0);
  expect(mid).toBeCloseTo(0, 0);
  expect(high).toBeCloseTo(-6, 0);
  // Una de las dos entera más alta no es otro equilibrio.
  expect(tilt(own.map((x) => x + 9), other, 9)[0]).toBeCloseTo(low, 5);
});

test('la referencia baja o sube a la sonoridad de la canción, sin que su pico pase del techo', () => {
  const loud = { integrated: -8, loudest: -6, peak: -0.5 };
  expect(20 * Math.log10(matchGain(-14, loud))).toBeCloseTo(-6);
  // Sin haber oído la canción, a un nivel tranquilo.
  expect(20 * Math.log10(matchGain(-Infinity, loud))).toBeCloseTo(-6);
  expect(20 * Math.log10(matchGain(-4, loud))).toBeCloseTo(-0.5);
});

test('lo que se oye, sin contar el volumen general', () => {
  expect(heardLoudness(-20, 0.5)).toBeCloseTo(-13.98, 1);
  expect(heardLoudness(-Infinity, 0)).toBe(-Infinity);
});
