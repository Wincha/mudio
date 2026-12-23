import type { Bank } from './bank.ts';
import { list, MODES, percent, type SynthSpec } from './synth-spec.ts';

/**
 * Los parámetros del instrumento de muchos samples, en el orden y las unidades que espera el motor (`multi.rs`). Los
 * identificadores se guardan en los proyectos y en los presets del usuario. Se suman a lo que ya dice cada zona.
 */
export const MULTI_PARAMS: readonly SynthSpec[] = [
  { id: 'velocity', label: 'velocity', ...percent, reset: 1 },
  { id: 'attack', label: 'attack', min: 0, max: 5, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'release', label: 'release', min: 0, max: 10, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'cutoff', label: 'cutoff', min: -8, max: 8, step: 0.1, unit: 'octaves', reset: 0 },
  { id: 'resonance', label: 'resonance', ...percent, reset: 0 },
  { id: 'lfoRate', label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 5 },
  { id: 'lfoFade', label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0.3 },
  { id: 'lfoPitch', label: 'pitch', min: 0, max: 2, step: 0.01, unit: 'semitones', reset: 0 },
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'width', label: 'spread', ...percent, reset: 1 },
  { id: 'output', label: 'output', min: -24, max: 24, step: 0.1, unit: 'decibels', reset: 0 },
];

/** Segundos que puede sonar una nota desde `lowest` cuya tecla dura `key`, con el canal afinado `tune` semitonos. */
export function bankSeconds({ zones, samples }: Bank, params: Readonly<Record<string, number>>, key: number, lowest: number, tune: number): number {
  let longest = key;
  for (const z of zones) {
    if (z.keyHigh < lowest) continue;
    const shift = ((Math.max(lowest, z.keyLow) - z.root) * z.tracking + z.tune) / 100 + tune;
    const whole = (z.end - z.start) / samples[z.sample].rate / 2 ** (shift / 12);
    // A la mitad de lo que tarda en apagarse ya ha bajado 50 dB.
    const held = key + Math.max(z.release + params.release, 0.02) * 0.6;
    longest = Math.max(longest, z.delay + (z.oneShot ? whole : z.loop === 'on' ? held : Math.min(whole, held)));
  }
  return longest;
}
