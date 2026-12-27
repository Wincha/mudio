import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { sameValues } from '../../src/core/presets.ts';
import { createSynth, readSynth, readSynthParams, SYNTHS, synthSeconds, synthToDsp, type SynthId } from '../../src/core/synth.ts';
import { ALGORITHM_ROUTES, fmRelease } from '../../src/core/fm.ts';
import { ALGORITHMS, BEATS, TABLES } from '../../src/core/synth-spec.ts';
import { lfoHeight, lfoShape, POINTS, readLfo, readMods, setMod, matrix, ROWS, TARGETS, MOD_SOURCES } from '../../src/core/wave.ts';
import { factoryTable, FRAME } from '../../src/core/wave-tables.ts';
import { synthPresets } from '../../src/core/synth-presets.ts';
import { WAVE_PRESETS } from '../../src/core/wave-presets.ts';

const PLACES: Record<Exclude<SynthId, 'plugin'>, { file: string; places: Record<string, string> }> = {
  trio: {
    file: 'synth', places: {
      SHAPE: 'shape1', LEVEL: 'level1', COARSE: 'coarse1', FINE: 'fine1', PAN: 'pan1', WIDTH: 'width1', PER_OSCILLATOR: 'shape2',
      VOICES: 'voices', DETUNE: 'detune', SPREAD: 'spread', RANDOM: 'random', MONO: 'mono', GLIDE: 'glide',
      FILTER: 'filter', CUTOFF: 'cutoff', RESONANCE: 'resonance', FILTER_AMOUNT: 'amount', TRACKING: 'tracking',
      FILTER_ENVELOPE: 'filterAttack', ENVELOPE: 'ampAttack', LFO_SHAPE: 'lfoShape', LFO_RATE: 'lfoRate', LFO_FADE: 'lfoFade',
      LFO_PITCH: 'lfoPitch', LFO_CUTOFF: 'lfoCutoff', LFO_LEVEL: 'lfoLevel', PITCH_AMOUNT: 'pitchAmount', PITCH_TIME: 'pitchTime',
      DRIVE: 'drive', DRIVE_SHAPE: 'driveShape', LOW_CUT: 'lowCut', OUTPUT: 'output',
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
  wave: {
    file: 'wave', places: {
      LEVEL: 'level1', POSITION: 'position1', COARSE: 'coarse1', FINE: 'fine1', PAN: 'pan1', WARP: 'warp1', WARP_AMOUNT: 'warpAmount1',
      VOICES: 'voices1', DETUNE: 'detune1', SPREAD: 'spread1', BLEND: 'blend1', PHASE: 'phase1', RANDOM: 'random1', ROUTE: 'route1',
      PER_OSCILLATOR: 'table2', SUB_LEVEL: 'subLevel', SUB_SHAPE: 'subShape', SUB_COARSE: 'subCoarse', SUB_ROUTE: 'subRoute',
      NOISE_LEVEL: 'noiseLevel', NOISE_TONE: 'noiseTone', NOISE_PAN: 'noisePan', NOISE_ROUTE: 'noiseRoute', FILTER: 'filter1',
      SERIES: 'series', ENVELOPE: 'ampAttack', LFO: 'lfoRate1', MACRO: 'macro1', MONO: 'mono', GLIDE: 'glide', OUTPUT: 'output',
      PITCH: 'pitch', MATRIX: 'modSource0', SHAPES: 'lfo1X0',
    },
  },
  guitar: {
    file: 'guitar', places: {
      DECAY: 'decay', DAMPING: 'damping', TRACKING: 'tracking', RELEASE: 'release', POSITION: 'position', TONE: 'tone', PICK: 'pick',
      BODY: 'body', BODY_FREQ: 'bodyFreq', PICKUP: 'pickup', DRIVE: 'drive', DRIVE_SHAPE: 'driveShape', CUTOFF: 'cutoff', SPREAD: 'spread',
      OUTPUT: 'output', LFO_RATE: 'lfoRate', LFO_FADE: 'lfoFade', LFO_PITCH: 'lfoPitch', MONO: 'mono', GLIDE: 'glide', KIND: 'kind',
      COMP_ON: 'compOn', COMP: 'comp', WAH_ON: 'wahOn', WAH: 'wah', WAH_RESONANCE: 'wahResonance', CHORUS_ON: 'chorusOn', CHORUS_RATE: 'chorusRate',
      CHORUS_MIX: 'chorusMix', PHASER_ON: 'phaserOn', PHASER_RATE: 'phaserRate', PHASER_MIX: 'phaserMix', TREMOLO_ON: 'tremoloOn',
      TREMOLO_RATE: 'tremoloRate', TREMOLO_DEPTH: 'tremoloDepth', DELAY_ON: 'delayOn', DELAY_TIME: 'delayTime', DELAY_FEEDBACK: 'delayFeedback',
      DELAY_MIX: 'delayMix', REVERB_ON: 'reverbOn', REVERB_SIZE: 'reverbSize', REVERB_MIX: 'reverbMix',
    },
  },
  grain: {
    file: 'grain', places: {
      POSITION: 'position', SPEED: 'speed', SIZE: 'size', DENSITY: 'density', SPRAY: 'spray', JITTER: 'jitter', SCATTER: 'scatter', SPREAD: 'spread', SOFT: 'soft',
      DIRECTION: 'direction', OCTAVES: 'octaves', CUTOFF: 'cutoff', ENVELOPE: 'ampAttack', MONO: 'mono', GLIDE: 'glide', OUTPUT: 'output',
    },
  },
  drum: {
    file: 'drum', places: {
      BODY: 'body', SHAPE: 'shape', FREQ: 'freq', RATIO: 'ratio', SECOND: 'second', SWEEP: 'sweep', DROP: 'drop', BODY_DECAY: 'bodyDecay', NOISE: 'noise', FILTER: 'noiseFilter',
      NOISE_FREQ: 'noiseFreq', RESONANCE: 'noiseResonance', NOISE_ATTACK: 'noiseAttack', NOISE_DECAY: 'noiseDecay', HITS: 'hits', GAP: 'gap', WIDTH: 'width', METAL: 'metal',
      METAL_FREQ: 'metalFreq', CLASH: 'clash', METAL_CUT: 'metalCut', METAL_DECAY: 'metalDecay', CLICK: 'click', DRIVE: 'drive', DRIVE_SHAPE: 'driveShape', LOW_CUT: 'lowCut',
      TONE: 'tone', MODE: 'mode', RELEASE: 'release', OUTPUT: 'output',
    },
  },
  fm: {
    file: 'fm', places: {
      RATIO: 'ratio1', FINE: 'fine1', LEVEL: 'level1', FORCE: 'velocity1', ENVELOPE: 'op1Attack', PER_OPERATOR: 'ratio2', ALGORITHM: 'algorithm', FEEDBACK: 'feedback',
      BRIGHT: 'bright', TRACKING: 'tracking', VOICES: 'voices', DETUNE: 'detune', SPREAD: 'spread', MONO: 'mono', GLIDE: 'glide', LFO_RATE: 'lfoRate',
      LFO_FADE: 'lfoFade', LFO_PITCH: 'lfoPitch', LFO_LEVEL: 'lfoLevel', LFO_TONE: 'lfoTone', OUTPUT: 'output',
    },
  },
  multi: {
    file: 'multi', places: {
      VELOCITY: 'velocity', ATTACK: 'attack', RELEASE: 'release', CUTOFF: 'cutoff', RESONANCE: 'resonance', LFO_RATE: 'lfoRate', LFO_FADE: 'lfoFade',
      LFO_PITCH: 'lfoPitch', MONO: 'mono', GLIDE: 'glide', WIDTH: 'width', OUTPUT: 'output',
    },
  },
  voice: {
    file: 'voice', places: {
      MONO: 'mono', SIZE: 'size', TONE: 'tone', BREATH: 'breath', VOICING: 'voicing', GROWL: 'growl', CONSONANTS: 'consonants', SLOW: 'slow',
      VIBRATO: 'vibrato', VIBRATO_RATE: 'vibratoRate', VIBRATO_DELAY: 'vibratoDelay', GLIDE: 'glide', SCOOP: 'scoop', HUMAN: 'human',
      ATTACK: 'attack', RELEASE: 'release', CHOIR: 'choir', DETUNE: 'detune', SPREAD: 'spread', OUTPUT: 'output',
      TENSION: 'tension', RING: 'ring', NASAL: 'nasal',
    },
  },
};

test('wave: la matriz llega a los mismos mandos que en el motor, con el mismo recorrido', () => {
  const rust = readFileSync('crates/dsp/src/wave.rs', 'utf8');
  const table = /const TARGETS[^=]*= \[([^]*?)\n\];/.exec(rust)![1];
  const rows = [...table.matchAll(/\((\d+), ([-\d.]+), ([-\d.]+), (true|false)\)/g)].map(([, at, min, max, exp]) => [SYNTHS.wave.params[+at].id, +min, +max, exp === 'true']);
  expect(rows).toEqual(TARGETS.slice(1).map((id) => {
    const p = SYNTHS.wave.params.find((x) => x.id === id)!;
    return [id, p.min, p.max, !!p.exp];
  }));
  for (const name of ['ROWS', 'POINTS']) expect(Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(rust)![1])).toBe({ ROWS, POINTS }[name]);
  const beats = /const BEATS: \[f64; (\d+)\]/.exec(rust)![1];
  expect(Number(beats)).toBe(BEATS.length);
});

test('fm: los algoritmos conectan lo mismo que en el motor', () => {
  const rust = readFileSync('crates/dsp/src/fm.rs', 'utf8');
  const table = /const ALGORITHMS[^=]*= \[([^]*?)\n\];/.exec(rust)![1];
  const rows = [...table.matchAll(/^    \[(.*)\],$/gm)].map(([, row]) => row.split(', ').map(Number));
  expect(rows).toEqual(ALGORITHM_ROUTES.map((ops) => ops.map((to) => to.reduce((bits, n) => bits | (1 << (n - 1)), 0))));
  expect(rows).toHaveLength(ALGORITHMS.length);
  // Cuánto tarda en callar: solo los que se oyen, y si suenan.
  const p = readSynthParams('fm', { algorithm: 0, op1Release: 0.5, op2Release: 9 });
  expect(fmRelease(p)).toBe(0.5);
  expect(fmRelease({ ...p, algorithm: 7 })).toBe(9);
  expect(fmRelease({ ...p, algorithm: 7, level2: 0 })).toBe(0.5);
});

test('wave: las tablas de fábrica son distintas, sin continua y con un nivel parecido', () => {
  const all = TABLES.slice(1).map((_, i) => factoryTable(i + 1));
  for (const [i, table] of all.entries()) {
    expect(table.length).toBe(16 * FRAME);
    for (let f = 0; f < 16; f++) {
      const wave = table.subarray(f * FRAME, (f + 1) * FRAME);
      const rms = Math.sqrt(wave.reduce((a, x) => a + x * x, 0) / FRAME);
      expect(rms, `${TABLES[i + 1]} ${f}`).toBeGreaterThan(0.25);
      expect(rms).toBeLessThan(0.61);
      expect(Math.abs(wave.reduce((a, x) => a + x, 0) / FRAME)).toBeLessThan(1e-3);
      expect(wave.every((x) => Math.abs(x) <= 1.301)).toBe(true);
    }
    // A lo largo de la tabla cambia.
    expect(table.subarray(0, FRAME).some((x, k) => Math.abs(x - table[15 * FRAME + k]) > 0.2)).toBe(true);
  }
  expect(factoryTable(3)).toBe(factoryTable(3));
});

test('wave: la forma de un LFO se escribe y se lee igual', () => {
  const shape = [[0, 1, 0.5], [0.25, 0, 0], [1, 1, 0]] as const;
  expect(readLfo(2, readSynthParams('wave', lfoShape(2, shape)))).toEqual(shape);
  expect(readLfo(1, readSynthParams('wave'))).toEqual([[0, 0, 0], [0.5, 1, 0], [1, 0, 0]]);
});

test('wave: poner, cambiar y quitar una modulación', () => {
  const at = (changes = {}) => readSynthParams('wave', changes);
  let p = at(matrix(['env2', 'cutoff1', 0.5]));
  p = { ...p, ...setMod(p, 'lfo1', 'pitch', 0.25) };
  expect(readMods(p)).toEqual([
    { row: 0, source: 'env2', target: 'cutoff1', amount: 0.5, both: false }, { row: 1, source: 'lfo1', target: 'pitch', amount: 0.25, both: true },
  ]);
  p = { ...p, ...setMod(p, 'env2', 'cutoff1', -0.2) };
  expect(readMods(p)[0].amount).toBe(-0.2);
  p = { ...p, ...setMod(p, 'env2', 'cutoff1', 0) };
  expect(readMods(p).map((m) => m.row)).toEqual([1]);
  // Ocupa la que ha quedado libre, y cuando no hay más lo dice.
  for (const target of TARGETS.slice(1, 16)) p = { ...p, ...setMod(p, 'macro1', target, 0.1) };
  expect(readMods(p)).toHaveLength(ROWS);
  expect(setMod(p, 'macro2', 'pitch', 0.1)).toBeUndefined();
  expect(lfoHeight([0, 0], [0.5, 1], 0.25)).toBe(0.5);
  expect(lfoHeight([0, 0, 1], [0.5, 1], 0.25)).toBeLessThan(0.01);
});

// Los mandos de un plugin son suyos: no hay orden que comparar.
for (const id of (Object.keys(SYNTHS) as SynthId[]).filter((id) => id !== 'plugin')) {
  test(`${id}: los parámetros van en el orden del motor`, () => {
    const rust = readFileSync(`crates/dsp/src/${PLACES[id].file}.rs`, 'utf8');
    const at = (name: string) => Number(new RegExp(`const ${name}: usize = (\\d+);`).exec(rust)![1]);
    for (const [name, param] of Object.entries(PLACES[id].places)) expect(SYNTHS[id].params[at(name)].id, name).toBe(param);
    expect(synthToDsp(createSynth(id)).params).toHaveLength(at('PARAMS'));
    if (id === 'kick') expect(SYNTHS.kick.params[at('STAGE') + at('PER_STAGE')].id).toBe('boost2');
  });

  test(`${id}: los presets de fábrica caben en los mandos y no hay dos iguales`, () => {
    const all = synthPresets(id).flatMap((g) => g.presets);
    // Los sonidos de este salen de los archivos del usuario.
    expect(all.length).toBeGreaterThan(id === 'multi' ? -1 : 15);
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
  // La percusión, lo que dure su parte más larga.
  expect(synthSeconds(createSynth('drum', { bodyDecay: 0.2, noiseDecay: 0.3, hits: 3, gap: 0.05, metalDecay: 5, release: 0.1 }), 0.1)).toBeCloseTo(0.5);
  expect(synthSeconds(createSynth('drum', { bodyDecay: 0.2, noise: 0, release: 0.1, mode: 1 }), 0.1)).toBeCloseTo(0.2);
  // La cuerda se apaga sola aunque se mantenga la tecla; las graves, más tarde.
  expect(synthSeconds(createSynth('guitar', { decay: 2, tracking: 0, release: 0.5 }), 5)).toBe(2.5);
  expect(synthSeconds(createSynth('guitar', { decay: 2, tracking: 0, release: 0.5 }), 1)).toBe(1.5);
  expect(synthSeconds(createSynth('guitar', { decay: 2, tracking: 1, release: 0.5 }), 50)).toBe(16.5);
  // Con reverb o delay, su cola también.
  const plain = synthSeconds(createSynth('guitar', { decay: 2, tracking: 0, release: 0.5 }), 1);
  expect(synthSeconds(createSynth('guitar', { decay: 2, tracking: 0, release: 0.5, reverbOn: 1, reverbSize: 1 }), 1)).toBeGreaterThan(plain + 3);
  expect(synthSeconds(createSynth('guitar', { decay: 2, tracking: 0, release: 0.5, delayOn: 1, delayFeedback: 0.5 }), 1)).toBeGreaterThan(plain + 1);
});

test('en lo que lleva acordes o melodía, ninguna envolvente barre el tono: se oiría un «piu» al empezar cada nota', () => {
  for (const [group, presets] of Object.entries(WAVE_PRESETS)) {
    // En los bajos y los efectos es el sonido; el hoover lo es por eso mismo.
    if (group === 'basses' || group === 'effects') continue;
    for (const [name, own] of Object.entries(presets as Record<string, Record<string, number>>)) {
      if (name === 'hoover') continue;
      for (let i = 0; `modSource${i}` in own; i++) {
        if (TARGETS[own[`modTarget${i}`]] !== 'pitch' || !MOD_SOURCES[own[`modSource${i}`]].startsWith('env')) continue;
        expect(Math.abs(own[`modAmount${i}`]), name).toBeLessThanOrEqual(0.12);
      }
    }
  }
});
