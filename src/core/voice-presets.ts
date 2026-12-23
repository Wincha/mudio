const [POLY] = [0];

/**
 * Los presets de fábrica de la voz, por categorías. Lo que no dicen queda como de fábrica. Lo que más cambia una voz: el
 * tamaño, en semitonos (por debajo de cero, quien canta es más grande), lo que aprieta (`tension`), el brillo de cantante
 * (`ring`), la nariz y el aire. Igualados por medida, como los demás.
 */
export const VOICE_PRESETS = {
  voices: {
    pop: { output: 3.1, size: 2.5, tone: 9000, tension: 0.5, ring: 0.15, breath: 0.15, vibrato: 0.2, vibratoDelay: 0.35 },
    ballad: { output: 4.7, size: 3, tone: 5000, tension: 0.2, ring: 0, breath: 0.45, vibrato: 0.25, vibratoDelay: 0.4, scoop: 1, human: 0.45, attack: 0.05, release: 0.15 },
    soprano: { output: 5.1, size: 4, tone: 9000, tension: 0.35, ring: 0.9, breath: 0.03, vibrato: 0.6, vibratoRate: 6, vibratoDelay: 0.1, scoop: 0.3, attack: 0.05, release: 0.12 },
    tenor: { output: 3.8, size: -1, tone: 11000, tension: 0.75, ring: 1, breath: 0.02, vibrato: 0.55, vibratoRate: 5.6, vibratoDelay: 0.12, attack: 0.04 },
    baritone: { output: 3.5, size: -3, tone: 5500, tension: 0.4, ring: 0.45, breath: 0.08, vibrato: 0.25 },
    deep: { output: 0.6, size: -5.5, tone: 3200, tension: 0.3, ring: 0, breath: 0.2, vibrato: 0.1, scoop: 0.8 },
    child: { output: 6.5, size: 6.5, tone: 10000, tension: 0.4, ring: 0, nasal: 0.15, breath: 0.2, vibrato: 0, human: 0.7 },
    rock: { output: 3.9, size: -2.5, tone: 12000, tension: 0.95, ring: 0.5, breath: 0.3, growl: 0.9, vibrato: 0.3, scoop: 1.5, human: 0.6 },
    flamenco: { output: 5.2, size: 0, tone: 8000, tension: 0.9, ring: 0.2, nasal: 0.45, breath: 0.25, growl: 0.25, vibrato: 0.6, vibratoRate: 6.5, vibratoDelay: 0.1, scoop: 1.8, glide: 0.12, human: 0.6 },
    tuned: { output: 7.4, size: -0.5, tone: 12000, tension: 0.45, ring: 0.6, nasal: 0.4, breath: 0.05, vibrato: 0, glide: 0, scoop: 0, human: 0 },
    jazz: { output: 9, size: -1.5, tone: 3000, tension: 0.1, ring: 0, breath: 0.35, vibrato: 0.35, vibratoRate: 4.8, vibratoDelay: 0.5, scoop: 1.4, glide: 0.09, human: 0.55 },
    radio: { output: 2.5, size: -2.5, tone: 12000, tension: 0.6, ring: 0.7, nasal: 0, breath: 0.05, vibrato: 0.05, scoop: 0.2, human: 0.3, attack: 0.01 },
    diva: { output: 1.2, size: 3.5, tone: 12000, tension: 0.95, ring: 0.35, breath: 0.08, growl: 0.15, vibrato: 0.5, vibratoRate: 5.8, vibratoDelay: 0.25, scoop: 1.2, human: 0.4 },
    country: { output: 7.8, size: 0.5, tone: 7000, tension: 0.65, ring: 0.1, nasal: 0.9, breath: 0.06, vibrato: 0.12, scoop: 2, glide: 0.1, human: 0.5 },
  },
  choirs: {
    choir: { output: 4.2, mono: POLY, size: 1, tone: 5000, tension: 0.3, ring: 0.3, breath: 0.15, choir: 5, detune: 16, spread: 0.8, attack: 0.09, release: 0.3, vibrato: 0.2 },
    monks: { output: -2.2, mono: POLY, size: -5, tone: 2600, tension: 0.45, ring: 0.7, breath: 0.08, choir: 5, detune: 12, spread: 0.7, attack: 0.12, release: 0.5, vibrato: 0.05 },
    angels: { output: 8.2, mono: POLY, size: 4, tone: 6000, tension: 0.05, ring: 0, breath: 0.7, choir: 6, detune: 18, spread: 1, attack: 0.25, release: 0.8, vibrato: 0.3 },
    kids: { output: 8.1, mono: POLY, size: 7, tone: 9000, tension: 0.5, ring: 0, nasal: 0.25, breath: 0.2, choir: 6, detune: 24, spread: 0.9, attack: 0.05, release: 0.2, vibrato: 0, human: 0.8 },
    double: { output: 5.3, size: 1.5, tone: 9000, tension: 0.5, ring: 0.15, breath: 0.25, choir: 2, detune: 14, spread: 0.8 },
    gospel: { output: 1.2, mono: POLY, size: 1, tone: 11000, tension: 0.9, ring: 0.4, breath: 0.15, growl: 0.2, choir: 6, detune: 20, spread: 1, attack: 0.04, release: 0.25, vibrato: 0.4, scoop: 1 },
  },
  effects: {
    whisper: { output: 12, size: 1, voicing: 0, breath: 0.6, tone: 9000, vibrato: 0, scoop: 0 },
    robot: { output: 6.2, tone: 12000, tension: 1, ring: 1, breath: 0, vibrato: 0, glide: 0, scoop: 0, human: 0, choir: 2, detune: 0, attack: 0.002, release: 0.01, slow: 0.7 },
    monster: { output: 2.3, size: -10, tone: 6000, tension: 0.8, breath: 0.4, growl: 1, vibrato: 0.1, scoop: 2, human: 0.8, slow: 1.4 },
    squirrel: { output: 5, size: 11, tone: 12000, tension: 0.6, breath: 0.05, vibrato: 0.1, slow: 0.6 },
    ghost: { output: 10.2, size: 2, voicing: 0.35, breath: 0.8, tone: 3000, tension: 0, vibrato: 1.2, vibratoRate: 3.5, vibratoDelay: 0, glide: 0.5, scoop: 4, attack: 0.3, release: 1 },
    synthVoice: { output: 6.8, size: -1.5, tone: 7000, tension: 1, nasal: 0.5, breath: 0, vibrato: 0, glide: 0.05, scoop: 0, human: 0, choir: 3, detune: 12, spread: 0.8, attack: 0.004, release: 0.08 },
  },
} as const satisfies Record<string, Record<string, Record<string, number>>>;
