import { expect, test } from 'vitest';
import { afterLead, besideClick, clickAudio, clickTrack } from '../../src/core/click-track.ts';
import { clicksOf } from '../../src/core/export.ts';
import { defaultProject } from '../../src/core/project-state.ts';

const plain = (step: number) => step * 0.125;

test('un compás de entrada y un golpe por tiempo, el primero acentuado', () => {
  const { clicks, lead } = clickTrack([], 32, plain, 0.125);
  expect(lead).toBe(2);
  expect(clicks.map((c) => c.time)).toEqual([-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  expect(clicks.filter((c) => c.accent).map((c) => c.time)).toEqual([-2, 0, 2]);
});

test('sigue los cambios de compás, también en la entrada', () => {
  const { clicks, lead } = clickTrack([{ step: 0, name: '', kind: 'meter', beats: 3, unit: 4 }, { step: 12, name: '', kind: 'meter', beats: 6, unit: 8 }], 24, plain, 0.125);
  expect(lead).toBe(1.5);
  expect(clicks.map((c) => c.time)).toEqual([-1.5, -1, -0.5, 0, 0.5, 1, 1.5, 1.75, 2, 2.25, 2.5, 2.75]);
  expect(clicks.filter((c) => c.accent).map((c) => c.time)).toEqual([-1.5, 0, 1.5]);
});

test('sigue el tempo de la canción, con sus cambios grabados', () => {
  const state = { ...defaultProject(), bpm: 120 };
  state.patterns[0].notes = { 1: [[0, 1, 60, 0, 0.8, 0]] };
  state.clips = [{ pattern: 1, track: 0, start: 0 }];
  expect(clicksOf(state).clicks.map((c) => c.time)).toEqual([-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5]);
  // Desde la mitad, a otro tempo.
  state.lanes = { 'main.tempo': [0, 0.5, 8, 0.25] } as never;
  const { clicks, lead } = clicksOf(state);
  const gaps = clicks.slice(1).map((c, i) => c.time - clicks[i].time);
  expect(lead).toBeCloseTo(gaps[0] * 4, 6);
  expect(gaps[4]).toBeCloseTo(gaps[0], 2);
  expect(gaps[6]).toBeGreaterThan(gaps[0] * 1.3);
});

test('la claqueta va por la izquierda y la canción por la derecha, entera y a su hora', () => {
  const sampleRate = 8000;
  const track = clickTrack([], 16, plain, 0.125);
  const song = { sampleRate, channels: [new Float32Array(sampleRate * 3).fill(0.5), new Float32Array(sampleRate * 3).fill(0.1)] };
  const { channels: [left, right] } = besideClick(song, track);
  expect([left.length, right.length]).toEqual([sampleRate * 5, sampleRate * 5]);
  expect(right.slice(0, sampleRate * 2).every((v) => v === 0)).toBe(true);
  expect(right[sampleRate * 2]).toBeCloseTo(0.3, 5);
  const loudest = (from: number) => Math.max(...left.slice(from * sampleRate, (from + 0.05) * sampleRate));
  expect(loudest(0)).toBeGreaterThan(0.4);
  expect(loudest(2.5)).toBeGreaterThan(0.2);
  expect(loudest(2.25)).toBe(0);
  // En la cola, ya no.
  expect(loudest(4.5)).toBe(0);
  expect(clickAudio(track, sampleRate, sampleRate).channels[0]).toHaveLength(sampleRate * 3);
  expect(afterLead(song, track).channels[1][sampleRate * 2]).toBeCloseTo(0.1, 5);
});
