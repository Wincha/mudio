import { number, type Spec } from './effects.ts';
import type { LANGUAGES } from './languages.ts';

export const SYNTH_SHAPES = ['sine', 'triangle', 'saw', 'pulse', 'noise'] as const;
export const LFO_SHAPES = ['sine', 'triangle', 'saw', 'square'] as const;
export const FILTERS = ['off', 'low12', 'low24', 'band', 'high'] as const;
export const MODES = ['poly', 'mono'] as const;
export const TABLES = ['own', 'basic', 'pwm', 'sync', 'harmonics', 'vowels', 'fm', 'metal', 'growl', 'organ', 'fold', 'grain', 'crystal', 'hoover', 'bits'] as const;
export const WARPS = ['off', 'sync', 'bend', 'squeeze', 'lean', 'mirror', 'stairs', 'fm', 'ring'] as const;
export const FILTER_ROUTES = ['filter1', 'filter2', 'both', 'direct'] as const;
export const WAVE_FILTERS = ['off', 'low12', 'low24', 'band', 'high', 'high24', 'notch'] as const;
export const SERIES = ['parallel', 'chain'] as const;
export const SUB_SHAPES = ['sine', 'triangle', 'saw', 'square'] as const;
export const LFO_MODES = ['again', 'once', 'free'] as const;
/** Cuánto dura una vuelta de un LFO: en hercios o en compases. La `t` es de tresillo y la `d`, con puntillo. */
export const BEATS = ['hertz', 'b4', 'b2', 'b1', 'b1_2', 'b1_4', 'b1_8', 'b1_16', 'b1_32', 'b1_4d', 'b1_8d', 'b1_4t', 'b1_8t', 'b1_16t'] as const;
export const KICK_SHAPES = ['sine', 'triangle', 'square'] as const;
export const KICK_MODES = ['whole', 'held'] as const;
export const GRAIN_DIRECTIONS = ['forward', 'reverse', 'random'] as const;
export const DRUM_FILTERS = ['low12', 'band', 'high'] as const;
export const DRIVES = ['soft', 'hard', 'tube', 'fold'] as const;
export const GUITAR_KINDS = ['acoustic', 'electric'] as const;
export const PEDAL = ['off', 'on'] as const;
export const ALGORITHMS = ['fm1', 'fm2', 'fm3', 'fm4', 'fm5', 'fm6', 'fm7', 'fm8'] as const;

/** Nombre de cada mando. Varios parámetros pueden llamarse igual, si están en grupos distintos. */
export type SynthLabel = 'shape' | 'level' | 'coarse' | 'fine' | 'pan' | 'width' | 'voices' | 'detune' | 'spread' | 'random'
  | 'mode' | 'glide' | 'type' | 'cutoff' | 'resonance' | 'amount' | 'tracking' | 'attack' | 'decay' | 'sustain' | 'release'
  | 'rate' | 'fade' | 'pitch' | 'freq' | 'sweep' | 'time' | 'curve' | 'hold' | 'tail' | 'length' | 'boost' | 'boostFreq'
  | 'table' | 'position' | 'warp' | 'warpAmount' | 'blend' | 'phase' | 'route' | 'mix' | 'series' | 'beat' | 'points' | 'macro' | 'modAmount' | 'own'
  | 'attackTension' | 'decayTension' | 'releaseTension' | 'tempo' | 'drive' | 'sub' | 'lowCut' | 'tone' | 'toneTail' | 'slide' | 'bias' | 'clip' | 'delay' | 'output'
  | 'damping' | 'pickup' | 'pedal' | 'depth' | 'feedback' | 'size' | 'breath' | 'voicing' | 'growl' | 'tension' | 'ring' | 'nasal' | 'human' | 'scoop' | 'language' | 'velocity' | 'ratio' | 'algorithm' | 'selfMod' | 'bright' | 'second' | 'hits' | 'gap' | 'clash' | 'click' | 'density' | 'spray' | 'jitter' | 'soft' | 'direction' | 'octaves';
export type SynthChoice = (typeof SYNTH_SHAPES | typeof LFO_SHAPES | typeof FILTERS | typeof MODES | typeof KICK_SHAPES
  | typeof KICK_MODES | typeof DRIVES | typeof TABLES | typeof WARPS | typeof FILTER_ROUTES | typeof WAVE_FILTERS | typeof SERIES
  | typeof SUB_SHAPES | typeof LFO_MODES | typeof BEATS | typeof GUITAR_KINDS | typeof PEDAL | typeof ALGORITHMS | typeof GRAIN_DIRECTIONS | typeof LANGUAGES)[number];
export type SynthSpec = Omit<Spec, 'choices'> & { label: SynthLabel; choices?: readonly SynthChoice[] };

/** Si lo tiene el motor. Lo que no, solo dice cómo prepararle lo demás: la tabla de ondas del usuario o el idioma de la letra. */
export const inEngine = (p: SynthSpec) => p.label !== 'own' && p.label !== 'language';

/** Todos los parámetros de una lista, con los que falten o no valgan como de fábrica. */
export const readSpecs = (specs: readonly SynthSpec[], raw: Readonly<Record<string, unknown>>): Readonly<Record<string, number>> =>
  Object.fromEntries(specs.map((p) => {
    const value = number(raw[p.id], p.min, p.max, p.reset);
    return [p.id, p.choices || p.unit === 'count' ? Math.round(value) : value];
  }));

export const percent = { min: 0, max: 1, unit: 'percent', step: 0.01 } as const;
export const list = (choices: readonly SynthChoice[]) => ({ min: 0, max: choices.length - 1, step: 1, choices });
export const seconds = (min: number, max: number) => ({ min, max, unit: 'seconds', exp: true }) as const;

export const adsr = (prefix: string, [attack, decay, sustain, release]: readonly number[]): SynthSpec[] => [
  { id: `${prefix}Attack`, label: 'attack', ...seconds(0.001, 20), reset: attack },
  { id: `${prefix}Decay`, label: 'decay', ...seconds(0.005, 20), reset: decay },
  { id: `${prefix}Sustain`, label: 'sustain', ...percent, reset: sustain },
  { id: `${prefix}Release`, label: 'release', ...seconds(0.01, 20), reset: release },
];
