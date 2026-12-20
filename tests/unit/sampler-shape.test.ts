import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { compileChannel, OPS, STRIDE } from '../../src/core/automation.ts';
import type { Channel } from '../../src/core/channel.ts';
import { DEFAULTS, mergeParams, type ParamChanges } from '../../src/core/instrument.ts';
import { handleOf } from '../../src/core/knobs.ts';
import type { Mixer } from '../../src/core/mixer.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { DEFAULT_SHAPE, deepest, moves, readShape, SHAPE_PARAMS, shapeToDsp } from '../../src/core/sampler-shape.ts';
import { completeSamplerValues, readSamplerValues, samplerValues } from '../../src/core/sampler-preset.ts';
import { createSynth } from '../../src/core/synth.ts';

const { shape: _, ...old } = DEFAULTS;

test('los parámetros van en el orden del motor', () => {
  const rust = readFileSync('crates/dsp/src/shape.rs', 'utf8');
  const at = (name: string) => Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(rust)![1]);
  const ids = SHAPE_PARAMS.map((p) => p.id);
  expect(ids).toHaveLength(at('PARAMS'));
  expect(new Set(ids).size).toBe(ids.length);
  expect(['FILTER', 'CUTOFF', 'RESONANCE'].map((x) => ids[at(x)])).toEqual(['filter', 'cutoff', 'resonance']);
  const names = { VOLUME: 'volume', PAN: 'pan', PITCH: 'pitch', CUT: 'cutoff', RES: 'resonance' };
  for (const [name, target] of Object.entries(names)) {
    expect(ids[at('LFO') + at(name) * at('PER_LFO')]).toBe(`${target}LfoShape`);
    expect(ids[at('LFO') + at(name) * at('PER_LFO') + at('AMOUNT')]).toBe(`${target}LfoAmount`);
    if (name !== 'VOLUME') expect(ids[at('ENVELOPE') + (at(name) - 1) * at('PER_ENVELOPE')]).toBe(`${target}EnvAmount`);
  }
  expect(shapeToDsp(DEFAULT_SHAPE).slice(0, 3)).toEqual([1, 20000, 0]);
});

test('se guardan en el proyecto y en los presets, y lo que falta o no vale queda de fábrica', () => {
  const shape = readShape({ cutoff: 500, pitchEnvAmount: 12, panLfoMode: 2, otro: 3, resonance: 'x', filter: 99 });
  expect(shape).toEqual({ ...DEFAULT_SHAPE, cutoff: 500, pitchEnvAmount: 12, panLfoMode: 2, filter: 6 });
  const state = defaultProject();
  state.channels[0].params = { ...state.channels[0].params, shape };
  state.channels[1].params = { ...old, end: null } as never;
  const { channels } = readProject(JSON.parse(JSON.stringify(state)));
  expect([channels[0].params.shape, channels[1].params.shape]).toEqual([shape, DEFAULT_SHAPE]);
  const params = mergeParams(DEFAULTS, { shape: { cutoff: 900 } });
  expect(params.shape).toEqual({ ...DEFAULT_SHAPE, cutoff: 900 });
  const { fx } = readSamplerValues({});
  expect(readSamplerValues(samplerValues(fx, params)).params.shape).toEqual(params.shape);
  expect(readSamplerValues({}).params.shape).toEqual(DEFAULT_SHAPE);
  // Un preset de antes sigue siendo el mismo con los ajustes de ahora.
  const now = samplerValues(fx, DEFAULTS);
  expect(completeSamplerValues(Object.fromEntries(Object.entries(now).filter(([id]) => !id.startsWith('shape.'))))).toEqual(now);
});

test('se graban como eventos, salvo si el canal es un sintetizador', () => {
  const base = { volume: 1, pan: 0, pitch: 0, pitchRange: 2, muted: false, params: DEFAULTS };
  const lanes = new Map([['sampler.cutoff', [[4, 0]] as [number, number][]]]);
  const events = compileChannel(base, lanes);
  expect([events.length / STRIDE, ...events]).toEqual([2, 0, OPS.shape, 1, 20000, 0, 4, OPS.shape, 1, 20, 0]);
  expect(compileChannel({ ...base, synth: createSynth('trio') }, lanes)).toHaveLength(0);
  const fake = { params: DEFAULTS, setParams(c: ParamChanges) { fake.params = mergeParams(fake.params, c); } };
  const channel = fake as unknown as Channel;
  const handle = handleOf('c1.sampler.resonance', {} as Mixer, () => channel)!;
  expect(handle.get()).toBe(0);
  const back = handle.keep();
  handle.set(0.5);
  expect(channel.params.shape.resonance).toBe(0.5);
  back();
  expect(channel.params.shape.resonance).toBe(0);
  expect(handleOf('c1.sampler.nada', {} as Mixer, () => channel)).toBeUndefined();
});

test('cuánto baja el tono, para saber lo que puede durar al exportar', () => {
  const none = () => [];
  expect(deepest(DEFAULT_SHAPE, none)).toBe(0);
  const shape = readShape({ pitchLfoAmount: -3, pitchEnvAmount: -12 });
  expect([deepest(shape, none), moves(shape, 'pitch'), moves(shape, 'pan')]).toEqual([15, true, false]);
  expect(deepest(readShape({ pitchEnvAmount: 12 }), (id) => (id === 'pitchLfoAmount' ? [5] : []))).toBe(5);
});
