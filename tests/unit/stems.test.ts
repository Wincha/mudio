import { expect, test } from 'vitest';
import { rehearse, stemTracks } from '../../src/core/export.ts';
import { defaultProject } from '../../src/core/project-state.ts';

test('salen sueltas las pistas que reciben un canal que suena, y las que reciben de ellas, sin la general', () => {
  const state = defaultProject();
  expect(stemTracks(state)).toEqual([1, 2, 3, 4]);
  state.channels[3].muted = true;
  state.channels[2].mixerTrack = 0;
  state.mixer = [{ track: 2, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 9, level: 1 }], effects: [] }];
  expect(stemTracks(state)).toEqual([1, 2, 9]);
});

test('en una pista de ensayo, lo suyo suena igual y lo demás, doce decibelios por debajo', () => {
  const side = (...x: number[]) => Float32Array.from(x);
  const mix = { sampleRate: 48000, channels: [side(0.8, 0, -1), side(0.4, 1, 0)] };
  const stem = { sampleRate: 48000, channels: [side(0.8, 0, 0), side(0, 0, 0)] };
  const { channels: [left, right], sampleRate } = rehearse(stem, mix);
  expect(sampleRate).toBe(48000);
  // Solo suya, solo de las demás y nada.
  expect(left[0]).toBeCloseTo(0.8, 6);
  expect(20 * Math.log10(-left[2])).toBeCloseTo(-12, 3);
  expect(left[1]).toBe(0);
  expect(20 * Math.log10(right[1])).toBeCloseTo(-12, 3);
});
