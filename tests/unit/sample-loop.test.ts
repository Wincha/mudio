import { expect, test } from 'vitest';
import { DEFAULTS, mergeParams } from '../../src/core/instrument.ts';
import { decodePreset, encodePreset } from '../../src/core/preset-file.ts';
import { defaultProject, readProject, settingsOf } from '../../src/core/project-state.ts';
import { loopToDsp, packCut, readCut, readWavLoop, WHOLE } from '../../src/core/sample-loop.ts';

/** Un wav con esos trozos detrás de `fmt `. */
function wav(...chunks: [string, number[]][]): ArrayBuffer {
  const all: [string, number[]][] = [['fmt ', [0x00010001, 44100, 88200, 0x00100002]], ...chunks];
  const size = all.reduce((sum, [, words]) => sum + 8 + words.length * 4, 4);
  const v = new DataView(new ArrayBuffer(size + 8));
  let at = 0;
  const text = (s: string) => { for (const c of s) v.setUint8(at++, c.charCodeAt(0)); };
  const u32 = (x: number) => { v.setUint32(at, x, true); at += 4; };
  text('RIFF');
  u32(size);
  text('WAVE');
  for (const [id, words] of all) {
    text(id);
    u32(words.length * 4);
    words.forEach(u32);
  }
  return v.buffer;
}
const smpl = (...loop: number[]): [string, number[]] => ['smpl', [0, 0, 22675, 60, 0, 0, 0, 1, 0, 0, ...loop, 0, 0]];

test('los puntos de bucle salen del wav, estén donde estén', () => {
  const want = { loopStart: 100 / 44100, loopEnd: 501 / 44100 };
  expect(readWavLoop(wav(['data', [1, 2, 3]], smpl(0, 100, 500)))).toEqual(want);
  expect(readWavLoop(wav(smpl(1, 100, 500), ['data', [1]]))).toEqual(want);
  // Sin bucle, del revés, cortado o de otra cosa.
  for (const file of [wav(['data', [1]]), wav(smpl(0, 500, 100)), wav(['smpl', [0, 0, 0, 60, 0, 0, 0, 1, 0]]), new ArrayBuffer(3), new TextEncoder().encode('ID3 un mp3 cualquiera, más largo que una cabecera').buffer]) {
    expect(readWavLoop(file as ArrayBuffer)).toBeUndefined();
  }
});

test('el bucle y los trozos se guardan en el proyecto, y en los presets con su sample', async () => {
  const cut = { start: 0.1, end: Infinity, loop: 'pingPong' as const, loopStart: 0.2, loopEnd: 0.4, loopFade: 0.3, slices: [0.1, 0.3] };
  const state = defaultProject();
  expect(state.channels[0].params).toMatchObject({ end: null, loop: 'off', loopEnd: null });
  state.channels[0].params = { ...state.channels[0].params, ...packCut(cut) };
  const { loop: _, loopStart: __, loopEnd: ___, loopFade: ____, ...old } = state.channels[1].params;
  state.channels[1].params = old as never;
  const { channels } = readProject(JSON.parse(JSON.stringify(state)));
  expect(settingsOf(channels[0]).params).toEqual(mergeParams(DEFAULTS, cut));
  expect(settingsOf(channels[1]).params).toEqual(DEFAULTS);
  expect(readCut({ loop: 'otro', loopStart: -3, loopFade: 9, loopEnd: 'x' })).toEqual({ ...WHOLE, loopFade: 1 });

  const sample = { id: 'a', name: 'a.wav', size: 3, root: 60, fineTune: 0, ...packCut(cut) };
  const file = await encodePreset({ kind: 'sampler', name: 'Uno', values: {}, sample }, 'deflate');
  expect((await decodePreset(await file.arrayBuffer())).preset.sample).toEqual(sample);
});

test('al motor van el modo, los puntos y el fundido', () => {
  expect(loopToDsp(DEFAULTS).mode).toBe(0);
  expect(loopToDsp({ ...DEFAULTS, loop: 'forward', loopStart: 1, loopEnd: 2, loopFade: 0.5 })).toEqual({ mode: 1, start: 1, end: 2, fade: 0.5 });
});
