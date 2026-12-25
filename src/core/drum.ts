import { DRIVES, DRUM_FILTERS, KICK_MODES, KICK_SHAPES, list, percent, seconds, type SynthSpec } from './synth-spec.ts';

const hertz = (min: number, max: number) => ({ min, max, unit: 'hertz', exp: true }) as const;

/**
 * Los parámetros de la percusión, en el orden y las unidades que espera el motor (`drum.rs`). Los identificadores se guardan en
 * los proyectos y en los presets del usuario.
 */
export const DRUM_PARAMS: readonly SynthSpec[] = [
  { id: 'body', label: 'level', ...percent, reset: 0.6 },
  { id: 'shape', label: 'shape', ...list(KICK_SHAPES), reset: 0 },
  { id: 'freq', label: 'freq', min: 30, max: 4000, unit: 'pitch', exp: true, reset: 190 },
  { id: 'ratio', label: 'ratio', min: 1, max: 4, step: 0.01, unit: 'ratio', reset: 1.6 },
  { id: 'second', label: 'second', ...percent, reset: 0.4 },
  { id: 'sweep', label: 'sweep', min: 0, max: 60, step: 0.5, unit: 'semitones', reset: 8 },
  { id: 'drop', label: 'time', ...seconds(0.002, 1), reset: 0.03 },
  { id: 'bodyDecay', label: 'decay', ...seconds(0.005, 5), reset: 0.16 },
  { id: 'noise', label: 'level', ...percent, reset: 0.6 },
  { id: 'noiseFilter', label: 'type', ...list(DRUM_FILTERS), reset: 2 },
  { id: 'noiseFreq', label: 'freq', ...hertz(100, 18000), reset: 1800 },
  { id: 'noiseResonance', label: 'resonance', ...percent, reset: 0 },
  { id: 'noiseAttack', label: 'attack', min: 0, max: 0.5, step: 0.001, unit: 'seconds', reset: 0 },
  { id: 'noiseDecay', label: 'decay', ...seconds(0.005, 8), reset: 0.2 },
  { id: 'hits', label: 'hits', min: 1, max: 8, step: 1, unit: 'count', reset: 1 },
  { id: 'gap', label: 'gap', ...seconds(0.002, 0.2), reset: 0.011 },
  { id: 'width', label: 'spread', ...percent, reset: 0.3 },
  { id: 'metal', label: 'level', ...percent, reset: 0 },
  { id: 'metalFreq', label: 'freq', ...hertz(50, 2000), reset: 320 },
  { id: 'clash', label: 'clash', ...percent, reset: 1 },
  { id: 'metalCut', label: 'lowCut', ...hertz(100, 16000), reset: 7000 },
  { id: 'metalDecay', label: 'decay', ...seconds(0.005, 8), reset: 0.1 },
  { id: 'click', label: 'click', ...percent, reset: 0.1 },
  { id: 'drive', label: 'drive', min: 0, max: 48, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'driveShape', label: 'shape', ...list(DRIVES), reset: 0 },
  { id: 'lowCut', label: 'lowCut', ...hertz(10, 8000), reset: 60 },
  { id: 'tone', label: 'tone', ...hertz(200, 20000), reset: 20000 },
  { id: 'mode', label: 'mode', ...list(KICK_MODES), reset: 0 },
  { id: 'release', label: 'release', ...seconds(0.005, 2), reset: 0.03 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
];

/** Lo que dura un golpe entero: su parte más larga, de las que suenan. */
export const drumSeconds = (p: Readonly<Record<string, number>>) => Math.max(0,
  p.body > 0 ? p.bodyDecay : 0, p.noise > 0 ? (p.hits - 1) * p.gap + p.noiseAttack + p.noiseDecay : 0, p.metal > 0 ? p.metalDecay : 0);
