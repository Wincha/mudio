import { DRIVES, KICK_MODES, KICK_SHAPES, list, percent, seconds, type SynthSpec } from './synth-spec.ts';

const hertz = (min: number, max: number) => ({ min, max, unit: 'hertz', exp: true }) as const;

const stage = (n: number, reset: { freq: number; drive: number }): SynthSpec[] => [
  { id: `boost${n}`, label: 'boost', min: -18, max: 24, step: 0.1, unit: 'decibels', reset: 0 },
  { id: `boostFreq${n}`, label: 'boostFreq', ...hertz(40, 8000), reset: reset.freq },
  { id: `drive${n}`, label: 'drive', min: 0, max: 48, step: 0.1, unit: 'decibels', reset: reset.drive },
  { id: `driveShape${n}`, label: 'shape', ...list(DRIVES), reset: 0 },
];

/** Los parámetros del bombo, en el orden y las unidades que espera el motor (`kick.rs`). */
export const KICK_PARAMS: readonly SynthSpec[] = [
  { id: 'freq', label: 'freq', min: 20, max: 200, unit: 'pitch', exp: true, reset: 50 },
  { id: 'sweep', label: 'sweep', min: 0, max: 96, step: 0.5, unit: 'semitones', reset: 36 },
  { id: 'drop', label: 'time', ...seconds(0.005, 2), reset: 0.12 },
  { id: 'curve', label: 'curve', ...percent, reset: 0.4 },
  { id: 'shape', label: 'shape', ...list(KICK_SHAPES), reset: 0 },
  { id: 'hold', label: 'hold', min: 0, max: 0.5, step: 0.001, unit: 'seconds', reset: 0.04 },
  { id: 'decay', label: 'decay', ...seconds(0.02, 3), reset: 0.35 },
  { id: 'tail', label: 'tail', ...percent, reset: 0 },
  { id: 'length', label: 'length', ...seconds(0.05, 4), reset: 0.6 },
  { id: 'release', label: 'release', ...seconds(0.005, 2), reset: 0.05 },
  { id: 'mode', label: 'mode', ...list(KICK_MODES), reset: 0 },
  { id: 'click', label: 'level', ...percent, reset: 0.25 },
  { id: 'clickFreq', label: 'freq', ...hertz(200, 10000), reset: 3000 },
  { id: 'clickTime', label: 'time', ...seconds(0.001, 0.5), reset: 0.006 },
  { id: 'noise', label: 'level', ...percent, reset: 0.08 },
  { id: 'noiseFreq', label: 'freq', ...hertz(200, 15000), reset: 6000 },
  { id: 'noiseTime', label: 'time', ...seconds(0.005, 1), reset: 0.025 },
  ...stage(1, { freq: 200, drive: 6 }),
  ...stage(2, { freq: 1000, drive: 0 }),
  { id: 'sub', label: 'sub', ...percent, reset: 0 },
  { id: 'lowCut', label: 'lowCut', ...hertz(10, 500), reset: 20 },
  { id: 'tone', label: 'tone', ...hertz(200, 20000), reset: 20000 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'toneTail', label: 'toneTail', ...hertz(100, 20000), reset: 20000 },
  { id: 'toneTime', label: 'time', ...seconds(0.005, 1), reset: 0.08 },
  { id: 'slide', label: 'slide', min: 0, max: 24, step: 0.1, unit: 'semitones', reset: 0 },
  { id: 'bias', label: 'bias', ...percent, reset: 0 },
  { id: 'body', label: 'boost', min: -18, max: 18, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'bodyFreq', label: 'boostFreq', ...hertz(40, 5000), reset: 300 },
  { id: 'clip', label: 'clip', min: 0, max: 18, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'sweepHold', label: 'hold', min: 0, max: 0.3, step: 0.001, unit: 'seconds', reset: 0 },
  { id: 'voice', label: 'level', ...percent, reset: 0 },
  { id: 'voiceFreq', label: 'freq', ...hertz(100, 5000), reset: 400 },
  { id: 'voiceDelay', label: 'delay', min: 0, max: 1, step: 0.001, unit: 'seconds', reset: 0.1 },
  { id: 'voiceRise', label: 'attack', ...seconds(0.005, 1), reset: 0.1 },
];
