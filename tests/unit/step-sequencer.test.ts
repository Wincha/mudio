import { expect, test } from 'vitest';
import { patternLength, StepSequencer } from '../../src/core/step-sequencer.ts';
import { Transport } from '../../src/core/transport.ts';

const SR = 48000;
const all = new Uint8Array(16).fill(1);

function run(seq: StepSequencer, from: number, to: number): number[] {
  const hits: number[] = [];
  for (let f = from; f < to; f += 128) seq.process(f, 128, (frame) => hits.push(frame));
  return hits;
}

test('dispara los pasos encendidos en su frame exacto y repite el patrón', () => {
  const seq = new StepSequencer(SR);
  seq.steps = all.map((_, i) => Number(i % 4 === 0));
  seq.addSegment({ time: 0.1, step: 0, stepSeconds: 0.01 });
  expect(run(seq, 0, 14336)).toEqual([0, 4, 8, 12, 16].map((k) => 4800 + k * 480));
});

test('con un tempo que no cae en frames enteros no se acumula error', () => {
  const seq = new StepSequencer(SR);
  seq.steps = all;
  const stepSeconds = 60 / 133 / 4;
  seq.addSegment({ time: 0, step: 0, stepSeconds });
  const hits = run(seq, 0, SR * 60);
  hits.forEach((f, k) => expect(f).toBe(Math.round(k * stepSeconds * SR)));
  expect(hits.length).toBe(532);
});

test('un cambio de tempo no repite ni pierde pasos, aunque lleguen varios juntos', () => {
  const seq = new StepSequencer(SR);
  seq.steps = all;
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.1 });
  seq.addSegment({ time: 0.25, step: 2.5, stepSeconds: 0.2 });
  seq.addSegment({ time: 0.35, step: 3, stepSeconds: 0.05 });
  expect(run(seq, 0, SR * 0.48)).toEqual([0, 0.1, 0.2, 0.35, 0.4, 0.45].map((t) => t * SR));
});

test('parar lo detiene y lo muy atrasado no se amontona', () => {
  const seq = new StepSequencer(SR);
  seq.steps = all;
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.1 });
  expect(run(seq, 48000, 48000 + 1280)).toEqual([48000]);
  seq.stop();
  expect(run(seq, 49280, 96000)).toEqual([]);
});

test('el transporte conserva la posición al cambiar el tempo', () => {
  const clock = { currentTime: 0 };
  const t = new Transport(clock, 150);
  const segments: unknown[] = [];
  t.onSegment = (s) => segments.push(s);
  t.play();
  const start = t.segment!.time;
  clock.currentTime = start + 0.42;
  const before = t.positionAt(start + 1);
  t.bpm = 75;
  expect(t.positionAt(t.segment!.time)).toBeCloseTo((t.segment!.time - start) / 0.1, 9);
  expect(t.positionAt(start + 1)).toBeLessThan(before);
  t.stop();
  expect([segments.length, segments[2], t.playing]).toEqual([3, null, false]);
});

test('el patrón dura los compases que hagan falta hasta el último paso encendido', () => {
  const steps = (...on: number[]) => Array.from({ length: 512 }, (_, i) => on.includes(i));
  expect(patternLength([])).toBe(16);
  expect(patternLength([steps(), steps(15)])).toBe(16);
  expect(patternLength([steps(0), steps(3, 16)])).toBe(32);
  expect(patternLength([steps(511), steps(0)])).toBe(512);
});

test('un patrón de dos compases suena entero antes de repetirse', () => {
  const seq = new StepSequencer(SR);
  seq.steps = Uint8Array.from({ length: 32 }, (_, i) => Number(i === 0 || i === 20));
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.01 });
  expect(run(seq, 0, 480 * 54)).toEqual([0, 20, 32, 52].map((k) => k * 480));
});

test('el desplazamiento mueve el inicio de la vuelta, y un paso doble da dos golpes', () => {
  const seq = new StepSequencer(SR);
  seq.steps = Uint8Array.from({ length: 16 }, (_, i) => (i === 0 ? 2 : 0));
  seq.offset = 4;
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.01 });
  const hits: number[][] = [];
  for (let f = 0; f < 480 * 24; f += 128) seq.process(f, 128, (frame, _, times) => hits.push([frame, times]));
  expect(hits).toEqual([[4 * 480, 2], [20 * 480, 2]]);
});
