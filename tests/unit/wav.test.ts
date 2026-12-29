import { expect, test } from 'vitest';
import { readWavLoop } from '../../src/core/sample-loop.ts';
import { encodeWav, WAV_FORMATS, wavSize } from '../../src/core/wav.ts';

const audio = (...channels: number[][]) => ({ sampleRate: 48000, channels: channels.map((c) => Float32Array.from(c)) });
const read = async (blob: Blob) => new DataView(await blob.arrayBuffer());
const text = (v: DataView, at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => v.getUint8(at + i)));
/** Las piezas del archivo, por nombre. */
function chunks(v: DataView) {
  const found: Record<string, [at: number, size: number]> = {};
  for (let at = 12; at < v.byteLength;) {
    const size = v.getUint32(at + 4, true);
    found[text(v, at)] = [at + 8, size];
    at += 8 + size + (size % 2);
  }
  return found;
}

test.each(WAV_FORMATS)('WAV de %s: cabecera y tamaño correctos', async (format) => {
  const a = audio([0, 0.5, -0.5], [1, -1, 0]);
  const blob = await encodeWav(a, format);
  const v = await read(blob);
  expect(blob.type).toBe('audio/wav');
  expect([text(v, 0), text(v, 8), v.getUint32(4, true)]).toEqual(['RIFF', 'WAVE', v.byteLength - 8]);
  const { 'fmt ': [fmt], data: [, size] } = chunks(v);
  const bits = format === 'float' ? 32 : Number(format);
  expect([v.getUint16(fmt, true), v.getUint16(fmt + 2, true), v.getUint32(fmt + 4, true)]).toEqual([format === 'float' ? 3 : 1, 2, 48000]);
  expect([v.getUint32(fmt + 8, true), v.getUint16(fmt + 12, true), v.getUint16(fmt + 14, true)]).toEqual([48000 * 2 * bits / 8, 2 * bits / 8, bits]);
  expect(size).toBe(3 * 2 * bits / 8);
  expect(v.byteLength).toBe(wavSize(3, 2, format));
});

test('24 bits y coma flotante guardan cada muestra en su sitio, sin dar la vuelta al pasarse', async () => {
  const a = audio([0, 0.5, 2], [1, -1, -2]);
  const v = await read(await encodeWav(a, '24'));
  const [at] = chunks(v).data;
  const int = (i: number) => (v.getUint8(at + i * 3) | v.getUint8(at + i * 3 + 1) << 8 | v.getInt8(at + i * 3 + 2) << 16);
  expect([0, 1, 2, 3, 4, 5].map(int)).toEqual([0, 8388607, 4194304, -8388607, 8388607, -8388607]);
  const f = await read(await encodeWav(a, 'float'));
  const [from] = chunks(f).data;
  expect([0, 1, 2, 3, 4, 5].map((i) => f.getFloat32(from + i * 4, true))).toEqual([0, 1, 0.5, -1, 2, -2]);
});

test('a 16 bits lleva ruido de una unidad, que deja oír lo que no llega a ella', async () => {
  const quiet = 0.3 / 32767;
  const v = await read(await encodeWav(audio(Array(200_000).fill(quiet)), '16'));
  const [at, size] = chunks(v).data;
  let sum = 0;
  let top = 0;
  for (let i = 0; i < size / 2; i++) {
    const x = v.getInt16(at + i * 2, true);
    sum += x;
    top = Math.max(top, Math.abs(x));
  }
  expect(sum / (size / 2)).toBeCloseTo(0.3, 1);
  expect(top).toBeLessThanOrEqual(2);
});

test('con información del proyecto, el WAV la lleva al final y el tamaño la cuenta', async () => {
  const v = await read(await encodeWav(audio([0, 0.5, -0.5]), '16', { title: 'Mi tema' }));
  expect(v.getUint32(4, true)).toBe(v.byteLength - 8);
  const { LIST: [at], data: [data] } = chunks(v);
  expect(at).toBeGreaterThan(data);
  expect(text(v, at)).toBe('INFO');
  expect(chunks(await read(await encodeWav(audio([0]), '16'))).LIST).toBeUndefined();
});

test('los puntos de bucle van en el WAV como los leen los samplers y los motores de juegos, y se vuelven a leer', async () => {
  const blob = await encodeWav(audio([0, 0.5, -0.5, 0.2, 0.1]), '24', { title: 'Mi tema' }, { start: 1, end: 5 });
  const v = await read(blob);
  expect(v.getUint32(4, true)).toBe(v.byteLength - 8);
  const { smpl: [at, size], LIST, data } = chunks(v);
  expect(size).toBe(60);
  // Un bucle hacia delante y sin fin. El último frame también cuenta.
  expect([v.getUint32(at + 8, true), v.getUint32(at + 28, true), v.getUint32(at + 40, true), v.getUint32(at + 44, true), v.getUint32(at + 48, true), v.getUint32(at + 56, true)])
    .toEqual([Math.round(1e9 / 48000), 1, 0, 1, 4, 0]);
  expect(LIST).toBeDefined();
  // Con los datos impares, lo que va detrás sigue en su sitio.
  expect(data[1] % 2).toBe(1);
  expect(readWavLoop(await blob.arrayBuffer())).toEqual({ loopStart: 1 / 48000, loopEnd: 5 / 48000 });
});
