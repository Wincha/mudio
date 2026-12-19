import { expect, test } from 'vitest';
import { gainOf, Mixer, TRACKS } from '../../src/core/mixer.ts';

const create = () => {
  const sent: unknown[] = [];
  const port = { onmessage: null, postMessage: (m: unknown) => sent.push(m) };
  return { mixer: new Mixer({ port } as unknown as AudioWorkletNode), sent };
};

test('0 dB al 100 %, +5,6 dB arriba del todo y silencio abajo', () => {
  expect(gainOf(1)).toBe(1);
  expect(20 * Math.log10(gainOf(1.25))).toBeCloseTo(5.6, 1);
  expect(gainOf(0)).toBe(0);
});

test('solo se guarda lo que se ha cambiado, y al cargar otro proyecto lo demás vuelve a su sitio', () => {
  const { mixer, sent } = create();
  expect(mixer.state).toEqual([]);
  mixer.change(3, { volume: 0.5, pan: -1 });
  mixer.change(0, { name: 'General' });
  expect(mixer.state).toEqual([
    { track: 0, name: 'General', volume: 1, pan: 0, muted: false, effects: [] },
    { track: 3, name: '', volume: 0.5, pan: -1, muted: false, effects: [] },
  ]);
  expect(sent).toContainEqual({ type: 'track', track: 3, left: gainOf(0.5), right: 0 });
  mixer.restore([{ track: 7, name: 'x', color: '#ff0000', volume: 1, pan: 0, muted: true, effects: [] }]);
  expect(mixer.tracks[3].volume).toBe(1);
  expect(sent).toContainEqual({ type: 'track', track: 3, left: 1, right: 1 });
  expect(sent.at(-1)).toEqual({ type: 'track', track: 7, left: 0, right: 0 });
  expect(mixer.state).toHaveLength(1);
});

test('solo calla las demás pistas menos la general, y al repetirlo vuelven como estaban', () => {
  const { mixer } = create();
  mixer.change(2, { muted: true });
  const on = () => mixer.tracks.flatMap((t, i) => (t.muted ? [] : [i]));
  mixer.solo(2);
  expect(on()).toEqual([0, 2]);
  mixer.solo(5);
  expect(on()).toEqual([0, 5]);
  mixer.solo(5);
  expect(on()).toHaveLength(TRACKS - 1);
  expect(mixer.tracks[2].muted).toBe(true);
});
