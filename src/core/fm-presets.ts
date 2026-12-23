type Values = Record<string, number>;
/** Un operador: proporción, nivel, envolvente (ataque, caída, sostén, soltar) y lo que se salga de lo corriente. */
const op = (n: number, ratio: number, level: number, [attack, decay, sustain, release]: readonly [number, number, number, number], { fine = 0, velocity = n === 1 ? 1 : 0.5 } = {}): Values => ({
  [`ratio${n}`]: ratio, [`level${n}`]: level, [`fine${n}`]: fine, [`velocity${n}`]: velocity,
  [`op${n}Attack`]: attack, [`op${n}Decay`]: decay, [`op${n}Sustain`]: sustain, [`op${n}Release`]: release,
});
// Los algoritmos, por lo que hacen: la cadena entera, dos al segundo, dos ramas al primero, dos parejas, uno para tres, una pareja y dos sueltos, y todos sueltos.
const [CHAIN, FORK, BRANCH, , PAIRS, ONE_FOR_ALL, PAIR, FREE] = [0, 1, 2, 3, 4, 5, 6, 7];
const [MONO] = [1];
const LOUD = { velocity: 1 };

/** Los presets de fábrica del FM, por categorías. Lo que no dicen queda como de fábrica. Igualados por medida, como los demás. */
export const FM_PRESETS = {
  keys: {
    tines: { output: -8.9, algorithm: PAIRS, ...op(1, 1, 0.9, [0.001, 3, 0, 0.25]), ...op(2, 14, 0.2, [0.001, 0.35, 0, 0.1], LOUD), ...op(3, 1, 0.7, [0.001, 3.5, 0, 0.25], { fine: 3, velocity: 1 }), ...op(4, 1, 0.33, [0.001, 1.6, 0, 0.2], LOUD), lfoRate: 4.5, lfoFade: 0, lfoLevel: 0.12 },
    ballad: { output: -7.4, algorithm: PAIRS, voices: 2, detune: 7, spread: 0.9, ...op(1, 1, 0.9, [0.002, 5, 0, 0.5]), ...op(2, 14, 0.14, [0.001, 0.5, 0, 0.2], LOUD), ...op(3, 1, 0.7, [0.002, 5, 0, 0.5], LOUD), ...op(4, 1, 0.24, [0.002, 3, 0, 0.4], LOUD) },
    reeds: { output: -4.9, algorithm: PAIRS, feedback: 0.25, ...op(1, 1, 0.9, [0.001, 2, 0, 0.12]), ...op(2, 1, 0.4, [0.001, 0.8, 0.3, 0.1], LOUD), ...op(3, 1, 0.5, [0.001, 1.5, 0, 0.12], LOUD), ...op(4, 4, 0.3, [0.001, 0.3, 0, 0.1], LOUD), lfoRate: 5.5, lfoFade: 0, lfoLevel: 0.25 },
    clavinet: { output: -4.9, algorithm: BRANCH, feedback: 0.5, ...op(1, 1, 0.9, [0.001, 0.9, 0, 0.05]), ...op(2, 3, 0.36, [0.001, 0.5, 0, 0.05], LOUD), ...op(3, 5, 0.24, [0.001, 0.4, 0, 0.05]), ...op(4, 1, 0.35, [0.001, 0.2, 0, 0.05]) },
    harpsichord: { output: -7.1, algorithm: PAIRS, feedback: 0.7, ...op(1, 1, 0.8, [0.001, 1.6, 0, 0.12]), ...op(2, 3, 0.45, [0.001, 1.2, 0.2, 0.1]), ...op(3, 2, 0.6, [0.001, 1.2, 0, 0.12]), ...op(4, 5, 0.42, [0.001, 0.8, 0.2, 0.1]) },
    organ: { output: -8.1, algorithm: FREE, feedback: 0.3, tracking: 0, ...op(1, 0.5, 0.6, [0.004, 1, 1, 0.05]), ...op(2, 1, 0.75, [0.004, 1, 1, 0.05], LOUD), ...op(3, 1.5, 0.5, [0.004, 1, 1, 0.05], { fine: 2, velocity: 1 }), ...op(4, 4, 0.22, [0.004, 1, 1, 0.05], LOUD), lfoRate: 6.4, lfoFade: 0, lfoPitch: 0.08, lfoLevel: 0.15 },
    jazzOrgan: { output: -8.5, algorithm: FREE, tracking: 0, ...op(1, 0.5, 0.7, [0.002, 1, 1, 0.04]), ...op(2, 1, 0.7, [0.002, 1, 1, 0.04], LOUD), ...op(3, 1.5, 0.4, [0.002, 1, 1, 0.04], { fine: 2, velocity: 1 }), ...op(4, 3, 0.55, [0.001, 0.25, 0, 0.04], LOUD) },
  },
  bells: {
    tubular: { output: -7.5, algorithm: PAIRS, ...op(1, 1, 0.8, [0.001, 7, 0, 3]), ...op(2, 3.5, 0.44, [0.001, 6, 0, 3]), ...op(3, 1, 0.6, [0.001, 5, 0, 3], { fine: 5, velocity: 1 }), ...op(4, 3.5, 0.36, [0.001, 3, 0, 2], { fine: 12 }) },
    crystal: { output: -2.9, algorithm: PAIRS, voices: 2, detune: 5, spread: 1, ...op(1, 2, 0.8, [0.001, 3.5, 0, 2]), ...op(2, 7, 0.26, [0.001, 1.5, 0, 1]), ...op(3, 5, 0.3, [0.001, 2, 0, 1.5], LOUD), ...op(4, 11, 0.22, [0.001, 0.8, 0, 0.5]) },
    musicBox: { output: -5, algorithm: PAIR, ...op(1, 2, 0.8, [0.001, 1.8, 0, 1]), ...op(2, 6.25, 0.2, [0.001, 0.5, 0, 0.4], LOUD), ...op(3, 4, 0.35, [0.001, 0.9, 0, 0.6], LOUD), ...op(4, 13, 0.3, [0.001, 0.12, 0, 0.1]) },
    vibraphone: { output: -6.1, algorithm: PAIR, ...op(1, 1, 0.9, [0.001, 5, 0, 0.8]), ...op(2, 4, 0.22, [0.001, 0.9, 0, 0.4], LOUD), ...op(3, 1, 0.3, [0.001, 0.3, 0, 0.2], LOUD), ...op(4, 10, 0.25, [0.001, 0.06, 0, 0.05]), lfoRate: 5.2, lfoFade: 0.1, lfoLevel: 0.45 },
    marimba: { output: -5.4, algorithm: PAIR, ...op(1, 1, 1, [0.001, 0.8, 0, 0.4]), ...op(2, 4, 0.25, [0.001, 0.18, 0, 0.1], LOUD), ...op(3, 1, 0.3, [0.001, 0.12, 0, 0.1], LOUD), ...op(4, 7, 0.3, [0.001, 0.03, 0, 0.03]) },
    kalimba: { output: -5.1, algorithm: PAIRS, ...op(1, 1, 0.9, [0.001, 1.5, 0, 0.6]), ...op(2, 5, 0.25, [0.001, 0.12, 0, 0.1]), ...op(3, 6, 0.12, [0.001, 0.4, 0, 0.2], { fine: -40, velocity: 1 }), ...op(4, 1, 0.3, [0.001, 0.1, 0, 0.1]) },
    gong: { output: -6.4, algorithm: CHAIN, feedback: 0.4, tracking: 0, ...op(1, 0.5, 0.9, [0.004, 9, 0, 5]), ...op(2, 1.5, 0.42, [0.3, 7, 0, 5], { fine: -104 }), ...op(3, 2.75, 0.3, [0.05, 5, 0, 4], { fine: 30 }), ...op(4, 0.75, 0.3, [0.01, 6, 0, 4], { fine: 60 }) },
  },
  basses: {
    solid: { output: -2, algorithm: CHAIN, mono: MONO, feedback: 0.3, ...op(1, 0.5, 1, [0.001, 1.2, 0.5, 0.08]), ...op(2, 0.5, 0.42, [0.001, 0.35, 0.25, 0.08]), ...op(3, 1, 0.3, [0.001, 0.12, 0, 0.05]), ...op(4, 1, 0.3, [0.001, 0.08, 0, 0.05]) },
    house: { output: -2.7, algorithm: FORK, mono: MONO, feedback: 0.6, ...op(1, 0.5, 1, [0.001, 0.6, 0.3, 0.06]), ...op(2, 1, 0.5, [0.001, 0.25, 0.15, 0.05]), ...op(3, 0.5, 0.35, [0.001, 0.4, 0, 0.05]), ...op(4, 3, 0.3, [0.001, 0.06, 0, 0.05]) },
    slap: { output: -1.7, algorithm: BRANCH, mono: MONO, feedback: 0.4, ...op(1, 0.5, 1, [0.001, 1.6, 0, 0.06]), ...op(2, 0.5, 0.4, [0.001, 0.5, 0.2, 0.05], LOUD), ...op(3, 2.5, 0.42, [0.001, 0.09, 0, 0.05], LOUD), ...op(4, 7, 0.4, [0.001, 0.03, 0, 0.03]) },
    rubber: { output: -4.8, algorithm: PAIRS, mono: MONO, glide: 0.06, ...op(1, 0.5, 1, [0.001, 0.9, 0.2, 0.08]), ...op(2, 1, 0.5, [0.03, 0.2, 0, 0.05]), ...op(3, 0.5, 0.4, [0.001, 0.5, 0, 0.05], LOUD), ...op(4, 1.5, 0.3, [0.001, 0.15, 0, 0.05]) },
    growl: { output: -3.7, algorithm: CHAIN, mono: MONO, feedback: 0.7, tracking: 0, ...op(1, 0.5, 1, [0.002, 1, 1, 0.08]), ...op(2, 0.5, 0.55, [0.002, 1, 1, 0.08]), ...op(3, 1, 0.34, [0.002, 1, 1, 0.08]), ...op(4, 2, 0.3, [0.002, 1, 1, 0.08]), lfoRate: 4, lfoFade: 0, lfoTone: 0.95 },
  },
  winds: {
    brass: { output: -5.9, algorithm: PAIRS, voices: 2, detune: 9, spread: 0.7, feedback: 0.35, ...op(1, 1, 0.8, [0.04, 0.4, 0.85, 0.12]), ...op(2, 1, 0.5, [0.07, 0.3, 0.75, 0.12], LOUD), ...op(3, 1, 0.6, [0.05, 0.4, 0.85, 0.12], { fine: 4, velocity: 1 }), ...op(4, 1, 0.45, [0.09, 0.4, 0.7, 0.12], LOUD) },
    trumpet: { output: -2.9, algorithm: BRANCH, mono: MONO, glide: 0.03, feedback: 0.3, ...op(1, 1, 0.9, [0.03, 0.3, 0.85, 0.08]), ...op(2, 1, 0.52, [0.05, 0.2, 0.8, 0.08], LOUD), ...op(3, 3, 0.2, [0.06, 0.3, 0.6, 0.08]), ...op(4, 1, 0.25, [0.02, 0.1, 0.5, 0.08]), lfoRate: 5.2, lfoFade: 0.6, lfoPitch: 0.15 },
    flute: { output: -2.6, algorithm: PAIRS, mono: MONO, glide: 0.03, feedback: 0.8, ...op(1, 1, 0.9, [0.06, 0.3, 0.9, 0.1]), ...op(2, 1, 0.17, [0.05, 0.3, 0.7, 0.1]), ...op(3, 2, 0.12, [0.03, 0.15, 0.4, 0.08], LOUD), ...op(4, 9.75, 0.35, [0.02, 0.12, 0.2, 0.05]), lfoRate: 5, lfoFade: 0.5, lfoPitch: 0.12, lfoLevel: 0.15 },
    clarinet: { output: -4.7, algorithm: PAIRS, mono: MONO, glide: 0.03, ...op(1, 1, 0.9, [0.04, 0.3, 0.9, 0.08]), ...op(2, 2, 0.32, [0.05, 0.3, 0.85, 0.08], LOUD), ...op(3, 3, 0.1, [0.05, 0.3, 0.8, 0.08], LOUD), ...op(4, 2, 0.25, [0.05, 0.3, 0.7, 0.08]), lfoRate: 5, lfoFade: 0.8, lfoPitch: 0.08 },
  },
  leads: {
    digital: { output: -1.7, algorithm: PAIRS, mono: MONO, glide: 0.05, voices: 2, detune: 8, spread: 0.7, feedback: 0.6, ...op(1, 1, 0.9, [0.002, 0.5, 0.8, 0.15]), ...op(2, 2, 0.4, [0.002, 0.6, 0.6, 0.15]), ...op(3, 1, 0.5, [0.002, 0.5, 0.8, 0.15], LOUD), ...op(4, 1, 0.5, [0.002, 0.6, 0.7, 0.15]), lfoRate: 5.5, lfoFade: 0.5, lfoPitch: 0.15 },
    talking: { output: -3.3, algorithm: FORK, mono: MONO, glide: 0.08, feedback: 0.4, tracking: 0.2, ...op(1, 1, 1, [0.004, 0.5, 0.9, 0.12]), ...op(2, 1, 0.5, [0.06, 0.4, 0.6, 0.12]), ...op(3, 3, 0.3, [0.1, 0.5, 0.5, 0.12]), ...op(4, 0.5, 0.25, [0.01, 0.5, 0.8, 0.12]), lfoRate: 2.5, lfoFade: 0, lfoTone: 0.7 },
  },
  pads: {
    glassPad: { output: -5.4, algorithm: PAIRS, voices: 3, detune: 10, spread: 1, ...op(1, 1, 0.8, [0.6, 3, 0.8, 1.5]), ...op(2, 4, 0.2, [1.2, 4, 0.4, 1.5]), ...op(3, 2, 0.45, [0.9, 3, 0.7, 1.8], LOUD), ...op(4, 3, 0.22, [0.05, 3, 0.2, 1]), lfoRate: 0.3, lfoFade: 1, lfoTone: 0.4 },
    warm: { output: -4.9, algorithm: PAIRS, voices: 4, detune: 14, spread: 1, feedback: 0.4, ...op(1, 1, 0.8, [0.5, 2, 0.85, 1.2]), ...op(2, 1, 0.32, [0.9, 3, 0.7, 1.2]), ...op(3, 0.5, 0.5, [0.6, 2, 0.85, 1.4], LOUD), ...op(4, 1, 0.3, [1, 3, 0.7, 1.2]) },
    motion: { output: -4.3, algorithm: CHAIN, voices: 3, detune: 12, spread: 1, feedback: 0.3, ...op(1, 1, 0.8, [0.8, 3, 0.9, 2]), ...op(2, 1, 0.4, [3, 5, 0.5, 2]), ...op(3, 2, 0.32, [5, 6, 0.3, 2]), ...op(4, 7, 0.2, [2, 3, 0.2, 2]), lfoRate: 0.15, lfoFade: 0, lfoTone: 0.6 },
  },
  effects: {
    ringing: { output: -2.3, algorithm: ONE_FOR_ALL, tracking: 0, feedback: 0.9, ...op(1, 1, 0.7, [0.001, 2, 0, 1]), ...op(2, 2.75, 0.5, [0.001, 1.5, 0, 1], { fine: 60, velocity: 1 }), ...op(3, 5.5, 0.4, [0.001, 1, 0, 1], { fine: -80, velocity: 1 }), ...op(4, 1.5, 0.55, [0.001, 0.8, 0, 0.5], { fine: -104 }) },
    computer: { output: -4.8, algorithm: CHAIN, mono: MONO, tracking: 0, ...op(1, 1, 0.9, [0.002, 1, 1, 0.05]), ...op(2, 2, 0.4, [0.002, 1, 1, 0.05]), ...op(3, 0.25, 0.8, [0.002, 1, 1, 0.05]), ...op(4, 0.25, 0.6, [0.002, 1, 1, 0.05]), lfoRate: 7, lfoFade: 0, lfoPitch: 7 },
  },
} as const satisfies Record<string, Record<string, Values>>;
