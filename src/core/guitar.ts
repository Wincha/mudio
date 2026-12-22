import { DRIVES, list, MODES, percent, seconds, type SynthSpec } from './synth-spec.ts';

const hertz = (min: number, max: number) => ({ min, max, unit: 'hertz', exp: true }) as const;

/**
 * Los parámetros de la guitarra de cuerda pulsada, en el orden y las unidades que espera el motor (`guitar.rs`). Los
 * identificadores se guardan en los proyectos y en los presets del usuario.
 */
export const GUITAR_PARAMS: readonly SynthSpec[] = [
  { id: 'decay', label: 'decay', ...seconds(0.1, 30), reset: 4 },
  { id: 'damping', label: 'damping', ...percent, reset: 0.4 },
  { id: 'tracking', label: 'tracking', ...percent, reset: 0.5 },
  { id: 'release', label: 'release', ...seconds(0.01, 5), reset: 0.15 },
  { id: 'position', label: 'position', ...percent, min: 0.02, max: 0.5, reset: 0.15 },
  { id: 'tone', label: 'tone', ...hertz(200, 16000), reset: 4000 },
  { id: 'pick', label: 'level', ...percent, reset: 0.15 },
  { id: 'body', label: 'boost', ...percent, reset: 0.5 },
  { id: 'bodyFreq', label: 'boostFreq', ...hertz(60, 400), reset: 110 },
  { id: 'pickup', label: 'pickup', ...percent, max: 0.5, reset: 0 },
  { id: 'drive', label: 'drive', min: 0, max: 48, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'driveShape', label: 'shape', ...list(DRIVES), reset: 0 },
  { id: 'cutoff', label: 'cutoff', ...hertz(200, 20000), reset: 20000 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.3 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'lfoRate', label: 'rate', ...hertz(0.05, 30), reset: 5 },
  { id: 'lfoFade', label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0.3 },
  { id: 'lfoPitch', label: 'pitch', min: 0, max: 2, step: 0.01, unit: 'semitones', reset: 0 },
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
];
