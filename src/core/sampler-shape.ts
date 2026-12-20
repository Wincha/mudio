import type { Range } from './effects.ts';
import { BEATS, LFO_MODES, LFO_SHAPES, list, percent, readSpecs, seconds, WAVE_FILTERS, type SynthSpec } from './synth-spec.ts';

/** El filtro del sampler, y las envolventes y los LFO de cada cosa, por identificador de parámetro. Están siempre todos. */
export type SamplerShape = Readonly<Record<string, number>>;

/** Lo que se puede mover solo en un sample, en el orden del motor. */
export const SHAPE_TARGETS = ['volume', 'pan', 'pitch', 'cutoff', 'resonance'] as const;
export type ShapeTarget = (typeof SHAPE_TARGETS)[number];

const sides = { min: -1, max: 1, step: 0.01, unit: 'percent' } as const;
/** Hasta dónde lo lleva cada cosa, en su unidad. */
const reach = (target: ShapeTarget, semitones: number) => ({
  volume: sides, pan: sides, resonance: sides,
  pitch: { min: -semitones, max: semitones, step: 0.1, unit: 'semitones' },
  cutoff: { min: -8, max: 8, step: 0.1, unit: 'octaves' },
} as const)[target];
const pause = { min: 0, max: 5, step: 0.01, unit: 'seconds', reset: 0 } as const;

const lfo = (target: ShapeTarget): SynthSpec[] => [
  { id: `${target}LfoShape`, label: 'shape', ...list(LFO_SHAPES), reset: 0 },
  { id: `${target}LfoRate`, label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 5 },
  { id: `${target}LfoBeat`, label: 'beat', ...list(BEATS), reset: 0 },
  { id: `${target}LfoMode`, label: 'mode', ...list(LFO_MODES), reset: 0 },
  { id: `${target}LfoDelay`, label: 'delay', ...pause },
  { id: `${target}LfoFade`, label: 'fade', ...pause },
  { id: `${target}LfoAmount`, label: 'modAmount', ...reach(target, 24), reset: 0 },
];
/** De fábrica, una caída desde arriba: basta con darle cantidad. */
const envelope = (target: ShapeTarget): SynthSpec[] => [
  { id: `${target}EnvAmount`, label: 'modAmount', ...reach(target, 48), reset: 0 },
  { id: `${target}EnvDelay`, label: 'delay', ...pause },
  { id: `${target}EnvAttack`, label: 'attack', ...seconds(0.001, 20), reset: 0.001 },
  { id: `${target}EnvHold`, label: 'hold', ...seconds(0.001, 20), reset: 0.001 },
  { id: `${target}EnvDecay`, label: 'decay', ...seconds(0.001, 20), reset: 0.3 },
  { id: `${target}EnvSustain`, label: 'sustain', ...percent, reset: 0 },
  { id: `${target}EnvRelease`, label: 'release', ...seconds(0.001, 20), reset: 0.1 },
  { id: `${target}EnvAttackTension`, label: 'attackTension', ...sides, reset: 0 },
  { id: `${target}EnvDecayTension`, label: 'decayTension', ...sides, reset: 0 },
  { id: `${target}EnvReleaseTension`, label: 'releaseTension', ...sides, reset: 0 },
  // Con 1, los tiempos van en negras.
  { id: `${target}EnvTempo`, label: 'tempo', min: 0, max: 1, step: 1, unit: 'count', reset: 0 },
];

/**
 * En el orden y las unidades que espera el motor (`shape.rs`). Los identificadores se guardan en los proyectos y en los
 * presets. El volumen tiene su envolvente aparte, en `SamplerParams.envelope`.
 */
export const SHAPE_PARAMS: readonly SynthSpec[] = [
  { id: 'filter', label: 'type', ...list(WAVE_FILTERS), reset: 1 },
  { id: 'cutoff', label: 'cutoff', min: 20, max: 20000, exp: true, unit: 'hertz', reset: 20000 },
  { id: 'resonance', label: 'resonance', ...percent, reset: 0 },
  ...SHAPE_TARGETS.flatMap(lfo), ...SHAPE_TARGETS.slice(1).flatMap(envelope),
];

export const readShape = (raw: Readonly<Record<string, unknown>> = {}): SamplerShape => readSpecs(SHAPE_PARAMS, raw);
export const DEFAULT_SHAPE = readShape();
export const shapeToDsp = (shape: SamplerShape): number[] => SHAPE_PARAMS.map((p) => shape[p.id]);

/** Si algo mueve esa cosa. */
export const moves = (shape: SamplerShape, target: ShapeTarget) => [`${target}LfoAmount`, `${target}EnvAmount`].some((id) => Boolean(shape[id]));

/** Semitonos que puede bajar el tono, con lo que se muevan solos sus mandos. `lowest` da el valor más bajo y el más alto de uno. */
export function deepest(shape: SamplerShape, ends: (id: string, p: Range) => readonly number[]): number {
  const all = (id: string) => [shape[id], ...ends(id, SHAPE_PARAMS.find((p) => p.id === id)!)];
  return Math.max(0, ...all('pitchLfoAmount').map(Math.abs)) + Math.max(0, ...all('pitchEnvAmount').map((x) => -x));
}
