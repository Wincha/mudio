import { expect, test } from 'vitest';
import { decodeMixer, encodeMixer } from '../../src/core/mixer-file.ts';
import { Mixer, type TrackState } from '../../src/core/mixer.ts';
import { zip } from '../../src/core/zip.ts';

const create = () => {
  const sent: { type: string; track?: number }[] = [];
  const port = { onmessage: null, postMessage: (m: { type: string }) => sent.push(m) };
  return { mixer: new Mixer({ port } as unknown as AudioWorkletNode), sent };
};
const round = async (tracks: TrackState[], whole: boolean) =>
  decodeMixer(await (await encodeMixer({ tracks, whole }, 'deflate')).arrayBuffer());
const text = (x: object) => new TextEncoder().encode(JSON.stringify(x));
const handmade = async (mixer: object, manifest = {}) => (await zip([
  { name: 'manifest.json', bytes: text({ format: 'mudio-mixer', version: 1, compatible: 1, ...manifest }) },
  { name: 'mixer.json', bytes: text(mixer) },
])).arrayBuffer();

test('una pista va a un archivo y entra en otra, que conserva sus envíos y si estaba apagada', async () => {
  const { mixer: from } = create();
  from.change(3, { name: 'Bombo', color: '#ff0000', volume: 0.5, pan: -0.25, separation: 0.5, inverted: true, muted: true });
  from.setEffect(3, 2, 'reverb');
  from.changeEffect(3, 2, { mix: 0.4, on: false });
  from.sendOnly(3, 9);
  const { tracks, whole } = await round([from.trackState(3)], false);
  expect(whole).toBe(false);
  expect(tracks).toEqual([from.trackState(3)]);

  const { mixer: to, sent } = create();
  to.setEffect(5, 0, 'delay');
  to.sendOnly(5, 7);
  to.change(8, { volume: 0.1 });
  sent.length = 0;
  to.loadTrack(5, tracks[0]);
  expect(to.trackState(5)).toEqual({ ...from.trackState(3), track: 5, muted: false, sends: [{ track: 7, level: 1 }] });
  expect(to.tracks[8].volume).toBe(0.1);
  // Las demás no se tocan: ni un corte.
  expect(sent.every((m) => m.track === 5)).toBe(true);
  // Una de fábrica también vale: deja la pista limpia.
  to.loadTrack(5, (await round([create().mixer.trackState(1)], false)).tracks[0]);
  expect(to.tracks[5].effects.some(Boolean)).toBe(false);
});

test('entre la general y una pista también se puede, y la general sigue sin ir a ninguna', () => {
  const { mixer } = create();
  mixer.change(4, { volume: 0.7 });
  mixer.loadTrack(0, mixer.trackState(4));
  expect(mixer.trackState(0)).toMatchObject({ volume: 0.7, sends: [] });
  mixer.loadTrack(6, mixer.trackState(0));
  expect(mixer.trackState(6)).toMatchObject({ volume: 0.7, sends: [{ track: 0, level: 1 }] });
});

test('importar una pista no rompe el solo: al quitarlo, las demás vuelven', () => {
  const { mixer } = create();
  mixer.solo(2);
  expect(mixer.tracks[3].muted).toBe(true);
  mixer.loadTrack(2, mixer.trackState(1));
  mixer.solo(2);
  expect(mixer.tracks[3].muted).toBe(false);
});

test('el mezclador entero va y vuelve, con sus envíos', async () => {
  const { mixer } = create();
  mixer.change(0, { volume: 0.9 });
  mixer.setEffect(2, 0, 'eq');
  mixer.sendOnly(2, 10);
  const { tracks, whole } = await round(mixer.state, true);
  expect(whole).toBe(true);
  const { mixer: other } = create();
  other.change(50, { volume: 0 });
  other.restore(tracks);
  expect(other.state).toEqual(mixer.state);
});

test('lo raro de un archivo ajeno se corrige, y lo que no es un mezclador lanza', async () => {
  const { tracks } = await decodeMixer(await handmade({ tracks: [
    { track: 999, volume: 1e9, pan: 'x', color: 'url(malo)', effects: [{ slot: 0, id: 'nada' }, { slot: 1, id: 'reverb', params: { size: 1e9 } }] },
  ] }));
  expect(tracks[0]).toMatchObject({ track: 125, volume: 1.25, pan: 0, color: undefined, name: '' });
  expect(tracks[0].effects.map((e) => e.id)).toEqual(['reverb']);
  await expect(decodeMixer(await handmade({ tracks: [], whole: false }))).rejects.toThrow();
  await expect(decodeMixer(await handmade({ tracks: 'x' }))).rejects.toThrow();
  await expect(decodeMixer(await handmade({ tracks: [null] }))).rejects.toThrow();
  await expect(decodeMixer(await handmade({ tracks: [], whole: true }, { format: 'mudio-preset' }))).rejects.toThrow();
  expect((await decodeMixer(await handmade({ tracks: [], whole: true }))).tracks).toEqual([]);
});
