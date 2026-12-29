import { expect, test } from 'vitest';
import { createEffect, type EffectState } from '../../src/core/effects.ts';
import { defaultProject } from '../../src/core/project-state.ts';
import { introLoop, mixerTail } from '../../src/core/export.ts';
import type { TrackState } from '../../src/core/mixer.ts';

test('la cola del mezclador sigue el camino más largo, también por los envíos', () => {
  // Cada reverb de estas dura 3,4 s hasta los -100 dB.
  const reverb: EffectState = { slot: 0, ...createEffect('reverb'), params: { seconds: 2, predelay: 0 } };
  const track = (track: number, to: number[], ...effects: EffectState[]): TrackState => ({
    track, name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false,
    sends: to.map((x) => ({ track: x, level: 1 })), effects,
  });
  const tail = (...mixer: TrackState[]) => Math.round(mixerTail({ mixer, bpm: 120 }) * 10) / 10;
  expect(tail()).toBe(0);
  expect(tail(track(1, [0], reverb), track(2, [0], reverb))).toBe(3.4);
  expect(tail(track(1, [0, 2], reverb), track(2, [0], reverb), track(0, [], reverb))).toBe(10.2);
  // La que vuelve más tarde dura más, y la que se corta, solo lo que está abierta.
  const late = { ...reverb, params: { ...reverb.params, return: 4 } };
  expect(tail(track(1, [0], late))).toBe(3.9);
  expect(tail(track(1, [0], { ...late, params: { ...late.params, gate: 4 } }))).toBe(1.1);
  // Una pista sin tocar no está en la lista, pero va a la general.
  expect(tail(track(1, [9], reverb), track(0, [], reverb))).toBe(6.8);
});

test('la intro y el bucle salen del primer marcador de bucle; sin él, o si empieza la canción, no hay intro', () => {
  const state = defaultProject();
  state.clips = [0, 16, 32, 48].map((start) => ({ pattern: 1, track: 0, start }));
  expect(introLoop(state)).toBeUndefined();
  state.markers = [{ step: 0, kind: 'loop', name: '' }];
  expect(introLoop(state)).toBeUndefined();
  state.markers = [{ step: 16, kind: 'loop', name: '' }];
  expect(introLoop(state)).toEqual([16, 64]);
  state.markers.push({ step: 48, kind: 'jump', name: 'Final' });
  expect(introLoop(state)).toEqual([16, 48]);
});
