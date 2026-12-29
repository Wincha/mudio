import { expect, test } from 'vitest';
import { defaultProject, readProject, type ChannelState, type PackedNote, type ProjectState } from '../../src/core/project-state.ts';
import { createSynth } from '../../src/core/synth.ts';
import { transposeProject, tuneful } from '../../src/core/transpose.ts';

const note = (n: number): PackedNote => [0, 4, n, 0, 0.8, 0];
/** Bombo (1), bajo (2), una voz grabada (3) y un sample troceado (4). */
function song(): ProjectState {
  const base = defaultProject();
  const plain = base.channels[0];
  const channel = (id: number, name: string, over: Partial<ChannelState> = {}): ChannelState => ({ ...plain, id, name, ...over });
  return {
    ...base,
    channels: [channel(1, 'Kick'), channel(2, 'Bajo', { synth: createSynth('trio') }), channel(3, 'Voz'), channel(4, 'Corte', { params: { ...plain.params, slices: [0, 1] } })],
    patterns: [{ id: 1, name: '', notes: { 1: [note(60)], 2: [note(40), note(126)], 3: [note(60)], 4: [note(61)] } }],
    clips: [{ audio: 3, seconds: 2, track: 0, start: 0 }],
    markers: [{ step: 0, name: 'Am7', kind: 'chord' }, { step: 16, name: 'A', kind: 'jump' }],
    arrangements: { at: 0, name: 'a', others: [{ name: 'b', clips: [], mutedTracks: [], tracks: [], lanes: {}, markers: [{ step: 0, name: 'Bb', kind: 'chord' }] }] },
    key: { root: 9, scale: 'minor' },
  };
}

test('de fábrica se mueve lo que toca notas o se cantó, no la batería ni lo troceado', () => {
  expect(tuneful(song())).toEqual([2, 3]);
  const names = ['Snare', 'Hat', 'Crash', 'Drum loop', 'Piano loop', 'Melodía', 'Trombón', 'Bass 808'];
  const { channels } = song();
  const state = { ...song(), channels: names.map((name, i) => ({ ...channels[0], id: i + 1, name })) };
  expect(tuneful(state).map((id) => names[id - 1])).toEqual(['Piano loop', 'Melodía', 'Trombón', 'Bass 808']);
});

test('suben las notas, el audio, los acordes de todas las disposiciones y la tonalidad', () => {
  const before = song();
  const was = structuredClone(before);
  const now = transposeProject(before, 3, [2, 3, 4]);
  expect(before).toEqual(was);
  const { notes } = now.patterns[0];
  expect(notes[1]).toEqual([note(60)]);
  // Lo que se sale, una octava más abajo.
  expect(notes[2]).toEqual([note(43), note(117)]);
  // Un audio y un troceado se mueven por el sample: sus notas dicen otra cosa.
  expect([notes[3], notes[4]]).toEqual([[note(60)], [note(61)]]);
  expect(now.channels.map((c) => c.stretch)).toEqual([undefined, undefined, { mode: 'voice', time: 1, bpm: 0, shift: 3 }, { mode: 'music', time: 1, bpm: 0, shift: 3 }]);
  expect(now.markers!.map((m) => m.name)).toEqual(['Cm7', 'A']);
  expect(now.arrangements!.others[0].markers![0].name).toBe('C#');
  expect(now.key).toEqual({ root: 0, scale: 'minor' });
  expect(readProject(JSON.parse(JSON.stringify(now))).channels[2].stretch?.shift).toBe(3);
});

test('bajar lo que se subió lo deja como estaba, y cero no toca nada', () => {
  const before = song();
  before.patterns[0].notes[2] = [note(40)];
  expect(transposeProject(transposeProject(before, 5, [2, 3]), -5, [2, 3])).toEqual({ ...before, markers: [{ ...before.markers![0] }, before.markers![1]], arrangements: { ...before.arrangements, others: [{ ...before.arrangements!.others[0], markers: [{ step: 0, name: 'A#', kind: 'chord' }] }] } });
  expect(transposeProject(before, 0, [2])).toBe(before);
});

test('la zona de teclas va con sus notas, y el extremo libre sigue libre', () => {
  const before = song();
  before.channels[1].params = { ...before.channels[1].params, keyFrom: 0, keyTo: 59 };
  expect(transposeProject(before, 2, [2]).channels[1].params).toMatchObject({ keyFrom: 0, keyTo: 61 });
  expect(transposeProject(before, 2, []).channels).toEqual(before.channels);
});
