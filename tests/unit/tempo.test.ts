import { expect, test } from 'vitest';
import { bpmOf, fractionOfBpm, secondsUntil, tempoAt, tempoSegments, tempoView, type TempoMap } from '../../src/core/tempo.ts';
import { Transport } from '../../src/core/transport.ts';
import { lapSeconds } from '../../src/core/export.ts';
import { defaultProject } from '../../src/core/project-state.ts';
import type { Segment } from '../../src/core/step-sequencer.ts';

/** A 150 hasta el paso 4, a 75 desde el 4 y a 300 desde el 8, en una vuelta de 16. */
const map: TempoMap = { bpm: 150, points: [[4, fractionOfBpm(75)], [8, fractionOfBpm(300)]], length: 16, offset: 0 };
const round = (s: Segment) => ({ time: Number(s.time.toFixed(9)), step: s.step, stepSeconds: Number(s.stepSeconds.toFixed(9)) });

test('el valor de un mando de tempo va de 10 a 522 BPM', () => {
  expect([bpmOf(0), bpmOf(1)]).toEqual([10, 522]);
  expect(bpmOf(fractionOfBpm(128))).toBeCloseTo(128, 9);
});

test('al dibujar el tempo se ve lo que hay alrededor, con líneas de diez en diez', () => {
  expect(tempoView([90, 110])).toEqual([70, 150]);
  expect(tempoView([130])).toEqual([110, 150]);
  expect(tempoView([12, 520])).toEqual([10, 522]);
  for (const [low, high] of [tempoView([60, 200]), tempoView([97, 131])]) expect((high - low) % 40).toBe(0);
});

test('el tempo de cada paso es el del último cambio, y antes del primero, el de la canción, en cada vuelta', () => {
  expect([0, 3.9, 4, 7, 8, 15].map((s) => Math.round(tempoAt(map, s)))).toEqual([150, 150, 75, 75, 300, 300]);
  expect([16, 20, 24].map((s) => Math.round(tempoAt(map, s)))).toEqual([150, 75, 300]);
  expect(Math.round(tempoAt({ ...map, offset: 2 }, 6))).toBe(75);
  expect(tempoAt({ ...map, points: [] }, 9)).toBe(150);
});

test('los tramos empiezan donde cambia el tempo, con la hora que le toca', () => {
  const first: Segment = { time: 1, step: 0, stepSeconds: 0.1 };
  expect(tempoSegments(map, first, 1, { time: 10 }).segments.map(round)).toEqual([
    { time: 1.4, step: 4, stepSeconds: 0.2 }, { time: 2.2, step: 8, stepSeconds: 0.05 },
    { time: 2.6, step: 16, stepSeconds: 0.1 }, { time: 3, step: 20, stepSeconds: 0.2 },
    { time: 3.8, step: 24, stepSeconds: 0.05 }, { time: 4.2, step: 32, stepSeconds: 0.1 },
    { time: 4.6, step: 36, stepSeconds: 0.2 }, { time: 5.4, step: 40, stepSeconds: 0.05 },
    { time: 5.8, step: 48, stepSeconds: 0.1 }, { time: 6.2, step: 52, stepSeconds: 0.2 },
    { time: 7, step: 56, stepSeconds: 0.05 }, { time: 7.4, step: 64, stepSeconds: 0.1 },
    { time: 7.8, step: 68, stepSeconds: 0.2 }, { time: 8.6, step: 72, stepSeconds: 0.05 },
    { time: 9, step: 80, stepSeconds: 0.1 }, { time: 9.4, step: 84, stepSeconds: 0.2 },
  ]);
  // Hasta un paso, y sin cambios, ninguno.
  const some = tempoSegments(map, first, 1, { step: 10 });
  expect([some.segments.length, some.scanned]).toEqual([2, 10]);
  expect(tempoSegments({ ...map, points: [] }, first, 1, { step: 1e6 }).segments).toEqual([]);
});

test('lo que dura una vuelta suma lo de cada tramo', () => {
  expect(secondsUntil(map, 16)).toBeCloseTo(4 * 0.1 + 4 * 0.2 + 8 * 0.05, 9);
  expect(secondsUntil({ ...map, points: [] }, 16)).toBeCloseTo(1.6, 9);
  expect(secondsUntil(map, 6)).toBeCloseTo(0.4 + 0.4, 9);
});

test('el transporte manda por adelantado los tramos del tempo, y la posición los sigue', () => {
  const clock = { currentTime: 0 };
  const t = new Transport(clock, 150);
  const sent: (Segment | null)[] = [];
  t.onSegment = (s) => sent.push(s);
  t.map = map;
  t.play();
  const start = sent[0]!.time;
  expect(sent).toHaveLength(1);
  t.extend(1.5);
  expect(sent.map((s) => s!.step)).toEqual([0, 4, 8]);
  expect(t.positionAt(start + 0.4 + 0.4)).toBeCloseTo(6, 9);
  expect(t.timeAt(10)).toBeCloseTo(start + 0.4 + 0.8 + 0.1, 9);
  // Un tempo nuevo vale desde el último tramo mandado: los anteriores ya no se pueden cambiar.
  clock.currentTime = start + 0.5;
  t.map = { ...map, points: [] };
  const last = sent[sent.length - 1]!;
  expect(round(last)).toEqual({ time: Number((start + 1.2).toFixed(9)), step: 8, stepSeconds: 0.1 });
  t.extend(5);
  expect(sent[sent.length - 1]).toBe(last);
  // Lo mismo, sin cambios, no manda nada.
  t.map = { ...map, points: [] };
  expect(sent[sent.length - 1]).toBe(last);
  t.stop();
  expect(sent[sent.length - 1]).toBeNull();
});

test('al exportar, una vuelta dura lo que suman sus tempos', () => {
  const state = defaultProject();
  state.bpm = 130;
  state.patterns[0].lanes = { 'main.tempo': [8, fractionOfBpm(65)] };
  expect(lapSeconds(state, state.patterns[0].id)).toBeCloseTo(8 * 15 / 130 + 8 * 15 / 65, 9);
});
