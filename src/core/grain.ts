import { packSide, type Bank } from './bank.ts';
import { adsr, GRAIN_DIRECTIONS, list, MODES, percent, type SynthSpec } from './synth-spec.ts';
import type { SampleData } from './types.ts';
import { ZONE } from './zones.ts';

/**
 * Los parámetros del granular, en el orden y las unidades que espera el motor (`grain.rs`). Los identificadores se guardan en los
 * proyectos y en los presets del usuario.
 */
export const GRAIN_PARAMS: readonly SynthSpec[] = [
  { id: 'position', label: 'position', ...percent, step: 0.001, reset: 0 },
  { id: 'speed', label: 'rate', min: -4, max: 4, step: 0.01, unit: 'percent', reset: 1 },
  { id: 'size', label: 'size', min: 0.005, max: 1, unit: 'seconds', exp: true, reset: 0.09 },
  { id: 'density', label: 'density', min: 1, max: 200, unit: 'hertz', exp: true, reset: 35 },
  { id: 'spray', label: 'spray', min: 0, max: 2, step: 0.001, unit: 'seconds', reset: 0.02 },
  { id: 'jitter', label: 'jitter', ...percent, reset: 0.3 },
  { id: 'scatter', label: 'detune', min: 0, max: 12, step: 0.01, unit: 'semitones', reset: 0 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.5 },
  { id: 'soft', label: 'soft', ...percent, reset: 1 },
  { id: 'direction', label: 'direction', ...list(GRAIN_DIRECTIONS), reset: 0 },
  { id: 'octaves', label: 'octaves', ...percent, reset: 0 },
  { id: 'cutoff', label: 'cutoff', min: 100, max: 20000, unit: 'hertz', exp: true, reset: 20000 },
  ...adsr('amp', [0.02, 0.5, 1, 0.3]),
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
];

/** Un sample corriente como lo quiere un instrumento de samples: una zona por lado. */
export const soundBank = ({ sampleRate, channels }: SampleData): Bank => {
  const samples = channels.slice(0, 2).map((side) => ({ name: '', rate: sampleRate, pcm: packSide(side) }));
  return { name: '', samples, zones: samples.map(({ pcm }, sample) => ({ ...ZONE, sample, end: pcm.length })) };
};
