/** Formas de saturación, por su lugar en `DRIVES`. */
const [SOFT, HARD, TUBE] = [0, 1, 2];
const MONO = 1;
const [ELECTRIC, ON] = [1, 1];
const reverb = (size: number, mix: number) => ({ reverbOn: ON, reverbSize: size, reverbMix: mix });
const chorus = (rate: number, mix: number) => ({ chorusOn: ON, chorusRate: rate, chorusMix: mix });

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
    twelve: { output: -1.6, decay: 5, damping: 0.2, tone: 9000, position: 0.09, pick: 0.25, body: 0.6, bodyFreq: 120, spread: 0.7, ...chorus(0.9, 0.35) },
    lute: { output: -5.8, decay: 2.2, damping: 0.45, tone: 3200, position: 0.16, pick: 0.08, body: 0.9, bodyFreq: 140 },
  },
  electric: {
    electric: { output: -9.8, kind: ELECTRIC, decay: 7, damping: 0.4, pickup: 0.15, drive: 6, driveShape: TUBE, cutoff: 5000, pick: 0.12, ...reverb(0.3, 0.15) },
    clean: { output: -6.3, kind: ELECTRIC, decay: 6, damping: 0.35, pickup: 0.15, cutoff: 7000, pick: 0.1, ...chorus(0.6, 0.35), ...reverb(0.4, 0.2) },
    jazz: { output: -10.6, kind: ELECTRIC, decay: 4, damping: 0.7, tone: 1500, position: 0.25, pickup: 0.25, cutoff: 3000, pick: 0.03, ...reverb(0.3, 0.15) },
    funk: {
      output: -2.1, kind: ELECTRIC, decay: 1.2, damping: 0.3, tone: 6000, release: 0.04, pickup: 0.08, cutoff: 8000, pick: 0.25, compOn: ON, comp: 0.6,
      wahOn: ON, wah: 0.7, wahResonance: 0.6,
    },
    surf: {
      output: -3.3, kind: ELECTRIC, decay: 5, damping: 0.2, tone: 7000, pickup: 0.09, cutoff: 9000, tremoloOn: ON, tremoloRate: 6, tremoloDepth: 0.4,
      ...reverb(0.6, 0.4),
    },
    crunch: { output: -6.4, kind: ELECTRIC, decay: 8, damping: 0.5, tone: 3000, pickup: 0.2, drive: 22, driveShape: TUBE, cutoff: 3600, ...reverb(0.4, 0.15) },
    rock: { output: -2.2, kind: ELECTRIC, decay: 10, damping: 0.3, release: 0.08, pickup: 0.1, drive: 32, driveShape: SOFT, cutoff: 4000, ...reverb(0.4, 0.15) },
    metal: { output: 2.1, kind: ELECTRIC, decay: 10, damping: 0.25, release: 0.05, position: 0.08, pickup: 0.07, drive: 42, driveShape: HARD, cutoff: 3800 },
    lead: {
      output: 1.3, kind: ELECTRIC, decay: 14, damping: 0.3, pickup: 0.12, drive: 34, cutoff: 4500, lfoPitch: 0.35, lfoRate: 5.5, lfoFade: 0.4, mono: MONO,
      glide: 0.06, delayOn: ON, delayTime: 3, delayFeedback: 0.35, delayMix: 0.25, ...reverb(0.5, 0.2),
    },
    blues: {
      output: -6.8, kind: ELECTRIC, decay: 8, damping: 0.45, pickup: 0.2, drive: 14, driveShape: TUBE, cutoff: 4000, lfoPitch: 0.25, lfoFade: 0.5, mono: MONO,
      glide: 0.04, ...reverb(0.5, 0.25),
    },
    phased: { output: -10.5, kind: ELECTRIC, decay: 7, damping: 0.4, pickup: 0.12, drive: 10, driveShape: TUBE, cutoff: 5000, phaserOn: ON, phaserRate: 0.5, phaserMix: 0.5 },
    ambient: { output: 4.2, kind: ELECTRIC, decay: 12, damping: 0.35, pickup: 0.2, cutoff: 5500, pick: 0.04, ...chorus(0.3, 0.3), delayOn: ON, delayTime: 6, delayFeedback: 0.55, delayMix: 0.4, ...reverb(0.95, 0.5) },
    country: { output: 3, kind: ELECTRIC, decay: 3.5, damping: 0.2, tone: 7500, release: 0.06, position: 0.1, pickup: 0.08, cutoff: 7000, pick: 0.15, compOn: ON, comp: 0.9, delayOn: ON, delayTime: 1, delayFeedback: 0.1, delayMix: 0.25, ...reverb(0.3, 0.12) },
    grunge: { output: 3.7, kind: ELECTRIC, decay: 10, damping: 0.4, pickup: 0.14, drive: 38, driveShape: SOFT, cutoff: 3200, ...chorus(1.2, 0.4) },
  },
  basses: {
    fingerBass: { output: -10.5, kind: ELECTRIC, decay: 4, damping: 0.6, tone: 1200, position: 0.2, pickup: 0.18, cutoff: 2500, pick: 0, spread: 0 },
    pickBass: { output: 0.3, kind: ELECTRIC, decay: 3, damping: 0.4, tone: 3500, pickup: 0.1, cutoff: 4000, pick: 0.2, spread: 0, compOn: ON, comp: 0.5 },
    muted: { output: -6.6, kind: ELECTRIC, decay: 0.6, damping: 0.8, tone: 1500, release: 0.05, pickup: 0.15, cutoff: 2000, pick: 0.05, spread: 0 },
  },
  plucked: {
    harp: { output: -8.8, decay: 6, damping: 0.45, tone: 2500, position: 0.35, pick: 0, body: 0.8, bodyFreq: 150, spread: 0.6 },
    koto: { output: -5.9, decay: 2.5, damping: 0.2, tone: 6000, position: 0.08, pick: 0.3, body: 0.4, bodyFreq: 250 },
    banjo: { output: -6.3, decay: 1.5, damping: 0.15, tone: 8000, position: 0.06, pick: 0.35, body: 0.9, bodyFreq: 300 },
    mandolin: { output: -5.2, decay: 2, damping: 0.2, tone: 7000, position: 0.1, pick: 0.3, body: 0.7, bodyFreq: 200 },
    ukulele: { output: -7.2, decay: 1.8, damping: 0.4, tone: 3500, position: 0.2, pick: 0.05, body: 0.8, bodyFreq: 220 },
    pizzicato: { output: -9, decay: 0.8, damping: 0.7, tone: 1500, release: 0.1, position: 0.3, pick: 0, body: 0.8, bodyFreq: 180 },
    sitar: { output: -4.9, decay: 6, damping: 0.08, tone: 9000, position: 0.05, pick: 0.35, body: 0.8, bodyFreq: 170, glide: 0.05, ...reverb(0.5, 0.2) },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
