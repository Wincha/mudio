/** Formas y modos, por el número que tienen en `synth-spec.ts`. */
const [TRIANGLE, SQUARE] = [1, 2];
const [SOFT, HARD, TUBE, FOLD] = [0, 1, 2, 3];

/** Los presets de fábrica del bombo, por estilos. Lo que no dicen queda como de fábrica. */
export const KICK_PRESETS = {
  house: {
    house: { freq: 50, sweep: 30, drop: 0.1, curve: 0.4, hold: 0.05, decay: 0.3, click: 0.25, clickFreq: 3500, drive1: 6, output: -0.5 },
    deep: { freq: 47, sweep: 20, drop: 0.07, curve: 0.3, hold: 0.04, decay: 0.45, click: 0.06, clickFreq: 1500, noise: 0.02, drive1: 4, tone: 2500 },
    tech: { freq: 53, sweep: 42, drop: 0.09, curve: 0.5, hold: 0.04, decay: 0.24, click: 0.4, clickFreq: 4500, noise: 0.15, noiseFreq: 8000, boost1: -4, boostFreq1: 250, drive1: 9, output: -1.5 },
  },
  techno: {
    direct: { freq: 48, sweep: 40, drop: 0.12, curve: 0.5, hold: 0.06, decay: 0.33, click: 0.3, drive1: 12, driveShape1: TUBE, output: -2.5 },
    minimal: { freq: 55, sweep: 24, drop: 0.05, curve: 0.3, hold: 0.02, decay: 0.2, click: 0.35, clickFreq: 2500, clickTime: 0.003, noise: 0.03, drive1: 5 },
    warehouse: { freq: 45, sweep: 36, drop: 0.16, curve: 0.45, hold: 0.08, decay: 0.5, click: 0.2, boost1: 5, boostFreq1: 110, drive1: 18, tone: 5000, output: -3.5 },
    hardTechno: { freq: 49, sweep: 48, drop: 0.14, curve: 0.5, hold: 0.06, decay: 0.3, tail: 0.25, length: 0.36, click: 0.5, boost1: 6, boostFreq1: 180, drive1: 24, driveShape1: HARD, boost2: 3, boostFreq2: 1800, drive2: 6, sub: 0.2, lowCut: 30, tone: 11000, output: -6 },
  },
  makina: {
    makina: { freq: 54, sweep: 44, drop: 0.11, curve: 0.5, hold: 0.07, decay: 0.28, click: 0.55, clickFreq: 2800, clickTime: 0.008, noise: 0.15, boost1: 4, boostFreq1: 220, drive1: 14, driveShape1: HARD, lowCut: 30, output: -4.5 },
    makinaHard: { freq: 52, sweep: 52, drop: 0.15, curve: 0.5, hold: 0.07, decay: 0.3, tail: 0.2, length: 0.34, click: 0.7, clickFreq: 2400, clickTime: 0.01, boost1: 8, boostFreq1: 240, drive1: 24, driveShape1: HARD, sub: 0.15, lowCut: 35, tone: 10000, output: -6 },
    newstyle: { freq: 49, sweep: 38, drop: 0.18, curve: 0.35, hold: 0.08, decay: 0.35, tail: 0.4, length: 0.37, click: 0.45, clickFreq: 2000, boost1: 6, boostFreq1: 160, drive1: 22, driveShape1: TUBE, sub: 0.25, lowCut: 32, tone: 8000, output: -5.5 },
  },
  hardcore: {
    oldschool: { freq: 50, sweep: 44, drop: 0.2, curve: 0.4, hold: 0.04, decay: 0.3, tail: 0.15, length: 0.36, click: 0.5, clickFreq: 2500, noise: 0.25, boost1: 6, boostFreq1: 300, drive1: 30, driveShape1: HARD, lowCut: 35, tone: 7000, output: -5.5 },
    gabber: { freq: 52, sweep: 50, drop: 0.28, curve: 0.45, hold: 0.05, decay: 0.3, tail: 0.3, length: 0.32, click: 0.6, clickFreq: 2200, boost1: 10, boostFreq1: 350, drive1: 34, driveShape1: HARD, boost2: 5, boostFreq2: 1500, drive2: 8, lowCut: 40, tone: 8000, output: -6.5 },
    millennium: { freq: 46, sweep: 40, drop: 0.24, curve: 0.5, shape: TRIANGLE, hold: 0.07, decay: 0.4, tail: 0.55, length: 0.34, release: 0.06, click: 0.5, clickFreq: 1800, clickTime: 0.012, boost1: 9, boostFreq1: 140, drive1: 26, driveShape1: SOFT, boost2: -6, boostFreq2: 450, drive2: 8, sub: 0.3, lowCut: 32, tone: 6000, output: -4 },
    frenchcore: { freq: 55, sweep: 46, drop: 0.12, curve: 0.45, hold: 0.06, decay: 0.2, tail: 0.5, length: 0.24, release: 0.03, click: 0.7, clickFreq: 2600, clickTime: 0.01, boost1: 8, boostFreq1: 200, drive1: 28, driveShape1: HARD, boost2: 4, boostFreq2: 900, drive2: 6, sub: 0.2, lowCut: 40, tone: 10000, output: -6.5 },
    terror: { freq: 58, sweep: 54, drop: 0.2, curve: 0.35, hold: 0.04, decay: 0.15, tail: 0.6, length: 0.2, release: 0.02, click: 0.8, clickFreq: 3000, noise: 0.35, boost1: 12, boostFreq1: 500, drive1: 40, driveShape1: HARD, boost2: 8, boostFreq2: 2200, drive2: 12, driveShape2: HARD, lowCut: 50, output: -7.5 },
  },
  uptempo: {
    uptempoToc: { freq: 55, sweep: 60, drop: 0.07, curve: 0.5, hold: 0.04, decay: 0.12, tail: 0.5, length: 0.22, release: 0.02, click: 0.9, clickFreq: 1400, clickTime: 0.02, boost1: 10, boostFreq1: 260, drive1: 32, driveShape1: HARD, boost2: 7, boostFreq2: 1400, drive2: 10, sub: 0.15, lowCut: 45, output: -7 },
    uptempoZaag: { freq: 52, sweep: 48, drop: 0.14, curve: 0.45, shape: TRIANGLE, hold: 0.03, decay: 0.1, tail: 0.75, length: 0.25, release: 0.02, click: 0.7, clickFreq: 1800, clickTime: 0.012, boost1: 12, boostFreq1: 420, drive1: 22, driveShape1: FOLD, boost2: 10, boostFreq2: 2600, drive2: 18, driveShape2: HARD, sub: 0.7, lowCut: 45, tone: 14000, output: -6 },
    uptempoPiep: { freq: 54, sweep: 50, drop: 0.1, curve: 0.5, hold: 0.04, decay: 0.12, tail: 0.6, length: 0.25, release: 0.03, click: 0.35, clickFreq: 1650, clickTime: 0.32, boost1: 8, boostFreq1: 1650, drive1: 20, driveShape1: SOFT, boost2: 6, boostFreq2: 1650, drive2: 12, driveShape2: HARD, sub: 0.25, lowCut: 45, tone: 15000, output: -7.5 },
    uptempoDry: { freq: 58, sweep: 56, drop: 0.06, curve: 0.55, hold: 0.03, decay: 0.12, click: 0.8, clickFreq: 2000, clickTime: 0.01, boost1: 9, boostFreq1: 200, drive1: 28, driveShape1: HARD, boost2: 4, boostFreq2: 1000, drive2: 6, sub: 0.2, lowCut: 45, output: -6.5 },
    uptempoLong: { freq: 49, sweep: 46, drop: 0.16, curve: 0.5, shape: SQUARE, hold: 0.05, decay: 0.2, tail: 0.8, length: 0.5, release: 0.05, click: 0.7, clickFreq: 1600, clickTime: 0.015, boost1: 10, boostFreq1: 600, drive1: 24, driveShape1: FOLD, boost2: 8, boostFreq2: 1800, drive2: 14, driveShape2: HARD, sub: 0.5, lowCut: 42, tone: 12000, output: -7.5 },
  },
  hardstyle: {
    hardstyle: { freq: 49, sweep: 42, drop: 0.1, curve: 0.5, hold: 0.06, decay: 0.15, tail: 0.7, length: 0.34, release: 0.04, click: 0.6, clickFreq: 2200, clickTime: 0.01, boost1: 8, boostFreq1: 180, drive1: 26, driveShape1: TUBE, boost2: 5, boostFreq2: 800, drive2: 8, sub: 0.3, lowCut: 38, tone: 9000, output: -7 },
    raw: { freq: 46, sweep: 48, drop: 0.13, curve: 0.5, shape: TRIANGLE, hold: 0.05, decay: 0.12, tail: 0.8, length: 0.35, release: 0.04, click: 0.7, clickFreq: 1900, clickTime: 0.014, boost1: 12, boostFreq1: 380, drive1: 28, driveShape1: HARD, boost2: 8, boostFreq2: 1300, drive2: 14, driveShape2: FOLD, sub: 0.3, lowCut: 40, tone: 11000, output: -5.5 },
  },
  dnb: {
    roller: { freq: 60, sweep: 34, drop: 0.06, curve: 0.45, hold: 0.04, decay: 0.16, click: 0.45, clickFreq: 4000, noise: 0.15, boost1: 3, boostFreq1: 110, drive1: 10, output: -2 },
    neuro: { freq: 58, sweep: 48, drop: 0.07, curve: 0.5, hold: 0.04, decay: 0.15, click: 0.65, clickFreq: 5000, noise: 0.25, noiseFreq: 9000, boost1: 5, boostFreq1: 130, drive1: 18, driveShape1: TUBE, boost2: 3, boostFreq2: 3500, drive2: 4, lowCut: 35, output: -3.5 },
    jungle: { freq: 64, sweep: 22, drop: 0.05, curve: 0.3, shape: TRIANGLE, hold: 0.02, decay: 0.2, click: 0.3, clickFreq: 2000, noise: 0.3, noiseFreq: 3000, noiseTime: 0.06, drive1: 12, driveShape1: TUBE, tone: 7000, output: -2 },
  },
  classics: {
    boom: { freq: 46, sweep: 14, drop: 0.05, curve: 0.3, hold: 0.05, decay: 1.6, length: 2, click: 0.12, clickFreq: 2000, noise: 0, drive1: 3, output: 0.5 },
    box: { freq: 56, sweep: 28, drop: 0.08, curve: 0.35, shape: TRIANGLE, hold: 0.03, decay: 0.28, click: 0.4, clickFreq: 3500, noise: 0.2, drive1: 4, output: 0.5 },
    trap: { freq: 41, sweep: 28, drop: 0.07, curve: 0.4, hold: 0.08, decay: 1, length: 1.2, click: 0.35, boost1: 3, boostFreq1: 90, drive1: 14, driveShape1: TUBE, tone: 6000, output: -3.5 },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
