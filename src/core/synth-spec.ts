import type { Spec } from './effects.ts';

export const SYNTH_SHAPES = ['sine', 'triangle', 'saw', 'pulse', 'noise'] as const;
export const LFO_SHAPES = ['sine', 'triangle', 'saw', 'square'] as const;
export const FILTERS = ['off', 'low12', 'low24', 'band', 'high'] as const;
export const MODES = ['poly', 'mono'] as const;
export const KICK_SHAPES = ['sine', 'triangle', 'square'] as const;
export const KICK_MODES = ['whole', 'held'] as const;
export const DRIVES = ['soft', 'hard', 'tube', 'fold'] as const;

/** Nombre de cada mando. Varios parámetros pueden llamarse igual, si están en grupos distintos. */
export type SynthLabel = 'shape' | 'level' | 'coarse' | 'fine' | 'pan' | 'width' | 'voices' | 'detune' | 'spread' | 'random'
  | 'mode' | 'glide' | 'type' | 'cutoff' | 'resonance' | 'amount' | 'tracking' | 'attack' | 'decay' | 'sustain' | 'release'
  | 'rate' | 'fade' | 'pitch' | 'freq' | 'sweep' | 'time' | 'curve' | 'hold' | 'tail' | 'length' | 'boost' | 'boostFreq'
  | 'drive' | 'sub' | 'lowCut' | 'tone' | 'toneTail' | 'slide' | 'bias' | 'clip' | 'delay' | 'output';
export type SynthChoice = (typeof SYNTH_SHAPES | typeof LFO_SHAPES | typeof FILTERS | typeof MODES | typeof KICK_SHAPES
  | typeof KICK_MODES | typeof DRIVES)[number];
export type SynthSpec = Omit<Spec, 'choices'> & { label: SynthLabel; choices?: readonly SynthChoice[] };

export const percent = { min: 0, max: 1, unit: 'percent', step: 0.01 } as const;
export const list = (choices: readonly SynthChoice[]) => ({ min: 0, max: choices.length - 1, step: 1, choices });
export const seconds = (min: number, max: number) => ({ min, max, unit: 'seconds', exp: true }) as const;
