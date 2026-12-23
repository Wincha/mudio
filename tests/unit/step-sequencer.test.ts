import { expect, test } from 'vitest';
import { stepNote, patternLength } from '../../src/core/notes.ts';
import { eventsIn, pack, StepSequencer, STRIDE } from '../../src/core/step-sequencer.ts';
import { Transport } from '../../src/core/transport.ts';

const SR = 48000;
const loop = (length: number, ...starts: number[]) =>
  ({ events: pack(starts.map((start) => ({ start, length: 0, note: 60, gain: 1, pan: 0 }))), length, offset: 0 });
const all = loop(16, ...Array(16).keys());

function run(seq: StepSequencer, from: number, to: number): number[] {
  const hits: number[] = [];
  for (let f = from; f < to; f += 128) seq.process(f, 128, (frame) => hits.push(frame));
  return hits;
}

test('dispara los pasos encendidos en su frame exacto y repite el patrón', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = loop(16, 0, 4, 8, 12);
  seq.addSegment({ time: 0.1, step: 0, stepSeconds: 0.01 });
  expect(run(seq, 0, 14336)).toEqual([0, 4, 8, 12, 16].map((k) => 4800 + k * 480));
});

test('con un tempo que no cae en frames enteros no se acumula error', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = all;
  const stepSeconds = 60 / 133 / 4;
  seq.addSegment({ time: 0, step: 0, stepSeconds });
  const hits = run(seq, 0, SR * 60);
  hits.forEach((f, k) => expect(f).toBe(Math.round(k * stepSeconds * SR)));
  expect(hits.length).toBe(532);
});

test('un cambio de tempo no repite ni pierde pasos, aunque lleguen varios juntos', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = all;
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.1 });
  seq.addSegment({ time: 0.25, step: 2.5, stepSeconds: 0.2 });
  seq.addSegment({ time: 0.35, step: 3, stepSeconds: 0.05 });
  expect(run(seq, 0, SR * 0.48)).toEqual([0, 0.1, 0.2, 0.35, 0.4, 0.45].map((t) => t * SR));
});

test('parar lo detiene y lo muy atrasado no se amontona', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = all;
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

test('el patrón dura los compases que hagan falta hasta su última nota', () => {
  const steps = (...on: number[]) => on.map(stepNote);
  expect(patternLength([])).toBe(16);
  expect(patternLength([steps(), steps(15)])).toBe(16);
  expect(patternLength([steps(0), steps(3, 16)])).toBe(32);
  expect(patternLength([steps(511), steps(0)])).toBe(512);
  // Un paso retrasado sigue siendo de su compás, y una nota cuenta hasta donde acaba.
  expect(patternLength([[{ ...stepNote(15), start: 15.9 }]])).toBe(16);
  expect(patternLength([[{ ...stepNote(12), length: 4 }]])).toBe(16);
  expect(patternLength([[{ ...stepNote(12), length: 5 }]])).toBe(32);
});

test('un patrón de dos compases suena entero antes de repetirse', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = loop(32, 20, 0);
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.01 });
  expect(run(seq, 0, 480 * 54)).toEqual([0, 20, 32, 52].map((k) => k * 480));
});

test('el desplazamiento mueve el inicio de la vuelta, y dos notas a la vez suenan las dos', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = { ...loop(16, 0, 0), offset: 4 };
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.01 });
  expect(run(seq, 0, 480 * 24)).toEqual([4, 4, 20, 20].map((k) => k * 480));
});

test('las notas entre pasos suenan en su sitio, cada una con sus valores', () => {
  const seq = new StepSequencer(SR);
  seq.sequence = {
    events: pack([
      { start: 2.25, length: 3, note: 67.5, gain: 0.5, pan: -1 },
      { start: 1 / 3, length: 0, note: 60, gain: 1, pan: 0 },
    ]), length: 16, offset: 0,
  };
  seq.addSegment({ time: 0, step: 0, stepSeconds: 0.1 });
  const hits: number[][] = [];
  for (let f = 0; f < 480 * 60; f += 128) {
    seq.process(f, 128, (frame, stepSeconds, e, i) => hits.push([frame, stepSeconds, ...e.slice(i + 1, i + 5)]));
  }
  expect(hits).toEqual([[1600, 0.1, 0, 60, 1, 0], [10800, 0.1, 3, 67.5, 0.5, -1]]);
});

test('eventsIn reparte cada nota en un solo tramo, también al cruzar la vuelta', () => {
  const sequence = loop(16, 0, 5.1, 15.95);
  const seen: number[] = [];
  let from = 3;
  for (let to = 3; to < 40; to += 0.37) {
    eventsIn(sequence, from, to, (step) => seen.push(Number(step.toFixed(2))));
    from = to;
  }
  expect(seen).toEqual([5.1, 15.95, 16, 21.1, 31.95, 32, 37.1]);
});

test('una nota con probabilidad suena unas vueltas sí y otras no, las mismas con la misma semilla', () => {
  const once = (chance: number, seed?: number) =>
    ({ events: pack([{ start: 0.5, length: 0, note: 60, gain: 1, pan: 0, chance }]), length: 1, offset: 0, seed });
  const heard = (s: ReturnType<typeof once>, step = 400) => {
    const out: number[] = [];
    for (let from = 0; from < 400; from += step) eventsIn(s, from, from + step, (at) => out.push(at));
    return out;
  };
  expect(heard(once(1))).toHaveLength(400);
  expect(heard(once(0))).toHaveLength(0);
  const half = heard(once(0.5, 7));
  expect(half.length).toBeGreaterThan(160);
  expect(half.length).toBeLessThan(240);
  expect(heard(once(0.25, 7)).length).toBeLessThan(half.length);
  // Lo mismo en tramos cortos, como en el hilo de audio, y otra cosa con otra semilla.
  expect(heard(once(0.5, 7), 0.37)).toEqual(half);
  expect(heard(once(0.5, 8))).not.toEqual(half);
});

test('la probabilidad viaja con la nota y, sin ella, suena siempre', () => {
  const events = pack([{ start: 0, length: 0, note: 60, gain: 1, pan: 0 }, { start: 1, length: 0, note: 60, gain: 1, pan: 0, chance: 0.3 }]);
  expect(events.length).toBe(2 * STRIDE);
  expect([events[5], events[STRIDE + 5]]).toEqual([1, 0.3]);
});

test('de lo que se canta viaja su lugar en la lista, cada sílaba una vez', () => {
  const words = [''];
  const note = (start: number, text?: string) => ({ start, length: 1, note: 60, gain: 1, pan: 0, ...(text && { text }) });
  const events = pack([note(0, 'ho'), note(1, '-la'), note(2), note(3, 'ho')], words);
  expect(words).toEqual(['', 'ho', '-la']);
  expect([0, 1, 2, 3].map((i) => events[i * STRIDE + 6])).toEqual([1, 2, 0, 1]);
});

test('lo que no son notas no tiene probabilidad, tenga los números que tenga', () => {
  // El sexto número, a cero: en una nota sería no sonar nunca.
  const events = Float64Array.from([2, 0, 0, 0, 0, 0, 0, 0]);
  const heard = (stride?: number) => {
    const steps: number[] = [];
    eventsIn({ events, length: 16, offset: 0 }, 0, 16, (step) => steps.push(step), stride);
    return steps;
  };
  expect([heard(), heard(8)]).toEqual([[], [2]]);
});
