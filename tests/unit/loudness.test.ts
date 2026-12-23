import { expect, test } from 'vitest';
import { amplify, CEILING, gainTo, LiveLoudness, measure, truePeak } from '../../src/core/loudness.ts';

const RATE = 48000;
const sine = (hz: number, db: number, seconds: number, rate = RATE) =>
  Float32Array.from({ length: seconds * rate }, (_, i) => 10 ** (db / 20) * Math.sin(2 * Math.PI * hz * i / rate));
const stereo = (x: Float32Array<ArrayBuffer>, sampleRate = RATE) => ({ sampleRate, channels: [x, x] });

test('las señales de referencia dan lo que tienen que dar', () => {
  // EBU Tech 3341: un seno de 1 kHz a -23 dBFS en los dos lados son -23 LUFS, a cualquier frecuencia de muestreo.
  expect(measure(stereo(sine(1000, -23, 5))).integrated).toBeCloseTo(-23, 1);
  expect(measure(stereo(sine(1000, -33, 5, 44100), 44100)).integrated).toBeCloseTo(-33, 1);
  // Por un solo lado, 3 menos.
  expect(measure({ sampleRate: RATE, channels: [sine(1000, -20, 5), new Float32Array(5 * RATE)] }).integrated).toBeCloseTo(-23, 1);
  // Lo grave cuenta menos.
  expect(measure(stereo(sine(30, -23, 5))).integrated).toBeLessThan(-26);
});

test('los silencios y lo muy flojo no bajan la media, y se sabe el trozo más fuerte', () => {
  // EBU 3341, caso 3: 10 s a -36, 60 a -23 y 10 a -36.
  const parts = [sine(1000, -36, 10), sine(1000, -23, 60), sine(1000, -36, 10)];
  const x = new Float32Array(80 * RATE);
  x.set(parts[0]);
  x.set(parts[1], 10 * RATE);
  x.set(parts[2], 70 * RATE);
  const l = measure(stereo(x));
  expect(l.integrated).toBeCloseTo(-23, 1);
  expect(l.loudest).toBeCloseTo(-23, 1);
  expect(measure(stereo(new Float32Array(RATE)))).toEqual({ integrated: -Infinity, loudest: -Infinity, peak: -Infinity });
  expect(measure(stereo(new Float32Array(10))).integrated).toBe(-Infinity);
  expect(measure(stereo(sine(1000, -20, 0.2))).integrated).toBeCloseTo(-20, 0);
});

test('el pico de verdad está a veces entre dos muestras', () => {
  // A un cuarto de la frecuencia y a 45 grados, las muestras se quedan 3 dB por debajo del seno.
  const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(Math.PI / 4 + i * Math.PI / 2) * 0.5);
  expect(20 * Math.log10(Math.max(...x))).toBeCloseTo(-9, 1);
  expect(truePeak({ sampleRate: RATE, channels: [x] })).toBeCloseTo(-6, 0);
});

test('se lleva a un nivel sin que el pico pase del techo', () => {
  const quiet = stereo(sine(1000, -23, 5));
  const up = gainTo(-14, measure(quiet));
  expect(up).toBeCloseTo(9, 1);
  expect(measure(amplify(quiet, up)).integrated).toBeCloseTo(-14, 1);
  // Más no cabe: manda el pico.
  expect(measure(amplify(quiet, gainTo(0, measure(quiet)))).peak).toBeCloseTo(CEILING, 1);
  expect(gainTo(-14, measure(stereo(new Float32Array(RATE))))).toBe(0);
});

test('en vivo, a trozos de cualquier tamaño, da lo mismo que midiéndolo entero', () => {
  const live = new LiveLoudness(RATE);
  const x = new Float32Array(20 * RATE);
  x.set(sine(1000, -23, 12));
  x.set(sine(1000, -14, 8), 12 * RATE);
  for (let at = 0, n = 0; at < x.length; n++) {
    const to = Math.min(x.length, at + 700 + (n % 3) * 211);
    const part = x.subarray(at, to);
    live.push([part, part]);
    at = to;
  }
  expect(live.integrated).toBeCloseTo(measure(stereo(x)).integrated, 2);
  expect(live.now).toBeCloseTo(-14, 0);
  expect(live.short).toBeCloseTo(-14, 0);
  expect(live.history).toHaveLength(200);
  const silent = new Float32Array(4 * RATE);
  live.push([silent, silent]);
  expect(live.now).toBe(-Infinity);
  expect(live.integrated).toBeGreaterThan(-20);
  expect(new LiveLoudness(RATE).integrated).toBe(-Infinity);
});
