import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { sameValues } from '../../src/core/presets.ts';
import { FILTERS, LFO_SHAPES, readSynth, readSynthParams, SYNTH_PARAMS, SYNTH_SHAPES, synthToDsp } from '../../src/core/synth.ts';
import { synthPresets } from '../../src/core/synth-presets.ts';

test('los parámetros van en el orden del motor', () => {
  const rust = readFileSync('crates/dsp/src/synth.rs', 'utf8');
  const at = (name: string) => Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(rust)![1]);
  const places = {
    SHAPE: 'shape1', LEVEL: 'level1', COARSE: 'coarse1', FINE: 'fine1', PAN: 'pan1', WIDTH: 'width1', PER_OSCILLATOR: 'shape2',
    VOICES: 'voices', DETUNE: 'detune', SPREAD: 'spread', RANDOM: 'random', MONO: 'mono', GLIDE: 'glide',
    FILTER: 'filter', CUTOFF: 'cutoff', RESONANCE: 'resonance', FILTER_AMOUNT: 'amount', TRACKING: 'tracking',
    FILTER_ENVELOPE: 'filterAttack', ENVELOPE: 'ampAttack', LFO_SHAPE: 'lfoShape', LFO_RATE: 'lfoRate', LFO_FADE: 'lfoFade',
    LFO_PITCH: 'lfoPitch', LFO_CUTOFF: 'lfoCutoff', LFO_LEVEL: 'lfoLevel',
  };
  for (const [name, id] of Object.entries(places)) expect(SYNTH_PARAMS[at(name)].id, name).toBe(id);
  expect(synthToDsp(readSynthParams())).toHaveLength(at('PARAMS'));
});

test('los presets de fábrica caben en los mandos y no hay dos iguales', () => {
  const all = synthPresets.flatMap((g) => g.presets);
  expect(all.length).toBeGreaterThan(15);
  for (const { name, params } of all) {
    for (const [id, value] of Object.entries(params)) {
      const spec = SYNTH_PARAMS.find((p) => p.id === id);
      expect(spec, `${name} ${id}`).toBeDefined();
      expect(readSynthParams(params)[id], `${name} ${id}`).toBe(value);
    }
  }
  const values = [readSynthParams(), ...all.map((p) => readSynthParams(p.params))];
  values.forEach((a, i) => values.slice(i + 1).forEach((b) => expect(sameValues(a, b)).toBe(false)));
  expect([SYNTH_SHAPES[4], FILTERS[3], LFO_SHAPES[2]]).toEqual(['noise', 'band', 'saw']);
});

test('lo que venga mal en un sintetizador se corrige', () => {
  const params = readSynth({ cutoff: 1e9, shape1: 2.6, voices: 'ocho', level1: null, nada: 3 })!;
  expect(params).toEqual({ ...readSynthParams(), cutoff: 20000, shape1: 3 });
  expect([readSynth(undefined), readSynth(null), readSynth(3)]).toEqual([undefined, undefined, undefined]);
});

test('un proyecto guarda sus sintetizadores, y los de antes no tienen ninguno', () => {
  const p = defaultProject();
  p.channels[0].synth = readSynthParams({ cutoff: 500 });
  const back = readProject(JSON.parse(JSON.stringify(p)));
  expect(back).toEqual(p);
  const old = JSON.parse(JSON.stringify({ ...defaultProject(), version: 6 }));
  expect(readProject(old).channels.every((c) => c.synth === undefined)).toBe(true);
});
