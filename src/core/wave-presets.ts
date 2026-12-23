import { BEATS, TABLES, WARPS, WAVE_FILTERS } from './synth-spec.ts';
import { lfoShape, matrix, type LfoPoint } from './wave.ts';

const table = (id: (typeof TABLES)[number]) => TABLES.indexOf(id);
const warp = (id: (typeof WARPS)[number]) => WARPS.indexOf(id);
const filter = (id: (typeof WAVE_FILTERS)[number]) => WAVE_FILTERS.indexOf(id);
const beat = (id: (typeof BEATS)[number]) => BEATS.indexOf(id);
const MONO = 1;
const [SUB_TRIANGLE, SUB_SQUARE] = [1, 3];
const [SECOND, BOTH, DIRECT] = [1, 2, 3];
const [ONCE, FREE] = [1, 2];
/** Posiciones de la tabla básica. */
const [SAW, SQUARE] = [0.67, 1];

/** Formas de LFO. Las alturas van de 0 a 1. */
const DOWN: LfoPoint[] = [[0, 1, 0.3], [1, 0]];
const GATE: LfoPoint[] = [[0, 1], [0.5, 1], [0.5, 0], [1, 0]];
const TALK: LfoPoint[] = [[0, 0.1, -0.2], [0.25, 0.9, 0.2], [0.5, 0.3], [0.75, 0.6], [1, 0.1]];
const PUMP: LfoPoint[] = [[0, 0, -0.35], [0.6, 1], [1, 1]];
const WORDS: LfoPoint[] = [[0, 0], [0.25, 0], [0.25, 0.7], [0.5, 0.7], [0.5, 0.3], [0.75, 0.3], [0.75, 1], [1, 1]];

/** Los presets de fábrica del de tablas de ondas, por categorías. Lo que no dicen queda como de fábrica. */
export const WAVE_PRESETS = {
  basses: {
    reese: {
      output: 0.61, position1: SAW, level1: 0.6, voices1: 3, detune1: 28, spread1: 0.3, level2: 0.6, position2: SAW, fine2: -13, voices2: 2, detune2: 34,
      subLevel: 0.5, cutoff1: 420, resonance1: 0.2, drive1: 0.35, mono: MONO, glide: 0.05, ampSustain: 1, lfoRate1: 0.25, lfoMode1: FREE,
      ...matrix(['lfo1', 'cutoff1', 0.18, true], ['macro1', 'cutoff1', 0.4]),
    },
    growl: {
      output: 1.13, table1: table('growl'), position1: 0.2, level1: 0.8, warp1: warp('lean'), warpAmount1: 0.15, subLevel: 0.5, filter1: filter('band'),
      cutoff1: 500, resonance1: 0.4, drive1: 0.6, mix1: 0.8, mono: MONO, ampSustain: 1, lfoBeat1: beat('b1_8'), ...lfoShape(1, TALK),
      ...matrix(['lfo1', 'position1', 0.7], ['lfo1', 'cutoff1', 0.35], ['macro1', 'warpAmount1', 0.6]),
    },
    wobble: {
      output: 0.72, position1: SAW, level1: 0.6, voices1: 3, detune1: 18, level2: 0.5, position2: SQUARE, coarse2: -12, subLevel: 0.4, cutoff1: 160,
      resonance1: 0.45, drive1: 0.3, mono: MONO, ampSustain: 1, lfoBeat1: beat('b1_4t'),
      ...matrix(['lfo1', 'cutoff1', 0.5], ['macro1', 'resonance1', 0.4]),
    },
    fmBass: {
      output: 0.9, table1: table('fm'), position1: 0.1, level1: 0.9, subLevel: 0.4, filter1: filter('off'), mono: MONO, ampDecay: 0.6, ampSustain: 0.4,
      env2Decay: 0.22, random1: 0, ...matrix(['env2', 'position1', 0.6], ['velocity', 'position1', 0.15]),
    },
    talker: {
      output: 0.73, table1: table('vowels'), position1: 0.1, level1: 0.9, voices1: 2, detune1: 10, subLevel: 0.45, cutoff1: 3500, drive1: 0.3, mono: MONO,
      glide: 0.06, ampSustain: 1, lfoBeat1: beat('b1_4'), ...lfoShape(1, TALK),
      ...matrix(['lfo1', 'position1', 0.8], ['macro1', 'cutoff1', 0.3]),
    },
    donk: {
      output: 1.72, table1: table('fm'), position1: 0.35, level1: 0.9, random1: 0, filter1: filter('low12'), cutoff1: 2500, mono: MONO, ampAttack: 0.001,
      ampDecay: 0.28, ampSustain: 0, ampRelease: 0.05, env2Attack: 0.001, env2Decay: 0.06, env3Attack: 0.001, env3Decay: 0.16,
      ...matrix(['env2', 'pitch', 1], ['env3', 'position1', 0.5]),
    },
    neuro: {
      output: 0.78, table1: table('fold'), position1: 0.3, level1: 0.7, voices1: 2, detune1: 12, warp1: warp('bend'), warpAmount1: 0.4, subLevel: 0.5,
      filter1: filter('notch'), cutoff1: 700, resonance1: 0.5, drive1: 0.7, filter2: filter('low12'), cutoff2: 5000, series: 1, mono: MONO, ampSustain: 1,
      lfoBeat1: beat('b1_8t'), lfoRate2: 0.4, lfoMode2: FREE,
      ...matrix(['lfo1', 'warpAmount1', 0.5], ['lfo2', 'cutoff1', 0.35, true], ['macro1', 'position1', 0.5]),
    },
    organBass: {
      output: 0.97, table1: table('organ'), position1: 0.2, level1: 0.9, random1: 0, subLevel: 0.3, filter1: filter('low12'), cutoff1: 1800, mono: MONO,
      ampAttack: 0.002, ampDecay: 0.4, ampSustain: 0.5, ampRelease: 0.06, env2Attack: 0.001, env2Decay: 0.08,
      ...matrix(['env2', 'cutoff1', 0.3], ['macro1', 'position1', 0.5]),
    },
  },
  leads: {
    hyper: {
      output: 0.84, position1: SAW, level1: 0.6, voices1: 9, detune1: 26, spread1: 0.9, level2: 0.45, position2: SAW, coarse2: 12, voices2: 7, detune2: 20,
      spread2: 1, noiseLevel: 0.03, cutoff1: 14000, ampRelease: 0.35, ...matrix(['macro1', 'cutoff1', -0.5], ['macro2', 'detune1', 0.4]),
    },
    hoover: {
      output: 0.87, table1: table('hoover'), position1: 0.3, level1: 0.6, voices1: 5, detune1: 35, spread1: 0.7, table2: table('hoover'), position2: 0.6,
      level2: 0.5, coarse2: -12, voices2: 3, detune2: 25, cutoff1: 9000, mono: MONO, glide: 0.12, ampSustain: 1, ampRelease: 0.2,
      env2Attack: 0.001, env2Decay: 0.18, lfoRate1: 4.5,
      ...matrix(['env2', 'pitch', -0.6], ['lfo1', 'position1', 0.4, true], ['lfo1', 'position2', -0.3, true]),
    },
    screech: {
      output: 2, table1: table('fold'), position1: 0.5, level1: 0.8, warp1: warp('ring'), warpAmount1: 0.35, coarse2: 7, position2: SAW,
      filter1: filter('band'), cutoff1: 1800, resonance1: 0.55, drive1: 0.8, mono: MONO, glide: 0.08, ampSustain: 1, env2Decay: 0.5,
      lfoRate1: 6.5, lfoFade1: 0.2,
      ...matrix(['env2', 'cutoff1', 0.25], ['lfo1', 'pitch', 0.03, true], ['macro1', 'position1', 0.5], ['macro2', 'warpAmount1', 0.6]),
    },
    syncLead: {
      output: 1.43, table1: table('sync'), position1: 0.15, level1: 0.8, voices1: 2, detune1: 8, cutoff1: 12000, mono: MONO, glide: 0.05, ampSustain: 0.9,
      env2Decay: 0.7, env2Sustain: 0.2, ...matrix(['env2', 'position1', 0.75], ['macro1', 'position1', 0.5]),
    },
    anthem: {
      output: 0.62, position1: SAW, level1: 0.6, voices1: 7, detune1: 32, spread1: 0.8, level2: 0.5, position2: SQUARE, coarse2: 12, voices2: 3, detune2: 12,
      cutoff1: 8000, drive1: 0.45, ampSustain: 0.9, ampRelease: 0.25, env2Attack: 0.001, env2Decay: 0.09, lfoRate1: 5.5, lfoFade1: 0.4,
      ...matrix(['env2', 'pitch', 0.4], ['lfo1', 'pitch', 0.015, true], ['macro1', 'cutoff1', -0.5]),
    },
    digital: {
      output: 0.76, table1: table('bits'), position1: 0.6, level1: 0.7, level2: 0.4, table2: table('pwm'), coarse2: 12, position2: 0.5,
      filter1: filter('off'), ampDecay: 0.25, ampSustain: 0.6, ampRelease: 0.05, lfoRate1: 6, lfoFade1: 0.3,
      ...matrix(['lfo1', 'pitch', 0.02, true], ['lfo1', 'position2', 0.4]),
    },
    whistle: {
      output: 0.81, position1: 0.05, level1: 0.9, random1: 0, noiseLevel: 0.04, noiseTone: 0.8, filter1: filter('off'), mono: MONO, glide: 0.09,
      ampAttack: 0.04, ampSustain: 0.95, ampRelease: 0.2, lfoRate1: 5.4, lfoFade1: 0.35,
      ...matrix(['lfo1', 'pitch', 0.025, true], ['macro1', 'noiseLevel', 0.3]),
    },
    future: {
      output: 0.8, position1: SAW, level1: 0.6, voices1: 8, detune1: 30, spread1: 1, table2: table('vowels'), position2: 0.4, level2: 0.4, coarse2: 12,
      voices2: 4, detune2: 16, cutoff1: 2500, resonance1: 0.15, ampAttack: 0.01, ampSustain: 0.9, ampRelease: 0.25, lfoBeat1: beat('b1_8'), ...lfoShape(1, PUMP),
      ...matrix(['lfo1', 'cutoff1', 0.3], ['lfo1', 'position2', 0.4], ['macro1', 'cutoff1', 0.3]),
    },
  },
  pads: {
    glass: {
      output: 0.92, table1: table('crystal'), position1: 0.2, level1: 0.6, voices1: 4, detune1: 12, spread1: 1, table2: table('harmonics'), position2: 0.3,
      level2: 0.4, voices2: 3, detune2: 9, spread2: 0.8, cutoff1: 6000, ampAttack: 0.8, ampDecay: 2, ampRelease: 1.8, lfoRate1: 0.12,
      lfoMode1: FREE, ...matrix(['lfo1', 'position1', 0.5], ['lfo1', 'position2', -0.25]),
    },
    choir: {
      output: 0.79, table1: table('vowels'), position1: 0.05, level1: 0.8, voices1: 6, detune1: 16, spread1: 0.9, noiseLevel: 0.03, noiseTone: 0.3,
      cutoff1: 5000, ampAttack: 0.5, ampSustain: 0.9, ampRelease: 1.2, lfoRate1: 0.1, lfoMode1: FREE, lfoRate2: 5, lfoFade2: 1,
      ...matrix(['lfo1', 'position1', 0.35], ['lfo2', 'pitch', 0.01, true], ['macro1', 'position1', 1]),
    },
    drift: {
      output: 0.93, position1: 0.55, level1: 0.55, voices1: 7, detune1: 22, spread1: 1, level2: 0.4, table2: table('pwm'), position2: 0.2, voices2: 4,
      detune2: 14, cutoff1: 1200, resonance1: 0.15, ampAttack: 1.2, ampSustain: 0.9, ampRelease: 2.5, lfoRate1: 0.08, lfoMode1: FREE,
      lfoRate2: 0.17, lfoMode2: FREE,
      ...matrix(['lfo1', 'cutoff1', 0.25, true], ['lfo2', 'position2', 0.5], ['chance', 'cutoff1', 0.06, true]),
    },
    abyss: {
      output: 1.27, table1: table('grain'), position1: 0.2, level1: 0.6, coarse1: -12, voices1: 4, detune1: 30, spread1: 1, subLevel: 0.4, cutoff1: 500,
      resonance1: 0.3, filter2: filter('notch'), cutoff2: 900, series: 1, ampAttack: 2, ampSustain: 1, ampRelease: 3, lfoRate1: 0.06,
      lfoMode1: FREE, ...matrix(['lfo1', 'cutoff2', 0.4, true], ['lfo1', 'position1', 0.4]),
    },
    aurora: {
      output: 1.02, table1: table('harmonics'), position1: 0.3, level1: 0.6, voices1: 5, detune1: 14, spread1: 1, table2: table('crystal'), position2: 0.6,
      level2: 0.3, coarse2: 12, voices2: 4, detune2: 18, spread2: 1, cutoff1: 3200, ampAttack: 1.5, ampSustain: 0.9, ampRelease: 3, lfoRate1: 0.07,
      lfoMode1: FREE, lfoRate2: 0.11, lfoMode2: FREE,
      ...matrix(['lfo1', 'position1', 0.6], ['lfo2', 'position2', 0.4, true], ['lfo2', 'cutoff1', 0.12, true]),
    },
    pwmStrings: {
      output: 0.8, table1: table('pwm'), position1: 0.3, level1: 0.6, voices1: 6, detune1: 18, spread1: 0.9, position2: SAW, level2: 0.4, coarse2: 12,
      voices2: 3, detune2: 10, cutoff1: 4200, ampAttack: 0.35, ampSustain: 0.9, ampRelease: 0.9, lfoRate1: 0.6, lfoMode1: FREE,
      ...matrix(['lfo1', 'position1', 0.4, true], ['macro1', 'cutoff1', -0.4]),
    },
  },
  keys: {
    drawbars: {
      output: 0.54, table1: table('organ'), position1: 0.55, level1: 0.8, random1: 0, filter1: filter('off'), ampAttack: 0.003, ampSustain: 1,
      ampRelease: 0.04, lfoRate1: 6.4, ...matrix(['macro1', 'position1', 0.5], ['lfo1', 'pitch', 0.01, true]),
    },
    tines: {
      output: 0.58, position1: 0, level1: 0.9, warp1: warp('fm'), warpAmount1: 0.25, random1: 0, position2: 0, coarse2: 36, random2: 0,
      filter1: filter('off'), ampAttack: 0.002, ampDecay: 2.2, ampSustain: 0, ampRelease: 0.4, env2Decay: 0.5,
      ...matrix(['env2', 'warpAmount1', 0.2], ['velocity', 'warpAmount1', 0.12]),
    },
    bells: {
      output: 0.74, position1: 0, level1: 0.8, warp1: warp('fm'), warpAmount1: 0.5, position2: 0, coarse2: 19, fine2: 40, filter1: filter('off'),
      ampAttack: 0.001, ampDecay: 3.5, ampSustain: 0, ampRelease: 2.5, env2Decay: 3,
      ...matrix(['env2', 'warpAmount1', 0.25], ['chance', 'pan1', 0.3, true]),
    },
    toyPiano: {
      output: 1.27, table1: table('metal'), position1: 0.2, level1: 0.6, random1: 0, position2: 0, level2: 0.6, random2: 0, filter1: filter('low12'),
      cutoff1: 5000, ampAttack: 0.001, ampDecay: 0.9, ampSustain: 0, ampRelease: 0.3, env2Attack: 0.001, env2Decay: 0.12,
      ...matrix(['env2', 'cutoff1', 0.3], ['velocity', 'position1', 0.2]),
    },
  },
  plucks: {
    snap: {
      output: 1.03, position1: SAW, level1: 0.8, voices1: 4, detune1: 14, cutoff1: 300, resonance1: 0.2, tracking1: 0.5, ampDecay: 0.6, ampSustain: 0,
      ampRelease: 0.25, env2Attack: 0.001, env2Decay: 0.25,
      ...matrix(['env2', 'cutoff1', 0.6], ['velocity', 'cutoff1', 0.12], ['macro1', 'cutoff1', 0.3]),
    },
    euphoria: {
      output: 0.91, position1: SAW, level1: 0.6, voices1: 7, detune1: 24, spread1: 0.9, level2: 0.5, position2: SAW, coarse2: 12, voices2: 5, detune2: 18,
      spread2: 1, cutoff1: 900, ampDecay: 0.6, ampSustain: 0, ampRelease: 0.4, env2Attack: 0.001, env2Decay: 0.35,
      ...matrix(['env2', 'cutoff1', 0.5], ['macro1', 'cutoff1', 0.3]),
    },
    steel: {
      output: 0.83, table1: table('metal'), position1: 0.6, level1: 0.8, random1: 0, filter1: filter('low12'), cutoff1: 9000, ampAttack: 0.001,
      ampDecay: 0.8, ampSustain: 0, ampRelease: 0.5, env2Attack: 0.001, env2Decay: 0.3,
      ...matrix(['env2', 'position1', 0.4], ['env2', 'cutoff1', 0.2]),
    },
    crystalHarp: {
      output: 1.08, table1: table('crystal'), position1: 0.35, level1: 0.8, voices1: 2, detune1: 6, spread1: 0.8, random1: 0, cutoff1: 7000, ampAttack: 0.001,
      ampDecay: 1.6, ampSustain: 0, ampRelease: 1, env2Attack: 0.001, env2Decay: 0.5,
      ...matrix(['env2', 'position1', 0.4], ['chance', 'pan1', 0.4, true]),
    },
    tropical: {
      output: 1.26, position1: 0.85, level1: 0.7, voices1: 2, detune1: 8, position2: 0.1, level2: 0.5, coarse2: 12, cutoff1: 1400, resonance1: 0.1,
      ampAttack: 0.001, ampDecay: 0.35, ampSustain: 0, ampRelease: 0.2, env2Attack: 0.001, env2Decay: 0.09, env3Attack: 0.001, env3Decay: 0.03,
      ...matrix(['env2', 'cutoff1', 0.35], ['env3', 'pitch', 0.12], ['macro1', 'cutoff1', 0.3]),
    },
  },
  /** El golpe de la púa es ruido que dura lo que el envolvente 3; la cuerda se apaga cerrando el filtro con el 2. */
  guitars: {
    nylon: {
      output: 0.56, position1: 0.45, level1: 0.8, voices1: 2, detune1: 4, spread1: 0.3, random1: 0, position2: 0.2, level2: 0.15, coarse2: 12,
      random2: 0, noiseTone: 0.65, filter1: filter('low12'), cutoff1: 900, resonance1: 0.05, tracking1: 0.6, ampAttack: 0.001, ampDecay: 1.8,
      ampSustain: 0, ampRelease: 0.35, env2Attack: 0.001, env2Decay: 0.35, env3Attack: 0.001, env3Decay: 0.025,
      ...matrix(['env3', 'noiseLevel', 0.25], ['env2', 'cutoff1', 0.35], ['velocity', 'cutoff1', 0.1], ['macro1', 'cutoff1', 0.3]),
    },
    acoustic: {
      output: 0.77, position1: SAW, level1: 0.7, voices1: 2, detune1: 6, spread1: 0.5, random1: 0, table2: table('harmonics'), position2: 0.5,
      level2: 0.25, coarse2: 12, random2: 0, noiseTone: 0.8, filter1: filter('low12'), cutoff1: 1600, resonance1: 0.08, tracking1: 0.6,
      ampAttack: 0.001, ampDecay: 2.2, ampSustain: 0, ampRelease: 0.4, env2Attack: 0.001, env2Decay: 0.25, env3Attack: 0.001, env3Decay: 0.02,
      ...matrix(['env3', 'noiseLevel', 0.35], ['env2', 'cutoff1', 0.45], ['velocity', 'cutoff1', 0.12], ['macro1', 'cutoff1', 0.3]),
    },
    clean: {
      output: 0.55, position1: 0.8, level1: 0.7, voices1: 2, detune1: 7, spread1: 0.6, random1: 0, position2: SQUARE, level2: 0.3, fine2: -6,
      random2: 0, filter1: filter('low24'), cutoff1: 2200, resonance1: 0.15, tracking1: 0.5, ampAttack: 0.002, ampDecay: 3, ampSustain: 0.35,
      ampRelease: 0.3, env2Attack: 0.001, env2Decay: 0.18, lfoRate1: 5, lfoFade1: 0.6,
      ...matrix(['env2', 'cutoff1', 0.3], ['lfo1', 'pitch', 0.008, true], ['macro1', 'cutoff1', 0.3]),
    },
    crunch: {
      output: 0.72, position1: SAW, level1: 0.7, voices1: 2, detune1: 9, spread1: 0.7, random1: 0, position2: SAW, level2: 0.4, fine2: 8,
      filter1: filter('low12'), cutoff1: 3200, resonance1: 0.1, drive1: 0.85, filter2: filter('high'), cutoff2: 90, series: 1, ampAttack: 0.003,
      ampDecay: 2, ampSustain: 0.6, ampRelease: 0.2, env2Attack: 0.001, env2Decay: 0.12, lfoRate1: 5, lfoFade1: 0.6,
      ...matrix(['env2', 'cutoff1', 0.2], ['lfo1', 'pitch', 0.01, true], ['macro1', 'drive1', 0.15]),
    },
    solo: {
      output: 0.7, position1: SAW, level1: 0.8, voices1: 2, detune1: 6, spread1: 0.4, random1: 0, position2: SQUARE, level2: 0.3, coarse2: 12,
      filter1: filter('low12'), cutoff1: 2800, resonance1: 0.25, drive1: 1, filter2: filter('high'), cutoff2: 120, series: 1, mono: MONO,
      glide: 0.04, ampAttack: 0.003, ampDecay: 1.5, ampSustain: 0.85, ampRelease: 0.25, env2Attack: 0.001, env2Decay: 0.15, lfoRate1: 5.5,
      lfoFade1: 0.5, ...matrix(['env2', 'cutoff1', 0.15], ['lfo1', 'pitch', 0.02, true], ['macro1', 'cutoff1', 0.3]),
    },
  },
  effects: {
    launch: {
      output: 2, position1: SAW, level1: 0.4, voices1: 9, detune1: 50, spread1: 1, noiseLevel: 0.5, noiseRoute: SECOND, filter2: filter('band'),
      cutoff2: 300, resonance2: 0.4, cutoff1: 600, ampAttack: 3, ampSustain: 1, ampRelease: 0.5, env3Attack: 6, env3Sustain: 1,
      ...matrix(['env3', 'pitch', 1], ['env3', 'cutoff2', 0.6], ['env3', 'cutoff1', 0.5]),
    },
    gate: {
      output: 0.85, position1: SAW, level1: 0, voices1: 7, detune1: 24, spread1: 1, position2: SAW, coarse2: 7, voices2: 5, cutoff1: 7000, ampSustain: 1,
      ampRelease: 0.1, lfoBeat1: beat('b1_16'), ...lfoShape(1, GATE),
      ...matrix(['lfo1', 'level1', 0.6], ['lfo1', 'level2', 0.4], ['macro1', 'cutoff1', -0.5]),
    },
    pump: {
      output: 0.77, table1: table('harmonics'), position1: 0.4, level1: 0.6, voices1: 6, detune1: 18, spread1: 1, subLevel: 0.3, cutoff1: 400,
      ampAttack: 0.05, ampSustain: 1, ampRelease: 0.3, lfoBeat1: beat('b1_4'), ...lfoShape(1, PUMP),
      ...matrix(['lfo1', 'cutoff1', 0.5], ['lfo1', 'position1', 0.3]),
    },
    ray: {
      output: 2, table1: table('sync'), position1: 0.5, level1: 0.8, random1: 0, filter1: filter('off'), mono: MONO, ampDecay: 0.5, ampSustain: 0,
      ampRelease: 0.05, lfoMode1: ONCE, ...lfoShape(1, DOWN), pitch: -12, ...matrix(['lfo1', 'pitch', 1], ['lfo1', 'coarse1', 0.5]),
    },
    robot: {
      output: 0.91, table1: table('vowels'), position1: 0.5, level1: 0.8, warp1: warp('stairs'), warpAmount1: 0.55, subLevel: 0.2, subShape: SUB_SQUARE,
      subRoute: BOTH, filter1: filter('high'), cutoff1: 300, filter2: filter('low12'), cutoff2: 6000, series: 1, mono: MONO, ampSustain: 1,
      lfoBeat1: beat('b1_2'), ...lfoShape(1, WORDS), ...matrix(['lfo1', 'position1', 0.5, true]),
    },
    storm: {
      output: 2, level1: 0, noiseLevel: 0.9, noiseTone: 0.4, subLevel: 0.15, subShape: SUB_TRIANGLE, subRoute: DIRECT, filter1: filter('band'),
      cutoff1: 500, resonance1: 0.35, ampAttack: 1.5, ampSustain: 1, ampRelease: 2.5, lfoRate1: 0.13, lfoRate2: 0.31, lfoMode1: FREE,
      lfoMode2: FREE, ...matrix(['lfo1', 'cutoff1', 0.35], ['lfo2', 'noisePan', 0.5, true], ['lfo2', 'noiseLevel', -0.3]),
    },
    alarm: {
      output: 0.88, table1: table('pwm'), position1: 0.3, level1: 0.7, level2: 0.4, position2: SAW, mono: MONO, cutoff1: 5000, drive1: 0.3, ampSustain: 1,
      lfoBeat1: beat('b1_2'), ...matrix(['lfo1', 'pitch', 0.5, true], ['lfo1', 'position1', 0.3]),
    },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
