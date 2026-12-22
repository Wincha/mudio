import { DRIVES, GUITAR_KINDS, list, MODES, PEDAL, percent, seconds, type SynthSpec } from './synth-spec.ts';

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
  { id: 'kind', label: 'type', ...list(GUITAR_KINDS), reset: 0 },
  // Los pedales, en el orden de la cadena.
  { id: 'compOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'comp', label: 'depth', ...percent, reset: 0.5 },
  { id: 'wahOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'wah', label: 'depth', ...percent, reset: 0.6 },
  { id: 'wahResonance', label: 'resonance', ...percent, reset: 0.5 },
  { id: 'chorusOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'chorusRate', label: 'rate', ...hertz(0.05, 5), reset: 0.8 },
  { id: 'chorusMix', label: 'mix', ...percent, reset: 0.4 },
  { id: 'phaserOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'phaserRate', label: 'rate', ...hertz(0.02, 5), reset: 0.4 },
  { id: 'phaserMix', label: 'mix', ...percent, reset: 0.5 },
  { id: 'tremoloOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'tremoloRate', label: 'rate', ...hertz(0.5, 15), reset: 5 },
  { id: 'tremoloDepth', label: 'depth', ...percent, reset: 0.5 },
  { id: 'delayOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'delayTime', label: 'time', min: 0.25, max: 16, step: 0.25, unit: 'steps', reset: 3 },
  { id: 'delayFeedback', label: 'feedback', ...percent, max: 0.95, reset: 0.35 },
  { id: 'delayMix', label: 'mix', ...percent, reset: 0.25 },
  { id: 'reverbOn', label: 'pedal', ...list(PEDAL), reset: 0 },
  { id: 'reverbSize', label: 'size', ...percent, reset: 0.5 },
  { id: 'reverbMix', label: 'mix', ...percent, reset: 0.25 },
];

/** Segundos que siguen sonando los pedales cuando ya no suena nada (como `tail_seconds` en `guitar.rs`, a 120 por minuto). */
export function pedalTail(p: Readonly<Record<string, number>>, stepSeconds = 0.125): number {
  const delay = p.delayOn ? p.delayTime * stepSeconds * (Math.ceil(Math.log(0.001) / Math.log(Math.min(0.95, Math.max(0.01, p.delayFeedback)))) + 1) : 0;
  const reverb = p.reverbOn ? 1.5 * (0.6 + 3 * p.reverbSize) : 0;
  return Math.min(30, delay + reverb);
}
