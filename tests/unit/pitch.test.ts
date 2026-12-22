import { expect, test } from 'vitest';
import { a4Of, centsOf, detectPitch, toNote, TunerReading } from '../../src/core/pitch.ts';

const RATE = 48000;
const make = (f: (i: number) => number, length = 2048) => Float32Array.from({ length }, (_, i) => f(i));
const sine = (hz: number, gain = 0.5) => (i: number) => gain * Math.sin(2 * Math.PI * hz * i / RATE);
/** Diente de sierra: muchos armónicos, que no deben confundir la octava. */
const saw = (hz: number) => (i: number) => 0.5 * (2 * ((hz * i / RATE) % 1) - 1);

test('encuentra la frecuencia de un tono, también los graves de una guitarra y los armónicos de una sierra', () => {
  for (const [wave, hz] of [[sine, 440], [sine, 82.41], [sine, 1318.5], [saw, 110], [saw, 196]] as const) {
    const found = detectPitch(make(wave(hz)), RATE)!;
    expect(Math.abs(found.hz - hz) / hz, `${hz}`).toBeLessThan(0.002);
    expect(found.clarity).toBeGreaterThan(0.9);
  }
});

test('en el silencio o en el ruido no hay tono', () => {
  expect(detectPitch(make(() => 0), RATE)).toBeUndefined();
  expect(detectPitch(make(sine(440, 0.00001)), RATE)).toBeUndefined();
  let seed = 7;
  const noise = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648 - 0.5;
  };
  expect(detectPitch(make(noise), RATE)).toBeUndefined();
});

test('la nota más cercana y cuánto se desvía, en centésimas, con la afinación elegida', () => {
  expect(toNote(440)).toEqual({ note: 69, cents: 0 });
  const sharp = toNote(445);
  expect(sharp.note).toBe(69);
  expect(sharp.cents).toBeCloseTo(19.56, 2);
  const flat = toNote(82.41 * 2 ** (-30 / 1200));
  expect(flat.note).toBe(40);
  expect(flat.cents).toBeCloseTo(-30, 0);
  expect(toNote(432, 432)).toEqual({ note: 69, cents: 0 });
  // Medio tono por encima del La queda en el La sostenido, no entre los dos.
  expect(toNote(440 * 2 ** (49 / 1200)).note).toBe(69);
  expect(toNote(440 * 2 ** (51 / 1200)).note).toBe(70);
});

test('la lectura del afinador se calma, salta al cambiar de nota y aguanta un momento sin tono', () => {
  const r = new TunerReading();
  expect(r.update(undefined, 0, 440, 0.5)).toBeUndefined();
  expect(r.update(440 * 2 ** (20 / 1200), 0, 440, 0.5)).toMatchObject({ note: 69 });
  expect(r.update(440 * 2 ** (20 / 1200), 0, 440, 0.5)!.cents).toBeCloseTo(20, 6);
  // Hacia 0: a medias con el suavizado a la mitad.
  expect(r.update(440, 16, 440, 0.5)!.cents).toBeCloseTo(10, 6);
  expect(r.update(440, 32, 440, 0)!.cents).toBeCloseTo(0, 6);
  // Otra nota: va directa.
  expect(r.update(493.88, 48, 440, 0.9)).toMatchObject({ note: 71 });
  expect(r.update(493.88, 48, 440, 0.9)!.cents).toBeCloseTo(toNote(493.88).cents, 6);
  // Sin tono, se queda la última un rato, y luego nada.
  expect(r.update(undefined, 400, 440, 0.5)).toMatchObject({ note: 71 });
  expect(r.update(undefined, 1000, 440, 0.5)).toBeUndefined();
});

test('el La de la afinación sale del tono general, y al revés', () => {
  expect(a4Of(0)).toBe(440);
  expect(a4Of(1200)).toBe(880);
  expect(a4Of(-100)).toBeCloseTo(415.3, 1);
  expect(centsOf(440)).toBe(0);
  expect(centsOf(432)).toBe(-32);
  // El mando del afinador va de hercio en hercio: cada uno, ida y vuelta, se queda igual.
  for (let hz = 400; hz <= 480; hz++) expect(Math.round(a4Of(centsOf(hz)))).toBe(hz);
});
