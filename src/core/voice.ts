import { LANGUAGES } from './languages.ts';
import { list, MODES, percent, seconds, type SynthSpec } from './synth-spec.ts';

const hertz = (min: number, max: number) => ({ min, max, unit: 'hertz', exp: true }) as const;

/**
 * Los parámetros de la voz cantada, en el orden y las unidades que espera el motor (`voice.rs`). Lo que canta no va aquí:
 * es la letra de cada nota (`PatternNote.text`).
 */
export const VOICE_PARAMS: readonly SynthSpec[] = [
  { id: 'mono', label: 'mode', ...list(MODES), reset: 1 },
  { id: 'size', label: 'size', min: -12, max: 12, step: 0.1, unit: 'semitones', reset: 0 },
  { id: 'tone', label: 'tone', ...hertz(500, 12000), reset: 8000 },
  { id: 'breath', label: 'breath', ...percent, reset: 0.2 },
  { id: 'voicing', label: 'voicing', ...percent, reset: 1 },
  { id: 'growl', label: 'growl', ...percent, reset: 0 },
  { id: 'consonants', label: 'level', ...percent, max: 1.5, reset: 1 },
  { id: 'slow', label: 'length', ...percent, min: 0.3, max: 2.5, reset: 1 },
  { id: 'vibrato', label: 'depth', min: 0, max: 2, step: 0.01, unit: 'semitones', reset: 0.25 },
  { id: 'vibratoRate', label: 'rate', ...hertz(2, 10), reset: 5.5 },
  { id: 'vibratoDelay', label: 'delay', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0.25 },
  { id: 'glide', label: 'glide', min: 0, max: 1, step: 0.005, unit: 'seconds', reset: 0.07 },
  { id: 'scoop', label: 'scoop', min: -6, max: 6, step: 0.1, unit: 'semitones', reset: 0.5 },
  { id: 'human', label: 'human', ...percent, reset: 0.3 },
  { id: 'attack', label: 'attack', ...seconds(0.002, 1), reset: 0.02 },
  { id: 'release', label: 'release', ...seconds(0.01, 2), reset: 0.08 },
  { id: 'choir', label: 'voices', min: 1, max: 7, step: 1, unit: 'count', reset: 1 },
  { id: 'detune', label: 'detune', min: 0, max: 50, step: 0.5, unit: 'cents', reset: 12 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.6 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'tension', label: 'tension', ...percent, reset: 0.5 },
  { id: 'ring', label: 'ring', ...percent, reset: 0.2 },
  { id: 'nasal', label: 'nasal', ...percent, reset: 0 },
  { id: 'language', label: 'language', ...list(LANGUAGES), reset: 0 },
];
