import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { sameValues } from '../../src/core/presets.ts';
import { createSynth, readSynth, readSynthParams, SYNTHS, synthSeconds, synthToDsp, type SynthId } from '../../src/core/synth.ts';
import { synthPresets } from '../../src/core/synth-presets.ts';

const PLACES: Record<SynthId, { file: string; places: Record<string, string> }> = {
  trio: {
    file: 'synth', places: {
      SHAPE: 'shape1', LEVEL: 'level1', COARSE: 'coarse1', FINE: 'fine1', PAN: 'pan1', WIDTH: 'width1', PER_OSCILLATOR: 'shape2',
      VOICES: 'voices', DETUNE: 'detune', SPREAD: 'spread', RANDOM: 'random', MONO: 'mono', GLIDE: 'glide',
      FILTER: 'filter', CUTOFF: 'cutoff', RESONANCE: 'resonance', FILTER_AMOUNT: 'amount', TRACKING: 'tracking',
      FILTER_ENVELOPE: 'filterAttack', ENVELOPE: 'ampAttack', LFO_SHAPE: 'lfoShape', LFO_RATE: 'lfoRate', LFO_FADE: 'lfoFade',
      LFO_PITCH: 'lfoPitch', LFO_CUTOFF: 'lfoCutoff', LFO_LEVEL: 'lfoLevel',
    },
  },
  kick: {
    file: 'kick', places: {
      FREQ: 'freq', SWEEP: 'sweep', DROP: 'drop', CURVE: 'curve', SHAPE: 'shape', HOLD: 'hold', DECAY: 'decay', TAIL: 'tail',
      LENGTH: 'length', RELEASE: 'release', MODE: 'mode', CLICK: 'click', CLICK_FREQ: 'clickFreq', CLICK_TIME: 'clickTime',
      NOISE: 'noise', NOISE_FREQ: 'noiseFreq', NOISE_TIME: 'noiseTime', STAGE: 'boost1', SUB: 'sub', LOW_CUT: 'lowCut',
      TONE: 'tone', OUTPUT: 'output', TONE_TAIL: 'toneTail', TONE_TIME: 'toneTime', SLIDE: 'slide', BIAS: 'bias',
      BODY: 'body', BODY_FREQ: 'bodyFreq', CLIP: 'clip',
      SWEEP_HOLD: 'sweepHold', VOICE: 'voice', VOICE_FREQ: 'voiceFreq', VOICE_DELAY: 'voiceDelay', VOICE_RISE: 'voiceRise',
    },
  },
};

for (const id of Object.keys(SYNTHS) as SynthId[]) {
  test(`${id}: los parámetros van en el orden del motor`, () => {
    const rust = readFileSync(`crates/dsp/src/${PLACES[id].file}.rs`, 'utf8');
    const at = (name: string) => Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(rust)![1]);
    for (const [name, param] of Object.entries(PLACES[id].places)) expect(SYNTHS[id].params[at(name)].id, name).toBe(param);
    expect(synthToDsp(createSynth(id)).params).toHaveLength(at('PARAMS'));
    if (id === 'kick') expect(SYNTHS.kick.params[at('STAGE') + at('PER_STAGE')].id).toBe('boost2');
  });

  test(`${id}: los presets de fábrica caben en los mandos y no hay dos iguales`, () => {
    const all = synthPresets(id).flatMap((g) => g.presets);
    expect(all.length).toBeGreaterThan(15);
    for (const { name, params } of all) {
      for (const [param, value] of Object.entries(params)) {
        expect(SYNTHS[id].params.some((p) => p.id === param), `${name} ${param}`).toBe(true);
        expect(readSynthParams(id, params)[param], `${name} ${param}`).toBe(value);
      }
    }
    const values = [readSynthParams(id), ...all.map((p) => readSynthParams(id, p.params))];
    values.forEach((a, i) => values.slice(i + 1).forEach((b) => expect(sameValues(a, b)).toBe(false)));
  });
}

test('lo que venga mal en un sintetizador se corrige', () => {
  const synth = readSynth({ id: 'trio', params: { cutoff: 1e9, shape1: 2.6, voices: 'ocho', level1: null, nada: 3 } })!;
  expect(synth).toEqual({ id: 'trio', params: { ...readSynthParams('trio'), cutoff: 20000, shape1: 3 } });
  expect(readSynth({ id: 'kick' })).toEqual(createSynth('kick'));
  expect([undefined, null, 3, {}, { id: 'toString' }, { id: 'otro', params: {} }].map(readSynth)).toEqual(Array(6).fill(undefined));
});

test('un proyecto guarda sus sintetizadores, y los de antes se entienden', () => {
  const p = defaultProject();
  p.channels[0].synth = createSynth('trio', { cutoff: 500 });
  p.channels[1].synth = createSynth('kick', { freq: 60 });
  expect(readProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
  const old = JSON.parse(JSON.stringify({ ...defaultProject(), version: 6 }));
  expect(readProject(old).channels.every((c) => c.synth === undefined)).toBe(true);
  // La versión 7 solo tenía uno, y guardaba sus ajustes sin decir cuál era.
  const seven = JSON.parse(JSON.stringify({ ...defaultProject(), version: 7 }));
  seven.channels[2].synth = { cutoff: 500 };
  expect(readProject(seven).channels.map((c) => c.synth)).toEqual([undefined, undefined, createSynth('trio', { cutoff: 500 }), undefined]);
});

test('cuánto suena una nota de cada uno', () => {
  expect(synthSeconds(createSynth('trio', { ampRelease: 1 }), 0.5)).toBe(1.5);
  expect(synthSeconds(createSynth('kick', { length: 1, release: 0.5 }), 0.2)).toBe(1.5);
  expect(synthSeconds(createSynth('kick', { length: 1, release: 0.5, mode: 1 }), 0.25)).toBe(0.75);
});
