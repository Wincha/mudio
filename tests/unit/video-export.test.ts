import { expect, test } from 'vitest';
import { frameAudio, opusHead, stepAt } from '../../src/core/video-export.ts';

test('el paso de cada momento sigue los tramos del tempo', () => {
  const segments = [{ time: 0, step: 0, stepSeconds: 0.125 }, { time: 2, step: 16, stepSeconds: 0.1 }];
  expect(stepAt(segments, 0)).toBe(0);
  expect(stepAt(segments, 1)).toBe(8);
  expect(stepAt(segments, 3)).toBeCloseTo(26);
});

test('la cabecera de Opus: canales, lo que se descarta al principio y la frecuencia, en little endian', () => {
  const head = opusHead(2, 48000, 312);
  expect(new TextDecoder().decode(head.subarray(0, 8))).toBe('OpusHead');
  const view = new DataView(head.buffer);
  expect([head.length, head[8], head[9], view.getUint16(10, true), view.getUint32(12, true), view.getInt16(16, true), head[18]])
    .toEqual([19, 1, 2, 312, 48000, 0, 0]);
});

test('cada fotograma ve lo último que ha sonado: la onda en mono y el espectro en bandas, como el del navegador', () => {
  const rate = 48000;
  const sine = Float32Array.from({ length: rate }, (_, i) => Math.sin(2 * Math.PI * 1000 * i / rate));
  const audio = { sampleRate: rate, channels: [sine, sine] };
  const wave = new Float32Array(2048);
  const bands: number[] = [];
  frameAudio(audio, 10000, wave, bands);
  expect(wave[2047]).toBeCloseTo(sine[9999], 5);
  expect(wave[0]).toBeCloseTo(sine[10000 - 2048], 5);
  expect(bands).toHaveLength(32);
  const loudest = bands.indexOf(Math.max(...bands));
  expect(bands[loudest]).toBe(1);
  expect(bands[0]).toBe(0);
  // Al principio, lo de antes es silencio.
  frameAudio(audio, 100, wave, bands);
  expect(wave[0]).toBe(0);
  expect(wave[2047]).toBeCloseTo(sine[99], 5);
});
