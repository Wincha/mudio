import { expect, test } from 'vitest';
import { stemTracks } from '../../src/core/export.ts';
import { defaultProject } from '../../src/core/project-state.ts';

test('salen sueltas las pistas que reciben un canal que suena, y las que reciben de ellas, sin la general', () => {
  const state = defaultProject();
  expect(stemTracks(state)).toEqual([1, 2, 3, 4]);
  state.channels[3].muted = true;
  state.channels[2].mixerTrack = 0;
  state.mixer = [{ track: 2, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 9, level: 1 }], effects: [] }];
  expect(stemTracks(state)).toEqual([1, 2, 9]);
});
