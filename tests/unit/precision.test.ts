import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { decodeEnvironment } from '../../src/core/environment.ts';
import { mixerMail } from '../../src/engines/mail.ts';
import { PRECISIONS, readPrecision } from '../../src/core/precision.ts';

test('las precisiones van en el mismo orden en la página y en el motor', () => {
  const [, points] = /const POINTS: \[usize; \d+\] = \[(.*?)\];/.exec(readFileSync('crates/dsp/src/resample.rs', 'utf8'))!;
  expect(PRECISIONS.map((p) => (p === 'linear' ? 2 : p === 'cubic' ? 4 : +p.slice(4)))).toEqual(points.split(',').map(Number));
  expect(mixerMail({ type: 'precision', precision: 'sinc64' })).toEqual([[4]]);
});

test('la de oír y la de exportar se guardan con el sonido del programa, y las que no se conocen, no', async () => {
  const read = async (audio: object) => (await decodeEnvironment(new TextEncoder().encode(JSON.stringify({ kind: 'web-studio-environment', version: 1, audio })).buffer)).environment.audio;
  expect(await read({ precision: 'linear', exportPrecision: 'sinc256' })).toEqual({ precision: 'linear', exportPrecision: 'sinc256' });
  expect(await read({ precision: 'mucha', exportPrecision: 3 })).toEqual({});
  expect(readPrecision('sinc16')).toBe('sinc16');
});
