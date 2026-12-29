import { expect, test } from 'vitest';
import { bringChannels } from '../../src/core/bring.ts';
import { createEffect } from '../../src/core/effects.ts';
import { createSynth } from '../../src/core/synth.ts';
import { defaultProject, readProject, type PackedNote, type ProjectState } from '../../src/core/project-state.ts';
import type { TrackState } from '../../src/core/mixer.ts';

const note = (start: number, length = 1): PackedNote => [start, length, 60, 0, 0.8, 0];
const strip = (track: number, over: Partial<TrackState> = {}): TrackState => ({
  track, name: '', volume: 0.7, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [], ...over,
});
/** Bombo (1), palmas (2), charles (3) y caja (4), cada uno en su pista; la caja pasa por una reverb común, la 9. */
function other(): ProjectState {
  const base = defaultProject();
  const comp = { ...createEffect('compressor'), slot: 2 };
  return {
    ...base, lastPattern: 7,
    patterns: [
      { id: 3, name: 'Base', color: '#112233', notes: { 1: [note(0), note(16)], 4: [note(4)] }, lanes: { 'c4.volume': [0, 1], 'c1.pan': [0, 0.2], 't4.fx2.mix': [0, 0.5], 't0.volume': [0, 1] } },
      { id: 5, name: '', notes: { 1: [note(0)] } },
      { id: 7, name: 'Sube', notes: {}, length: 32, curve: { target: 'c4.pitch', points: [] } },
    ],
    mixer: [
      strip(4, { name: 'Caja', sends: [{ track: 0, level: 1 }, { track: 9, level: 0.5 }], effects: [{ ...comp, params: { ...comp.params, sidechain: 1 } }], input: 'both' as never }),
      strip(9, { name: 'Sala', effects: [{ ...createEffect('reverb'), slot: 0 }] }),
      strip(20, { name: 'Otra' }),
    ],
    follows: [{ source: 't9.fx0.mix', target: 'c4.volume', from: 0, to: 1 }, { source: 't20.fx0.mix', target: 'c4.pan', from: 0, to: 1 }],
  };
}
const all = { notes: true, effects: true };

test('un canal de otra canción llega con otro número, sus notas, su pista y las pistas a las que va', () => {
  const mine = defaultProject();
  const now = bringChannels(mine, other(), { channels: [4], ...all });
  expect(now.channels.slice(0, 4)).toEqual(mine.channels);
  const [came] = now.channels.slice(4);
  expect(came).toMatchObject({ id: 5, name: 'Snare', sample: 'kit:Snare', mixerTrack: 5 });
  // Solo los patrones donde toca, con lo suyo y lo que duraban.
  expect(now.patterns.slice(1)).toEqual([
    { id: 2, name: 'Base', color: '#112233', length: 32, notes: { 5: [note(4)] }, lanes: { 'c5.volume': [0, 1], 't5.fx2.mix': [0, 0.5] } },
    { id: 3, name: 'Sube', length: 32, notes: {}, curve: { target: 'c5.pitch', points: [] } },
  ]);
  expect(now.lastPattern).toBe(3);
  expect(now.mixer.map(({ track, name, sends }) => ({ track, name, sends }))).toEqual([
    { track: 5, name: 'Caja', sends: [{ track: 0, level: 1 }, { track: 6, level: 0.5 }] },
    { track: 6, name: 'Sala', sends: [{ track: 0, level: 1 }] },
  ]);
  // El bombo que escuchaba el compresor no ha venido, y nadie ha pedido abrir el micro.
  expect(now.mixer[0].effects[0].params.sidechain).toBe(0);
  expect(now.mixer[0].input).toBeUndefined();
  expect(now.follows).toEqual([{ source: 't6.fx0.mix', target: 'c5.volume', from: 0, to: 1 }]);
  // Se puede guardar y volver a leer tal cual.
  expect(readProject(JSON.parse(JSON.stringify(now))).channels).toHaveLength(5);
  expect(mine).toEqual(defaultProject());
});

test('si viene también lo que escucha el compresor, lo sigue escuchando', () => {
  const now = bringChannels(defaultProject(), other(), { channels: [1, 4], ...all });
  expect(now.channels.slice(4).map((c) => c.mixerTrack)).toEqual([5, 6]);
  expect(now.mixer.find((t) => t.name === 'Caja')!.effects[0].params.sidechain).toBe(5);
});

test('sin notas ni efectos, solo el sonido, en una pista libre', () => {
  const mine = { ...defaultProject(), mixer: [strip(5), strip(7, { sends: [{ track: 6, level: 1 }] })] };
  const now = bringChannels(mine, other(), { channels: [4], notes: false, effects: false });
  expect(now.patterns).toEqual(mine.patterns);
  expect(now.mixer).toEqual(mine.mixer);
  expect(now.follows).toBeUndefined();
  // La 5 y la 7 tienen algo, y a la 6 va la 7.
  expect(now.channels[4].mixerTrack).toBe(8);
});

test('una capa sigue a su canal si viene con ella; si no, se queda con sus notas', () => {
  const from = other();
  from.channels[1] = { ...from.channels[1], receives: 1 };
  const both = bringChannels(defaultProject(), from, { channels: [1, 2], ...all });
  expect(both.channels.slice(4).map((c) => c.receives)).toEqual([undefined, 5]);
  const alone = bringChannels(defaultProject(), from, { channels: [2], ...all });
  expect(alone.channels[4]).not.toHaveProperty('receives');
  expect(alone.patterns.slice(1).map((p) => p.notes)).toEqual([{ 5: [note(0), note(16)] }, { 5: [note(0)] }]);
});

test('un plugin es otro, aunque venga de la misma canción', () => {
  const from = other();
  const plugin = { key: 'uno', id: 'x', name: 'X', vendor: '', state: 'abc' };
  from.channels[3] = { ...from.channels[3], synth: { ...createSynth('trio'), plugin } };
  const { synth } = bringChannels(from, from, { channels: [4], ...all }).channels[4];
  expect(synth!.plugin).toMatchObject({ id: 'x', state: 'abc' });
  expect(synth!.plugin!.key).not.toBe('uno');
});
