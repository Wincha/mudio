import { number, type Spec } from './effects.ts';

export const SYNTH_SHAPES = ['sine', 'triangle', 'saw', 'pulse', 'noise'] as const;
export const LFO_SHAPES = ['sine', 'triangle', 'saw', 'square'] as const;
export const FILTERS = ['off', 'low12', 'low24', 'band', 'high'] as const;
export const MODES = ['poly', 'mono'] as const;

/** Nombre de cada mando. Varios parámetros pueden llamarse igual, si están en grupos distintos. */
export type SynthLabel = 'shape' | 'level' | 'coarse' | 'fine' | 'pan' | 'width' | 'voices' | 'detune' | 'spread' | 'random'
  | 'mode' | 'glide' | 'type' | 'cutoff' | 'resonance' | 'amount' | 'tracking' | 'attack' | 'decay' | 'sustain' | 'release'
  | 'rate' | 'fade' | 'pitch';
export type SynthChoice = (typeof SYNTH_SHAPES | typeof LFO_SHAPES | typeof FILTERS | typeof MODES)[number];
export type SynthSpec = Omit<Spec, 'choices'> & { label: SynthLabel; choices?: readonly SynthChoice[] };

/** Los ajustes de un sintetizador, por identificador de parámetro. Están siempre todos. */
export type SynthParams = Readonly<Record<string, number>>;

const percent = { min: 0, max: 1, unit: 'percent', step: 0.01 } as const;
const list = (choices: readonly SynthChoice[]) => ({ min: 0, max: choices.length - 1, step: 1, choices });
const seconds = (min: number, max: number) => ({ min, max, unit: 'seconds', exp: true }) as const;

const oscillator = (n: number, reset: { shape: number; level: number; coarse: number; fine: number }): SynthSpec[] => [
  { id: `shape${n}`, label: 'shape', ...list(SYNTH_SHAPES), reset: reset.shape },
  { id: `level${n}`, label: 'level', ...percent, reset: reset.level },
  { id: `coarse${n}`, label: 'coarse', min: -36, max: 36, step: 1, unit: 'semitones', reset: reset.coarse },
  { id: `fine${n}`, label: 'fine', min: -100, max: 100, step: 1, unit: 'cents', reset: reset.fine },
  { id: `pan${n}`, label: 'pan', min: -1, max: 1, step: 0.01, unit: 'pan', reset: 0 },
  { id: `width${n}`, label: 'width', min: 0.05, max: 0.95, step: 0.01, unit: 'percent', reset: 0.5 },
];

const adsr = (prefix: string, [attack, decay, sustain, release]: readonly number[]): SynthSpec[] => [
  { id: `${prefix}Attack`, label: 'attack', ...seconds(0.001, 20), reset: attack },
  { id: `${prefix}Decay`, label: 'decay', ...seconds(0.005, 20), reset: decay },
  { id: `${prefix}Sustain`, label: 'sustain', ...percent, reset: sustain },
  { id: `${prefix}Release`, label: 'release', ...seconds(0.01, 20), reset: release },
];

/**
 * Los parámetros del sintetizador, en el orden y las unidades que espera el motor (`synth.rs`). Los
 * identificadores se guardan en los proyectos y en los presets del usuario.
 */
export const SYNTH_PARAMS: readonly SynthSpec[] = [
  ...oscillator(1, { shape: 2, level: 0.7, coarse: 0, fine: 0 }),
  ...oscillator(2, { shape: 2, level: 0.5, coarse: 0, fine: 8 }),
  ...oscillator(3, { shape: 0, level: 0, coarse: -12, fine: 0 }),
  { id: 'voices', label: 'voices', min: 1, max: 8, step: 1, unit: 'count', reset: 1 },
  { id: 'detune', label: 'detune', min: 0, max: 100, step: 1, unit: 'cents', reset: 15 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.5 },
  { id: 'random', label: 'random', ...percent, reset: 0 },
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'filter', label: 'type', ...list(FILTERS), reset: 1 },
  { id: 'cutoff', label: 'cutoff', min: 20, max: 20000, exp: true, unit: 'hertz', reset: 8000 },
  { id: 'resonance', label: 'resonance', ...percent, reset: 0.1 },
  { id: 'amount', label: 'amount', min: -8, max: 8, step: 0.1, unit: 'octaves', reset: 0 },
  { id: 'tracking', label: 'tracking', ...percent, reset: 0 },
  ...adsr('filter', [0.005, 0.4, 0, 0.3]),
  ...adsr('amp', [0.005, 0.3, 0.8, 0.15]),
  { id: 'lfoShape', label: 'shape', ...list(LFO_SHAPES), reset: 0 },
  { id: 'lfoRate', label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 5 },
  { id: 'lfoFade', label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0 },
  { id: 'lfoPitch', label: 'pitch', min: 0, max: 24, step: 0.1, unit: 'semitones', reset: 0 },
  { id: 'lfoCutoff', label: 'cutoff', min: 0, max: 4, step: 0.05, unit: 'octaves', reset: 0 },
  { id: 'lfoLevel', label: 'level', ...percent, reset: 0 },
];

/** Todos los parámetros, con los que falten o no valgan como de fábrica. */
export const readSynthParams = (raw: Readonly<Record<string, unknown>> = {}): SynthParams =>
  Object.fromEntries(SYNTH_PARAMS.map((p) => {
    const value = number(raw[p.id], p.min, p.max, p.reset);
    return [p.id, p.choices || p.unit === 'count' ? Math.round(value) : value];
  }));

/** El sintetizador de un canal guardado. Nada si el canal no lo es. */
export const readSynth = (raw: unknown): SynthParams | undefined =>
  (typeof raw === 'object' && raw !== null ? readSynthParams(raw as Record<string, unknown>) : undefined);

export const synthToDsp = (params: SynthParams): number[] => SYNTH_PARAMS.map((p) => params[p.id]);
