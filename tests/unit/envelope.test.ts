import { expect, test } from 'vitest';
import { curve, follow, inSeconds, readEnvelope, toSteps } from '../../src/core/envelope.ts';
import { DEFAULTS, mergeParams } from '../../src/core/instrument.ts';
import { defaultProject, readProject, settingsOf } from '../../src/core/project-state.ts';
import { defaultSampleFx } from '../../src/core/sample-fx.ts';
import { completeSamplerValues, readSamplerValues, samplerValues } from '../../src/core/sampler-preset.ts';

const base = DEFAULTS.envelope;

test('los tiempos al compás caen en cuartos de paso, y los largos en pasos', () => {
  expect([0, 0.02, 0.25, 0.3, 0.9, 1.1, 4].map(toSteps)).toEqual([0, 0, 1, 1.25, 3.5, 4, 16]);
  const e = { ...base, delay: 0, attack: 0.25, hold: 0.5, decay: 1, release: 2, tempo: 1 };
  expect(inSeconds(e, 0.1)).toEqual({ ...e, attack: 0.1, hold: 0.2, decay: 0.4, release: 0.8 });
  expect(inSeconds(base, 0.1)).toBe(base);
});

test('al pasar al compás y volver dura casi lo mismo', () => {
  const changes = follow(base, true, 0.1);
  expect(changes).toEqual({ delay: 0, attack: 0.0625, hold: 0.25, decay: 0.5, release: 0.25, tempo: 1 });
  expect(follow({ ...base, ...changes }, false, 0.1)).toEqual({ delay: 0, attack: 0.025, hold: 0.1, decay: 0.2, release: 0.1, tempo: 0 });
  expect(follow(base, false, 0.1)).toEqual({});
});

test('la tensión no mueve los extremos', () => {
  for (const t of [-1, -0.3, 0, 0.3, 1]) {
    expect(curve(0, t)).toBeCloseTo(0);
    expect(curve(1, t)).toBeCloseTo(1);
  }
  expect(curve(0.5, 0.5)).toBeGreaterThan(0.8);
  expect(curve(0.5, -0.5)).toBeCloseTo(1 - curve(0.5, 0.5));
});

test('se guardan en el proyecto y en los presets, y sin ellas todo va como antes', () => {
  const envelope = { ...base, decayTension: 0.5, releaseTension: -1, tempo: 1 };
  const state = defaultProject();
  state.channels[0].params = { ...state.channels[0].params, envelope };
  const { attackTension: _, decayTension: __, releaseTension: ___, tempo: ____, ...old } = base;
  state.channels[1].params = { ...state.channels[1].params, envelope: old as never };
  const { channels } = readProject(JSON.parse(JSON.stringify(state)));
  expect(channels.slice(0, 2).map((c) => settingsOf(c).params.envelope)).toEqual([envelope, base]);
  expect(readEnvelope({ attack: -1, attackTension: 9, tempo: 'sí' }, base)).toEqual({ ...base, attack: 0, attackTension: 1 });

  const params = mergeParams(DEFAULTS, { envelope });
  expect(readSamplerValues(samplerValues(defaultSampleFx(), params)).params.envelope).toEqual(envelope);
  const now = samplerValues(defaultSampleFx(), DEFAULTS);
  const before = Object.fromEntries(Object.entries(now).filter(([id]) => !/Tension|[tT]empo/.test(id)));
  expect(completeSamplerValues(before)).toEqual(now);
});
