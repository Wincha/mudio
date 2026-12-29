import { expect, test } from 'vitest';
import { channelProject, decodeChannel, encodeChannel, presetProject, putChannel, soundOfFile } from '../../src/core/channel-file.ts';
import { pack } from '../../src/core/container.ts';
import { createEffect } from '../../src/core/effects.ts';
import { encodeProject } from '../../src/core/project-file.ts';
import { encodePreset } from '../../src/core/preset-file.ts';
import { defaultProject, type ProjectState } from '../../src/core/project-state.ts';
import type { TrackState } from '../../src/core/mixer.ts';
import { createSynth } from '../../src/core/synth.ts';

const strip = (track: number, over: Partial<TrackState> = {}): TrackState => ({
  track, name: '', volume: 0.7, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [], ...over,
});
const plain = { compression: 'deflate' } as const;
/** El tercero, un canal con de todo, por la pista 7, que pasa por la reverb de la 9. */
function song(): ProjectState {
  const base = defaultProject();
  const channels = base.channels.map((c, i) => (i !== 2 ? c : {
    ...c, name: 'Mi bajo', color: '#aabbcc', sample: 'mio', volume: 0.4, pan: -0.3, muted: true, mixerTrack: 7, pitch: 0.1, pitchRange: 7, fineTune: 12, group: 'Graves',
    time: { ...c.time, swing: 0.4 }, params: { ...c.params, root: 48, start: 0.25, cutGroup: 2, polyphony: 1, keyFrom: 20 }, stretch: undefined,
  }));
  return {
    ...base, bpm: 97, channels, patterns: [{ ...base.patterns[0], notes: { 3: [[0, 1, 60, 0, 0.8, 0]] } }],
    mixer: [strip(7, { name: 'Bajo', sends: [{ track: 9, level: 1 }], effects: [{ ...createEffect('compressor'), slot: 2 }] }), strip(9, { effects: [{ ...createEffect('reverb'), slot: 0 }] }), strip(1)],
  };
}
const bytes = new Uint8Array([1, 2, 3]).buffer;

test('un canal se guarda con toda su configuración, sus pistas y su sample, y se vuelve a leer', async () => {
  const mine = song();
  const file = await encodeChannel(mine, 3, [{ id: 'mio', name: 'bajo.wav', bytes }], [], plain);
  const { project, samples, newer } = await decodeChannel(await file.arrayBuffer());
  expect(newer).toBe(false);
  const { id: _, mixerTrack: __, muted: ___, ...own } = mine.channels[2];
  expect(project.channels).toHaveLength(1);
  expect(JSON.parse(JSON.stringify(project.channels[0]))).toMatchObject(JSON.parse(JSON.stringify(own)));
  // Silenciado es cosa de la canción: se guarda para que suene.
  expect(project.channels[0].muted).toBe(false);
  expect(project.bpm).toBe(97);
  // Sus dos pistas y nada más; sin las notas, que son de la canción.
  expect(project.mixer.map((t) => t.effects.map((e) => e.id))).toEqual([['compressor'], ['reverb']]);
  expect(project.mixer[0].track).toBe(project.channels[0].mixerTrack);
  expect(project.patterns).toHaveLength(1);
  expect(project.patterns[0].notes).toEqual({});
  expect(samples.map((s) => [s.id, s.name, s.bytes.byteLength])).toEqual([['mio', 'bajo.wav', 3]]);
});

test('una canción no es un canal, ni al revés', async () => {
  const whole = await encodeProject(song(), [], [], plain);
  await expect(decodeChannel(await whole.arrayBuffer())).rejects.toThrow();
});

test('el archivo dice lo que es sin abrirlo', async () => {
  const mine = song();
  expect(await soundOfFile('a.mdchannel', await encodeChannel(mine, 3, [], [], plain))).toEqual({ kind: 'sampler' });
  const trio = { ...mine, channels: [{ ...mine.channels[0], synth: createSynth('trio') }] };
  expect(await soundOfFile('A.MDCHANNEL', await encodeChannel(trio, 1, [], [], plain))).toEqual({ kind: 'synth.trio' });
  const plugin = { ...mine, channels: [{ ...mine.channels[0], synth: { ...createSynth('plugin'), plugin: { key: 'k', id: 'x', name: 'Un plugin', state: '' } as never } }] };
  expect(await soundOfFile('a.mdchannel', await encodeChannel(plugin, 1, [], [], plain))).toEqual({ kind: 'synth.plugin', plugin: 'Un plugin' });
  const preset = await encodePreset({ kind: 'synth.fm', name: 'Campana', values: {} }, 'deflate');
  expect(await soundOfFile('a.mdpreset', preset)).toEqual({ kind: 'synth.fm' });
  // Los de antes no lo llevan delante: se mira dentro.
  const old = await pack({ name: 'mudio-preset', version: 20, compatible: 1 }, [{ name: 'preset.json', bytes: new TextEncoder().encode('{"kind":"sampler"}') }], plain);
  expect(await soundOfFile('a.mdpreset', old)).toEqual({ kind: 'sampler' });
  expect(await soundOfFile('a.mdpreset', new Blob(['nada']))).toBeUndefined();
  expect(await soundOfFile('a.wav', new Blob(['nada']))).toBeUndefined();
});

test('puesto en un canal, le cambia todo menos lo que toca y cómo se maneja', () => {
  const into = { ...defaultProject(), mixer: [strip(2, { name: 'Palmas' })] };
  into.channels[1] = { ...into.channels[1], receives: 1, midiIn: 4, group: 'Caja' };
  into.patterns[0].notes = { 2: [[4, 1, 62, 0, 0.8, 0]] };
  const now = putChannel(into, 2, channelProject(song(), 3));
  expect(now.channels.map((c) => c.id)).toEqual([1, 2, 3, 4]);
  expect(now.channels[1]).toMatchObject({ name: 'Mi bajo', volume: 0.4, receives: 1, midiIn: 4, group: 'Caja', muted: false });
  expect(now.patterns).toEqual(into.patterns);
  // Con pistas propias, va a unas libres: por la de antes puede pasar algo más.
  expect(now.channels[1].mixerTrack).toBe(5);
  expect(now.mixer.map((t) => t.track)).toEqual([2, 5, 6]);
  // Si no trae nada en el mixer, sigue por donde iba.
  const bare = putChannel(into, 2, channelProject({ ...song(), mixer: [] }, 3));
  expect(bare.channels[1].mixerTrack).toBe(2);
  expect(bare.mixer).toEqual(into.mixer);
});

test('un preset se puede oír como un canal', () => {
  const { params } = createSynth('trio');
  const synth = presetProject({ kind: 'synth.trio', name: 'Uno', values: params });
  expect(synth.channels[0]).toMatchObject({ name: 'Uno', sample: 'empty', synth: { id: 'trio', params } });
  const sample = presetProject({ kind: 'sampler', name: 'Dos', values: { envelopeOn: 1 }, sample: { id: 'x', name: 'x.wav', size: 3, root: 40, fineTune: 7, start: 0, end: null, loop: 'off', loopStart: 0, loopEnd: null, loopFade: 0, slices: [] } });
  expect(sample.channels[0]).toMatchObject({ sample: 'x', fineTune: 7, params: { root: 40, envelopeOn: true } });
  expect(() => presetProject({ kind: 'effect.reverb', name: 'Tres', values: {} })).toThrow();
});
