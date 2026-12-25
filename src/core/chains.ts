import { createEffect, readParams, type EffectId, type EffectState, type ParamId } from './effects.ts';

type Step = readonly [id: EffectId, params: Partial<Record<ParamId, number>>, mix?: number];

/**
 * Cadenas de efectos listas para una pista: las de masterizar, medidas con las canciones de fábrica para acercarse a lo que
 * dice cada una, y las de mezclar, por instrumentos. No se guardan por nombre: al ponerlas, son efectos sueltos. Lo que se
 * afina a mano es la ganancia del limitador, que depende de lo fuerte que llegue la mezcla.
 */
export const CHAINS = {
  master: {
    // Limpio y sin apretar: para lo que no quiere más volumen, sino que suene acabado.
    natural: [
      ['parametric', { type1: 5, freq1: 25, q1: 0.71, freq2: 280, gain2: -0.8, q2: 0.8, freq7: 12000, gain7: 0.8 }],
      ['compressor', { threshold: -14, ratio: 1.5, attack: 0.04, release: 0.3, knee: 10, makeup: 0.5, listenFrom: 100 }],
      ['stereo', { monoBelow: 100, width: 1.03, highWidth: 1.1, highFreq: 6000 }],
      ['limiter', { gain: 1, ceiling: -1, release: 0.12, ahead: 0.004, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Alrededor de -14 LUFS, según la mezcla, y -1 dB de pico real: lo que piden las plataformas.
    streaming: [
      ['parametric', { type1: 5, freq1: 28, q1: 0.71, freq2: 260, gain2: -1.2, q2: 0.9, freq5: 3200, gain5: 0.6, q5: 0.7, freq7: 11000, gain7: 1.2 }],
      ['dynamicEq', { freq1: 90, range1: -2.5, threshold1: -22, freq2: 300, range2: -2, threshold2: -28, freq3: 3200, range3: -2.5, threshold3: -32, freq4: 8000, range4: -2, threshold4: -36 }],
      ['compressor', { threshold: -18, ratio: 1.8, attack: 0.03, release: 0.2, knee: 10, makeup: 1.5, listenFrom: 90 }],
      ['exciter', { warmth: 0.12, air: 0.18, highFreq: 7000, color: 0.4 }],
      ['stereo', { monoBelow: 110, width: 1.05, highWidth: 1.15, highFreq: 5000 }],
      ['limiter', { gain: 3, ceiling: -1, release: 0.1, ahead: 0.004, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Fuerte y con los graves clavados en el centro.
    club: [
      ['parametric', { type1: 5, freq1: 30, q1: 0.8, freq2: 55, gain2: 1.2, q2: 1, freq3: 300, gain3: -2, q3: 0.9, freq7: 10000, gain7: 1.5 }],
      ['multiband', { crossLow: 130, crossHigh: 3000, threshold1: -20, threshold2: -22, threshold3: -28, ratio1: 3, ratio2: 2, ratio3: 2.2, gain1: 1.5, gain2: 1, gain3: 2 }],
      ['exciter', { warmth: 0.2, lowFreq: 100, air: 0.25, highFreq: 6000 }],
      ['stereo', { monoBelow: 150, width: 1.05, highWidth: 1.2 }],
      ['clipper', { gain: 3, ceiling: -0.5, softness: 0.25 }],
      ['limiter', { gain: 4, ceiling: -0.3, release: 0.05, ahead: 0.003, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Redondo y con cuerpo: cinta y una válvula leve.
    warm: [
      ['parametric', { type1: 5, freq1: 25, q1: 0.71, freq2: 110, gain2: 1.2, q2: 0.8, freq5: 3500, gain5: -1.2, q5: 0.6, freq7: 11000, gain7: -0.6 }],
      ['tape', { drive: 7, speed: 1, bump: 1.5 }],
      ['compressor', { threshold: -18, ratio: 2, attack: 0.03, release: 0.3, knee: 10, makeup: 1.5, listenFrom: 80 }],
      ['stereo', { monoBelow: 100, width: 1.05, highWidth: 1.05 }],
      ['limiter', { gain: 2.5, ceiling: -1, release: 0.15, ahead: 0.004, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Todo delante y muy denso.
    loudest: [
      ['parametric', { type1: 5, freq1: 32, q1: 0.8, freq2: 280, gain2: -2, q2: 0.9, freq5: 3000, gain5: 1, q5: 0.8, freq7: 9000, gain7: 1.5 }],
      ['multiband', { crossLow: 140, crossHigh: 2800, threshold1: -24, threshold2: -26, threshold3: -30, ratio1: 4, ratio2: 3, ratio3: 3, gain1: 3, gain2: 3, gain3: 4 }],
      ['exciter', { warmth: 0.25, air: 0.3, highFreq: 5500 }],
      ['stereo', { monoBelow: 140, width: 1.06, highWidth: 1.15 }],
      ['clipper', { gain: 5, ceiling: -0.5, softness: 0.35 }],
      ['limiter', { gain: 6, ceiling: -0.3, release: 0.04, ahead: 0.002, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Una casete que ha dado muchas vueltas.
    lofiTape: [
      ['parametric', { type1: 5, freq1: 60, q1: 0.71, freq4: 900, gain4: 1.5, q4: 0.6, type7: 7, freq7: 9000, q7: 0.71 }],
      ['tape', { drive: 11, speed: 0, bump: 3, wow: 0.35 }],
      ['crusher', { bits: 12, sampling: 26000 }, 0.4],
      ['stereo', { monoBelow: 150, width: 0.85, highWidth: 0.9 }],
      ['limiter', { gain: 2, ceiling: -1, release: 0.2, ahead: 0.004, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
    // Voz hablada: pareja y alrededor de -16 LUFS.
    speech: [
      ['parametric', { type1: 5, freq1: 80, q1: 0.71, freq2: 250, gain2: -2, q2: 1, freq5: 3500, gain5: 2, q5: 0.8 }],
      ['gate', { threshold: -52, attack: 0.002, hold: 0.2, release: 0.3, range: -12 }],
      ['compressor', { threshold: -26, ratio: 3.5, attack: 0.005, release: 0.12, knee: 8, makeup: 6 }],
      ['deEsser', { frequency: 6500, threshold: -30, range: 6 }],
      ['limiter', { gain: 3, ceiling: -1.5, release: 0.15, ahead: 0.004, peaks: 1 }],
      ['analyzer', { view: 3 }],
    ],
  },
  mix: {
    leadVocal: [
      ['parametric', { type1: 5, freq1: 90, q1: 0.71, freq2: 250, gain2: -2.5, q2: 1.2, freq5: 3500, gain5: 2, q5: 0.8, freq7: 11000, gain7: 2 }],
      ['deEsser', { frequency: 6500, threshold: -30, range: 6 }],
      ['compressor', { threshold: -24, ratio: 3, attack: 0.005, release: 0.1, knee: 6, makeup: 5 }],
      ['exciter', { warmth: 0, air: 0.3, highFreq: 6500, color: 0.2 }],
      ['delay', { time: 4, feedback: 0.25, highCut: 3500, repeats: 1 }, 0.12],
      ['reverb', { size: 0.5, seconds: 1.8, predelay: 0.045, lowCut: 300, highCut: 10000 }, 0.15],
    ],
    drumBus: [
      ['parametric', { freq1: 60, gain1: 1.5, freq2: 350, gain2: -2.5, q2: 1, freq7: 9000, gain7: 1.5 }],
      ['transient', { attack: 0.25, sustain: -0.1 }],
      ['compressor', { threshold: -18, ratio: 3, attack: 0.02, release: 0.1, knee: 4, makeup: 3 }],
      ['tape', { drive: 9, speed: 1, bump: 1.5 }],
      ['clipper', { gain: 2, ceiling: -1, softness: 0.2 }],
    ],
    bass: [
      ['parametric', { type1: 5, freq1: 30, q1: 0.71, freq2: 80, gain2: 1.5, q2: 1, freq3: 300, gain3: -2.5, q3: 1.1, freq5: 1200, gain5: 1.5, q5: 1 }],
      ['compressor', { threshold: -22, ratio: 4, attack: 0.01, release: 0.12, knee: 4, makeup: 4 }],
      ['exciter', { warmth: 0.45, lowFreq: 110, air: 0, color: 0.3 }],
      ['stereo', { monoBelow: 200, width: 1 }],
    ],
    guitar: [
      ['parametric', { type1: 5, freq1: 100, q1: 0.71, freq3: 400, gain3: -2, q3: 1, freq5: 2500, gain5: 1.5, q5: 0.9 }],
      ['compressor', { threshold: -20, ratio: 3, attack: 0.015, release: 0.2, knee: 8, makeup: 3 }],
      ['tape', { drive: 5, speed: 1, bump: 0.5 }],
      ['reverb', { size: 0.45, seconds: 1.4, predelay: 0.012, lowCut: 180, highCut: 7500 }, 0.18],
    ],
    // Tal cual sale del cable: callada entre notas, por su amplificador y con un poco de sitio.
    pluggedGuitar: [
      ['gate', { threshold: -58, attack: 0.001, hold: 0.1, release: 0.2, range: -30 }],
      ['amp', { type: 1, drive: 0.5, mid: 1.5, cab: 3 }],
      ['delay', { time: 3, feedback: 0.25, highCut: 3500, lowCut: 200 }, 0.12],
      ['reverb', { size: 0.4, seconds: 1.3, predelay: 0.012, lowCut: 200, highCut: 6500 }, 0.15],
    ],
    pluggedBass: [
      ['compressor', { threshold: -24, ratio: 4, attack: 0.008, release: 0.12, knee: 6, makeup: 4 }],
      ['amp', { type: 3, drive: 0.3, low: 1, cab: 4, mic: 0.4 }],
      ['stereo', { monoBelow: 200, width: 1 }],
    ],
    dreamPad: [
      ['parametric', { type1: 5, freq1: 180, q1: 0.71, freq5: 2500, gain5: -2, q5: 0.7 }],
      ['chorus', { rate: 0.6, depth: 0.003, delay: 0.02, voices: 2, spread: 1 }],
      ['stereo', { monoBelow: 200, width: 1.4, highWidth: 1.2 }],
      ['reverb', { size: 0.9, seconds: 5, predelay: 0.03, lowCut: 250, highCut: 7000 }, 0.35],
    ],
  },
} as const satisfies Record<string, Record<string, readonly Step[]>>;
export type ChainGroup = keyof typeof CHAINS;
export type ChainId = { [G in ChainGroup]: keyof (typeof CHAINS)[G] }[ChainGroup];

/** Los efectos de una cadena, cada uno en su ranura. */
export function chainEffects(id: ChainId): EffectState[] {
  const steps = Object.values(CHAINS).flatMap((all) => Object.entries(all)).find(([name]) => name === id)![1] as readonly Step[];
  return steps.map(([effect, params, mix], slot) => {
    const made = createEffect(effect);
    return { ...made, slot, mix: mix ?? 1, params: readParams(effect, params) };
  });
}
