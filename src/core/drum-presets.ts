/** Formas y filtros, por el número que tienen en `synth-spec.ts`. */
const [TRIANGLE, SQUARE] = [1, 2];
const [LOW, BAND, HIGH] = [0, 1, 2];
const [SOFT, , TUBE] = [0, 1, 2];
const HELD = 1;

/** Los presets de fábrica de la percusión, por clases. Lo que no dicen queda como de fábrica. Igualados por medida, como los demás. */
export const DRUM_PRESETS = {
  snares: {
    snare808: { output: -1.6, body: 0.7, freq: 180, ratio: 1.85, second: 0.5, sweep: 3, drop: 0.02, bodyDecay: 0.18, noise: 0.45, noiseFilter: HIGH, noiseFreq: 2200, noiseDecay: 0.2, click: 0.2, width: 0 },
    snare909: { output: -0.7, body: 0.7, shape: TRIANGLE, freq: 185, ratio: 1.55, second: 0.5, sweep: 12, drop: 0.035, bodyDecay: 0.17, noise: 0.7, noiseFilter: HIGH, noiseFreq: 1400, noiseDecay: 0.26, click: 0.3, tone: 12000, width: 0.2 },
    tight: { output: -2.4, body: 0.6, freq: 230, ratio: 1.6, second: 0.4, sweep: 10, drop: 0.015, bodyDecay: 0.09, noise: 0.8, noiseFilter: HIGH, noiseFreq: 2500, noiseDecay: 0.12, click: 0.4, drive: 6, driveShape: TUBE },
    trapSnare: { output: -6.4, body: 0.6, freq: 210, ratio: 1.5, second: 0.3, sweep: 16, drop: 0.03, bodyDecay: 0.14, noise: 0.8, noiseFilter: HIGH, noiseFreq: 3200, noiseDecay: 0.3, hits: 2, gap: 0.006, click: 0.35, drive: 8, width: 0.5 },
    fatSnare: { output: -9.6, body: 0.9, shape: TRIANGLE, freq: 160, ratio: 1.7, second: 0.4, sweep: 14, drop: 0.05, bodyDecay: 0.26, noise: 0.7, noiseFilter: BAND, noiseFreq: 3000, noiseDecay: 0.34, drive: 12, driveShape: TUBE, width: 0.6 },
    rim: { output: -2.1, body: 0.9, freq: 480, ratio: 3.4, second: 0.7, sweep: 6, drop: 0.004, bodyDecay: 0.035, noise: 0.25, noiseFilter: BAND, noiseFreq: 3500, noiseDecay: 0.02, click: 0.8, lowCut: 250, drive: 6, width: 0 },
    brush: { output: 2.1, body: 0.12, freq: 190, ratio: 1.7, second: 0.3, sweep: 3, drop: 0.02, bodyDecay: 0.06, noise: 0.9, noiseFilter: BAND, noiseFreq: 4200, noiseAttack: 0.008, noiseDecay: 0.2, click: 0.05, lowCut: 120, width: 0.2 },
  },
  claps: {
    palmas: { output: 9.8, body: 0.25, freq: 1150, ratio: 1.35, second: 0.6, sweep: 5, drop: 0.004, bodyDecay: 0.018, noise: 1, noiseFilter: BAND, noiseFreq: 2000, noiseResonance: 0.2, noiseDecay: 0.075, hits: 3, gap: 0.006, click: 0.1, lowCut: 700, width: 0.6 },
    clap808: { output: 9.9, body: 0, noise: 1, noiseFilter: BAND, noiseFreq: 1100, noiseResonance: 0.25, noiseDecay: 0.32, hits: 4, gap: 0.0105, click: 0, lowCut: 500, width: 0 },
    clap909: { output: 3.8, body: 0, noise: 1, noiseFilter: BAND, noiseFreq: 1500, noiseResonance: 0.15, noiseDecay: 0.24, hits: 4, gap: 0.009, click: 0, lowCut: 700, drive: 4, width: 0.3 },
    crowd: { output: 4.5, body: 0, noise: 1, noiseFilter: BAND, noiseFreq: 1700, noiseDecay: 0.45, hits: 7, gap: 0.013, click: 0, lowCut: 600, width: 1 },
    snap: { output: 7.8, body: 0.35, freq: 1700, ratio: 1.4, second: 0.5, sweep: 8, drop: 0.006, bodyDecay: 0.03, noise: 0.9, noiseFilter: BAND, noiseFreq: 2600, noiseResonance: 0.35, noiseDecay: 0.09, hits: 2, gap: 0.012, click: 0.2, lowCut: 900, width: 0.2 },
  },
  hats: {
    closed808: { output: 8.6, body: 0, noise: 0, metal: 1, metalFreq: 205, metalCut: 7500, metalDecay: 0.09, click: 0, lowCut: 4000 },
    open808: { output: 6.2, body: 0, noise: 0, metal: 1, metalFreq: 205, metalCut: 7000, metalDecay: 0.7, click: 0, lowCut: 4000 },
    closed909: { output: 3, body: 0, noise: 0.55, noiseFreq: 8000, noiseDecay: 0.08, metal: 0.7, metalFreq: 420, metalCut: 8500, metalDecay: 0.09, click: 0.1, lowCut: 5000, width: 0.1 },
    open909: { output: 0.9, body: 0, noise: 0.55, noiseFreq: 7500, noiseDecay: 0.5, metal: 0.7, metalFreq: 420, metalCut: 8000, metalDecay: 0.6, click: 0.1, lowCut: 5000, width: 0.2 },
    trapHat: { output: 7.5, body: 0, noise: 0.35, noiseFreq: 10000, noiseDecay: 0.03, metal: 1, metalFreq: 540, metalCut: 9500, metalDecay: 0.05, click: 0.2, lowCut: 6000, width: 0 },
    heldHat: { output: 0.4, body: 0, noise: 0.5, noiseFreq: 7500, noiseDecay: 1.2, metal: 0.8, metalFreq: 380, metalCut: 7500, metalDecay: 1.4, click: 0.1, lowCut: 4500, mode: HELD, release: 0.05, width: 0.3 },
  },
  cymbals: {
    crash: { output: -3.2, body: 0, noise: 0.8, noiseFreq: 4500, noiseDecay: 2.6, metal: 0.7, metalFreq: 330, metalCut: 4500, metalDecay: 2, click: 0.2, lowCut: 2500, width: 0.9 },
    ride: { output: 0.9, body: 0.12, freq: 2600, ratio: 1.41, second: 1, sweep: 0, bodyDecay: 0.6, noise: 0.3, noiseFreq: 7000, noiseDecay: 1, metal: 0.8, metalFreq: 480, metalCut: 5500, metalDecay: 1.8, click: 0.5, lowCut: 2000, width: 0.4 },
    splash: { output: -2.9, body: 0, noise: 0.9, noiseFreq: 6000, noiseDecay: 0.8, metal: 0.6, metalFreq: 560, metalCut: 6000, metalDecay: 0.6, click: 0.2, lowCut: 3500, width: 0.8 },
    reverse: { output: -3.4, body: 0, noise: 0.9, noiseFreq: 4500, noiseAttack: 0.5, noiseDecay: 0.12, metal: 0, click: 0, lowCut: 2500, width: 0.9 },
  },
  toms: {
    tom808: { output: -3.8, body: 1, freq: 105, ratio: 1.5, second: 0.1, sweep: 7, drop: 0.09, bodyDecay: 0.5, noise: 0.05, noiseFilter: LOW, noiseFreq: 900, noiseDecay: 0.2, click: 0.1, lowCut: 30, width: 0 },
    tom909: { output: -4.2, body: 1, shape: TRIANGLE, freq: 110, ratio: 1.5, second: 0.2, sweep: 14, drop: 0.08, bodyDecay: 0.42, noise: 0.18, noiseFilter: BAND, noiseFreq: 2200, noiseDecay: 0.05, click: 0.3, lowCut: 30, drive: 5, width: 0 },
    electroTom: { output: -6.8, body: 1, freq: 130, ratio: 1.02, second: 0.3, sweep: 26, drop: 0.35, bodyDecay: 0.7, noise: 0.3, noiseFilter: BAND, noiseFreq: 1800, noiseDecay: 0.3, click: 0.2, lowCut: 30, drive: 8, width: 0.3 },
    floorTom: { output: -3.9, body: 1, freq: 78, ratio: 1.6, second: 0.35, sweep: 6, drop: 0.12, bodyDecay: 0.8, noise: 0.15, noiseFilter: LOW, noiseFreq: 1800, noiseDecay: 0.12, click: 0.35, lowCut: 25, drive: 4, driveShape: TUBE, width: 0 },
  },
  // Con ruido y un pulso que cae: así se hacía la batería con un chip.
  chip: {
    chipKick: { output: -1.2, body: 1, shape: SQUARE, freq: 58, second: 0, sweep: 30, drop: 0.045, bodyDecay: 0.13, noise: 0, click: 0, lowCut: 30, width: 0 },
    chipSnare: { output: 1.5, body: 0.35, shape: SQUARE, freq: 190, second: 0, sweep: 12, drop: 0.02, bodyDecay: 0.05, noise: 1, noiseFilter: LOW, noiseFreq: 9000, noiseDecay: 0.13, click: 0, width: 0 },
    chipHat: { output: 0, body: 0, noise: 1, noiseFilter: HIGH, noiseFreq: 6500, noiseDecay: 0.03, click: 0, lowCut: 3000, width: 0 },
    chipOpen: { output: -3, body: 0, noise: 1, noiseFilter: HIGH, noiseFreq: 5500, noiseDecay: 0.16, click: 0, lowCut: 3000, width: 0 },
    chipBoom: { output: 0, body: 0, noise: 1, noiseFilter: LOW, noiseFreq: 1300, noiseDecay: 0.9, click: 0, lowCut: 30, drive: 6, width: 0 },
  },
  percussion: {
    cowbell: { output: -4.2, body: 1, shape: SQUARE, freq: 540, ratio: 1.48, second: 1, sweep: 0, bodyDecay: 0.32, noise: 0, click: 0.2, lowCut: 480, tone: 6000 },
    clave: { output: -3, body: 1, freq: 2500, second: 0, sweep: 0, bodyDecay: 0.06, noise: 0, click: 0.3, lowCut: 800 },
    conga: { output: -4.6, body: 1, freq: 210, ratio: 2.3, second: 0.15, sweep: 5, drop: 0.015, bodyDecay: 0.28, noise: 0.12, noiseFilter: BAND, noiseFreq: 1800, noiseDecay: 0.02, click: 0.35, lowCut: 100, width: 0 },
    woodblock: { output: -1.5, body: 1, freq: 880, ratio: 1.51, second: 0.6, sweep: 3, drop: 0.004, bodyDecay: 0.075, noise: 0, click: 0.5, lowCut: 400 },
    shaker: { output: 2.1, body: 0, noise: 1, noiseFilter: BAND, noiseFreq: 7500, noiseAttack: 0.025, noiseDecay: 0.1, click: 0, lowCut: 3000, width: 0.2 },
    tambourine: { output: 4.3, body: 0, noise: 0.5, noiseFreq: 8000, noiseDecay: 0.18, hits: 3, gap: 0.014, metal: 0.8, metalFreq: 830, metalCut: 8000, metalDecay: 0.22, click: 0, lowCut: 5000, width: 0.4 },
    bongo: { output: -2.8, body: 1, freq: 420, ratio: 1.9, second: 0.2, sweep: 4, drop: 0.008, bodyDecay: 0.12, noise: 0.15, noiseFilter: BAND, noiseFreq: 3000, noiseDecay: 0.015, click: 0.4, lowCut: 200, width: 0 },
    bongoLow: { output: -4, body: 1, freq: 300, ratio: 1.9, second: 0.2, sweep: 4, drop: 0.01, bodyDecay: 0.17, noise: 0.12, noiseFilter: BAND, noiseFreq: 2400, noiseDecay: 0.018, click: 0.35, lowCut: 150, width: 0 },
    congaSlap: { output: 1.8, body: 0.8, freq: 330, ratio: 2.6, second: 0.5, sweep: 8, drop: 0.006, bodyDecay: 0.07, noise: 0.7, noiseFilter: BAND, noiseFreq: 2600, noiseResonance: 0.2, noiseDecay: 0.05, click: 0.6, lowCut: 180, width: 0 },
    timbale: { output: -4, body: 1, freq: 340, ratio: 2.15, second: 0.6, sweep: 3, drop: 0.01, bodyDecay: 0.32, noise: 0.25, noiseFilter: BAND, noiseFreq: 4500, noiseDecay: 0.03, metal: 0.25, metalFreq: 620, metalCut: 3000, metalDecay: 0.2, click: 0.6, lowCut: 200, width: 0.1 },
    cajon: { output: -1.5, body: 1, freq: 78, ratio: 2.3, second: 0.3, sweep: 9, drop: 0.018, bodyDecay: 0.17, noise: 0.3, noiseFilter: BAND, noiseFreq: 900, noiseDecay: 0.04, click: 0.3, lowCut: 40, width: 0 },
    cajonSlap: { output: 2.6, body: 0.6, freq: 240, ratio: 1.9, second: 0.4, sweep: 6, drop: 0.008, bodyDecay: 0.07, noise: 0.85, noiseFilter: BAND, noiseFreq: 2700, noiseDecay: 0.1, hits: 2, gap: 0.004, click: 0.5, lowCut: 150, width: 0.1 },
    surdo: { output: -4, body: 1, freq: 62, ratio: 1.5, second: 0.15, sweep: 4, drop: 0.05, bodyDecay: 0.9, noise: 0.12, noiseFilter: LOW, noiseFreq: 500, noiseDecay: 0.08, click: 0.2, lowCut: 25, width: 0 },
    agogo: { output: -3.7, body: 1, shape: TRIANGLE, freq: 900, ratio: 1.52, second: 0.8, sweep: 0, bodyDecay: 0.35, noise: 0, click: 0.25, lowCut: 600, width: 0 },
    triangle: { output: -7.2, body: 0.6, freq: 3950, ratio: 1.63, second: 0.8, sweep: 0, bodyDecay: 1.8, noise: 0, metal: 0.35, metalFreq: 1500, metalCut: 6000, metalDecay: 1.4, click: 0.15, lowCut: 2500, width: 0.1 },
    maracas: { output: 3.2, body: 0, noise: 1, noiseFreq: 7500, noiseAttack: 0.004, noiseDecay: 0.035, click: 0, lowCut: 4500, width: 0.1 },
    guiro: { output: 8.2, body: 0, noise: 1, noiseFilter: BAND, noiseFreq: 3600, noiseResonance: 0.35, noiseAttack: 0.002, noiseDecay: 0.06, hits: 8, gap: 0.017, click: 0, lowCut: 1500, width: 0.1 },
    zap: { output: -6.3, body: 1, freq: 90, second: 0, sweep: 60, drop: 0.09, bodyDecay: 0.2, noise: 0, click: 0, lowCut: 60, drive: 6, driveShape: SOFT },
    glitch: { output: -3.1, body: 0.6, shape: SQUARE, freq: 700, ratio: 2.37, second: 1, sweep: 40, drop: 0.02, bodyDecay: 0.05, noise: 0.7, noiseFilter: BAND, noiseFreq: 5000, noiseResonance: 0.7, noiseDecay: 0.03, hits: 5, gap: 0.021, click: 0.6, lowCut: 200, drive: 10, width: 1 },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
