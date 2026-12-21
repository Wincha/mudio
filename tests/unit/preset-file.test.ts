import { expect, test } from 'vitest';
import { DEFAULTS } from '../../src/core/instrument.ts';
import { decodePreset, encodePreset, presetTarget, type PresetFile } from '../../src/core/preset-file.ts';
import { packCut, WHOLE } from '../../src/core/sample-loop.ts';
import { defaultSampleFx } from '../../src/core/sample-fx.ts';
import { readSamplerValues, samplerValues } from '../../src/core/sampler-preset.ts';
import { openZip, zip } from '../../src/core/zip.ts';

const text = (x: object) => new TextEncoder().encode(JSON.stringify(x));
const handmade = async (preset: object, manifest = {}) => (await zip([
  { name: 'manifest.json', bytes: text({ format: 'mudio-preset', version: 1, compatible: 1, ...manifest }) },
  { name: 'preset.json', bytes: text(preset) },
])).arrayBuffer();
const round = async (p: PresetFile) => (await decodePreset(await (await encodePreset(p, 'deflate')).arrayBuffer())).preset;

test('un preset va a un archivo y vuelve igual, sea de lo que sea', async () => {
  for (const kind of ['effect.reverb', 'synth.kick', 'sampler']) {
    const preset: PresetFile = { kind, name: 'El mío: «1/2»', values: { a: 1, b: -0.5 } };
    expect(await round(preset)).toEqual(preset);
  }
});

test('el de un sample lleva dentro el archivo de audio y cómo se toca', async () => {
  const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
  const preset: PresetFile = {
    kind: 'sampler', name: 'Bombo', values: {},
    sample: { id: 'abc', name: 'mi/bombo?.wav', size: 4, bytes, root: 57, fineTune: -12, ...packCut(WHOLE), start: 0.1 },
  };
  const file = await (await encodePreset(preset, 'deflate')).arrayBuffer();
  expect([...openZip(new Uint8Array(file)).keys()]).toEqual(['manifest.json', 'preset.json', 'samples/mi_bombo_.wav']);
  const back = (await decodePreset(file)).preset;
  expect({ ...back.sample, bytes: 0 }).toEqual({ ...preset.sample, bytes: 0 });
  expect([...new Uint8Array(back.sample!.bytes!)]).toEqual([1, 2, 3, 4]);
  // Los de fábrica y los que faltan solo se nombran.
  const named = { ...preset, sample: { ...preset.sample!, id: 'kit:Kick', bytes: undefined } };
  expect(await round(named)).toEqual(named);
});

test('un archivo ajeno no cuela nada raro, y lo que no es un preset lanza', async () => {
  const { preset } = await decodePreset(await handmade({
    kind: 'synth.kick', name: 'x'.repeat(500), values: { freq: 1e999, sweep: 'no', drop: 2 },
    sample: { id: 'q', name: 'a.wav', size: 'x', root: 900, fineTune: 1e9, start: -4, end: 'z' },
  }));
  expect(preset.values).toEqual({ drop: 2 });
  expect(preset.name).toHaveLength(100);
  expect(preset.sample).toEqual({ id: 'q', name: 'a.wav', size: 0, bytes: undefined, root: 127, fineTune: 100, ...packCut(WHOLE) });
  await expect(decodePreset(await handmade({ name: 'sin clase', values: {} }))).rejects.toThrow();
  await expect(decodePreset(await handmade({ kind: 'sampler', name: '', values: {} }, { format: 'mudio-theme' }))).rejects.toThrow();
  await expect(decodePreset(text({}).buffer as ArrayBuffer)).rejects.toThrow();
  expect((await decodePreset(await handmade({ kind: 'sampler', name: 'a', values: {} }, { version: 999, app: '999.0.0' }))).newer).toBe(true);
});

test('se sabe dónde va cada uno, y cuáles no se conocen', () => {
  expect(presetTarget('sampler')).toEqual({ type: 'sampler' });
  expect(presetTarget('synth.trio')).toEqual({ type: 'synth', id: 'trio' });
  expect(presetTarget('effect.reverb')).toEqual({ type: 'effect', id: 'reverb' });
  for (const kind of ['synth.toString', 'effect.nada', 'otro', 'synth.', 'sampler.x']) expect(presetTarget(kind), kind).toBeUndefined();
});

test('los ajustes de un sample pasan a números y vuelven', () => {
  const fx = { ...defaultSampleFx(), reverse: 1, pogo: -0.5 };
  const params = { ...DEFAULTS, envelopeOn: true, envelope: { ...DEFAULTS.envelope, attack: 0.5 } };
  const values = samplerValues(fx, params);
  expect(Object.values(values).every((v) => typeof v === 'number')).toBe(true);
  expect(readSamplerValues(values)).toEqual({ fx, params: { envelopeOn: true, envelope: params.envelope, shape: params.shape } });
  expect(readSamplerValues({ 'envelope.attack': -3, 'fx.pogo': 40 })).toEqual({
    fx: { ...defaultSampleFx(), pogo: 1 }, params: { shape: DEFAULTS.shape, envelopeOn: false, envelope: { ...DEFAULTS.envelope, attack: 0 } },
  });
});
