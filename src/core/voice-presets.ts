const [POLY] = [0];

/**
 * Los presets de fábrica de la voz, por categorías. Lo que no dicen queda como de fábrica. El tamaño, en semitonos: por
 * debajo de cero, quien canta es más grande. Igualados por medida, como los demás.
 */
export const VOICE_PRESETS = {
  voices: {
    pop: { output: -4.9, size: 1.5, tone: 4500, breath: 0.1, vibrato: 0.2, vibratoDelay: 0.35 },
    ballad: { output: -3.4, size: 2, tone: 2800, breath: 0.28, vibrato: 0.25, vibratoDelay: 0.4, scoop: 1, human: 0.45, attack: 0.05, release: 0.15 },
    soprano: { output: -3.8, size: 3, tone: 5500, breath: 0.05, vibrato: 0.55, vibratoRate: 6, vibratoDelay: 0.12, scoop: 0.3, attack: 0.05, release: 0.12 },
    tenor: { output: -6.5, size: -1, tone: 5000, breath: 0.03, vibrato: 0.5, vibratoRate: 5.6, vibratoDelay: 0.15, attack: 0.04 },
    baritone: { output: -4, size: -2.5, tone: 3000, breath: 0.08, vibrato: 0.2 },
    deep: { output: -4.5, size: -4.5, tone: 2200, breath: 0.1, vibrato: 0.12, scoop: 0.8 },
    child: { output: -6.9, size: 5, tone: 5000, breath: 0.12, vibrato: 0.05, human: 0.6 },
    rock: { output: -6.5, size: -0.5, tone: 7500, breath: 0.2, growl: 0.45, vibrato: 0.3, scoop: 1.5, human: 0.5 },
    flamenco: { output: -7.7, size: -0.5, tone: 6500, breath: 0.18, growl: 0.2, vibrato: 0.6, vibratoRate: 6.5, vibratoDelay: 0.1, scoop: 1.8, glide: 0.12, human: 0.6 },
    tuned: { output: -6.9, size: 1, tone: 6000, breath: 0.06, vibrato: 0, glide: 0, scoop: 0, human: 0 },
    jazz: { output: -8.2, size: 0.5, tone: 2600, breath: 0.22, vibrato: 0.35, vibratoRate: 4.8, vibratoDelay: 0.5, scoop: 1.4, glide: 0.09, human: 0.55 },
    radio: { output: -4.7, size: -1.5, tone: 7000, breath: 0.08, vibrato: 0.05, scoop: 0.2, human: 0.3, attack: 0.01 },
    diva: { output: -2.9, size: 2.5, tone: 7000, breath: 0.08, growl: 0.12, vibrato: 0.45, vibratoRate: 5.8, vibratoDelay: 0.25, scoop: 1.2, human: 0.4 },
  },
  choirs: {
    choir: { output: -8.2, mono: POLY, tone: 3000, breath: 0.12, choir: 5, detune: 16, spread: 0.8, attack: 0.09, release: 0.3, vibrato: 0.2 },
    monks: { output: -3.7, mono: POLY, size: -4, tone: 1800, breath: 0.1, choir: 5, detune: 12, spread: 0.7, attack: 0.12, release: 0.5, vibrato: 0.05 },
    angels: { output: -3.1, mono: POLY, size: 4, tone: 3500, breath: 0.35, choir: 6, detune: 18, spread: 1, attack: 0.25, release: 0.8, vibrato: 0.3 },
    kids: { output: -3, mono: POLY, size: 6, tone: 4500, breath: 0.15, choir: 6, detune: 24, spread: 0.9, attack: 0.05, release: 0.2, vibrato: 0, human: 0.8 },
    double: { output: -1.8, size: 1.5, tone: 4500, breath: 0.1, choir: 2, detune: 14, spread: 0.8 },
    gospel: { output: -7.6, mono: POLY, size: 0, tone: 5000, breath: 0.12, growl: 0.1, choir: 6, detune: 20, spread: 1, attack: 0.04, release: 0.25, vibrato: 0.35, scoop: 1 },
  },
  effects: {
    whisper: { output: 5.9, size: 1, voicing: 0, breath: 0.6, tone: 6000, vibrato: 0, scoop: 0 },
    robot: { output: -3.5, tone: 9000, breath: 0, vibrato: 0, glide: 0, scoop: 0, human: 0, choir: 2, detune: 0, attack: 0.002, release: 0.01, slow: 0.7 },
    monster: { output: -0.5, size: -10, tone: 3500, breath: 0.3, growl: 1, vibrato: 0.1, scoop: 2, human: 0.8, slow: 1.4 },
    squirrel: { output: -3.1, size: 11, tone: 8000, breath: 0.05, vibrato: 0.1, slow: 0.6 },
    ghost: { output: 2.3, size: 2, voicing: 0.35, breath: 0.7, tone: 2500, vibrato: 1.2, vibratoRate: 3.5, vibratoDelay: 0, glide: 0.5, scoop: 4, attack: 0.3, release: 1 },
    synthVoice: { output: -7.6, tone: 9000, breath: 0.02, vibrato: 0, glide: 0.05, scoop: 0, human: 0, choir: 3, detune: 12, spread: 0.8, attack: 0.004, release: 0.08 },
  },
} as const satisfies Record<string, Record<string, Record<string, number>>>;
