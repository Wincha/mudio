/** Formas de saturación, por su lugar en `DRIVES`. */
const [SOFT, HARD, TUBE] = [0, 1, 2];
const MONO = 1;

/**
 * Los presets de fábrica de la guitarra, por categorías. Lo que no dicen queda como de fábrica. Pastilla cerca del
 * puente (poco) suena fina; cerca del mástil, redonda. Igualados por medida, como los demás.
 */
export const GUITAR_PRESETS = {
  acoustic: {
    nylon: { output: -7, decay: 3.5, damping: 0.6, tone: 2200, position: 0.2, pick: 0.05, body: 0.7, bodyFreq: 100 },
    steel: { output: -5.3, decay: 5, damping: 0.3, tone: 5500, position: 0.12, pick: 0.2, body: 0.6, bodyFreq: 115 },
    fingers: { output: -7.2, decay: 4, damping: 0.5, tone: 1800, position: 0.25, pick: 0.02, body: 0.6 },
    strummer: { output: -4.2, decay: 3, damping: 0.35, tone: 6500, position: 0.1, pick: 0.3, body: 0.5, spread: 0.5 },
    jumbo: { output: -5.1, decay: 6, damping: 0.2, tone: 8000, pick: 0.25, body: 0.8, bodyFreq: 95 },
  },
  electric: {
    clean: { output: -10.4, decay: 6, damping: 0.35, pickup: 0.15, body: 0, cutoff: 7000, pick: 0.1 },
    jazz: { output: -10.5, decay: 4, damping: 0.7, tone: 1500, position: 0.25, pickup: 0.25, body: 0, cutoff: 3000, pick: 0.03 },
    funk: { output: -6.1, decay: 1.2, damping: 0.3, tone: 6000, release: 0.04, pickup: 0.08, body: 0, cutoff: 8000, pick: 0.25 },
    surf: { output: -8.2, decay: 5, damping: 0.2, tone: 7000, pickup: 0.09, body: 0, cutoff: 9000, lfoPitch: 0.15, lfoRate: 6.5, lfoFade: 0 },
    crunch: { output: -8.1, decay: 8, damping: 0.35, pickup: 0.12, body: 0, drive: 22, driveShape: TUBE, cutoff: 4500 },
    rock: { output: -2.8, decay: 10, damping: 0.3, release: 0.08, pickup: 0.1, body: 0, drive: 32, driveShape: SOFT, cutoff: 4000 },
    metal: { output: 2.1, decay: 10, damping: 0.25, release: 0.05, position: 0.08, pickup: 0.07, body: 0, drive: 42, driveShape: HARD, cutoff: 3800 },
    lead: {
      output: -1.9, decay: 14, damping: 0.3, pickup: 0.12, body: 0, drive: 34, cutoff: 4500, lfoPitch: 0.35, lfoRate: 5.5, lfoFade: 0.4, mono: MONO,
      glide: 0.06,
    },
    blues: {
      output: -8.6, decay: 8, damping: 0.45, pickup: 0.2, body: 0, drive: 14, driveShape: TUBE, cutoff: 4000, lfoPitch: 0.25, lfoFade: 0.5, mono: MONO,
      glide: 0.04,
    },
  },
  basses: {
    fingerBass: { output: -9.8, decay: 4, damping: 0.6, tone: 1200, position: 0.2, pickup: 0.18, body: 0, cutoff: 2500, pick: 0, spread: 0 },
    pickBass: { output: -8.3, decay: 3, damping: 0.4, tone: 3500, pickup: 0.1, body: 0, cutoff: 4000, pick: 0.2, spread: 0 },
    muted: { output: -5.7, decay: 0.6, damping: 0.8, tone: 1500, release: 0.05, pickup: 0.15, body: 0, cutoff: 2000, pick: 0.05, spread: 0 },
  },
  plucked: {
    harp: { output: -8.8, decay: 6, damping: 0.45, tone: 2500, position: 0.35, pick: 0, body: 0.8, bodyFreq: 150, spread: 0.6 },
    koto: { output: -5.9, decay: 2.5, damping: 0.2, tone: 6000, position: 0.08, pick: 0.3, body: 0.4, bodyFreq: 250 },
    banjo: { output: -6.3, decay: 1.5, damping: 0.15, tone: 8000, position: 0.06, pick: 0.35, body: 0.9, bodyFreq: 300 },
    mandolin: { output: -5.2, decay: 2, damping: 0.2, tone: 7000, position: 0.1, pick: 0.3, body: 0.7, bodyFreq: 200 },
    ukulele: { output: -7.2, decay: 1.8, damping: 0.4, tone: 3500, position: 0.2, pick: 0.05, body: 0.8, bodyFreq: 220 },
    pizzicato: { output: -9, decay: 0.8, damping: 0.7, tone: 1500, release: 0.1, position: 0.3, pick: 0, body: 0.8, bodyFreq: 180 },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
