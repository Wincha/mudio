import type { EffectId, ParamId } from './effects.ts';

type Params = Partial<Record<ParamId, number>>;

/**
 * Los presets de fábrica de cada efecto, por categorías. Lo que no dicen queda como de fábrica. La mezcla
 * no entra: depende de si el efecto va en la propia pista o en otra a la que se le envía.
 */
export const EFFECT_PRESETS = {
  reverb: {
    spaces: {
      room: { size: 0.25, seconds: 0.5, predelay: 0.005, lowCut: 150, highCut: 9000 },
      hall: { size: 0.75, seconds: 2.6, predelay: 0.025, lowCut: 120, highCut: 9000 },
      cathedral: { size: 1, seconds: 7, predelay: 0.05, lowCut: 100, highCut: 6000 },
    },
    color: {
      plate: { size: 0.4, seconds: 1.6, predelay: 0, lowCut: 250, highCut: 14000 },
      snare: { size: 0.3, seconds: 0.9, predelay: 0.01, lowCut: 300, highCut: 10000 },
      dark: { size: 0.7, seconds: 4, predelay: 0.03, lowCut: 60, highCut: 2500 },
      endless: { size: 1, seconds: 20, predelay: 0.1, lowCut: 200, highCut: 7000 },
    },
    rhythm: {
      kickReturn: { size: 0.35, seconds: 1.8, predelay: 0, lowCut: 120, highCut: 7000, return: 2, gate: 1.5 },
      gated: { size: 0.6, seconds: 2.5, predelay: 0, lowCut: 150, highCut: 9000, gate: 1.5 },
      rumble: { size: 0.45, seconds: 1.6, predelay: 0, lowCut: 25, highCut: 500, return: 1, gate: 2.75 },
    },
  },
  distortion: {
    gentle: {
      warm: { drive: 8, shape: 2, tone: 12000, output: -3 },
      tape: { drive: 12, shape: 0, tone: 8000, output: -4 },
      bass: { drive: 14, shape: 2, tone: 5000, output: -4 },
    },
    strong: {
      overdrive: { drive: 24, shape: 0, tone: 7000, output: -8 },
      fuzz: { drive: 42, shape: 1, tone: 6000, output: -14 },
    },
    special: {
      metal: { drive: 20, shape: 3, tone: 14000, output: -8 },
      phone: { drive: 30, shape: 1, tone: 2000, output: -10 },
    },
  },
  delay: {
    rhythm: {
      eighth: { time: 2, feedback: 0.35, highCut: 7000, repeats: 0 },
      dotted: { time: 3, feedback: 0.45, highCut: 6000, repeats: 0 },
      quarter: { time: 4, feedback: 0.4, highCut: 6000, repeats: 0 },
    },
    spaces: {
      slap: { time: 1, feedback: 0.1, highCut: 9000, repeats: 0 },
      sides: { time: 3, feedback: 0.5, highCut: 5000, repeats: 1 },
      far: { time: 6, feedback: 0.65, highCut: 2500, repeats: 1 },
      dub: { time: 3, feedback: 0.8, highCut: 1800, repeats: 0 },
    },
  },
  eq: {
    mix: {
      voice: { low: -6, lowFreq: 150, mid: 2.5, midFreq: 3000, high: 3, highFreq: 10000 },
      punch: { low: 5, lowFreq: 60, mid: -4, midFreq: 350, high: 3, highFreq: 4000 },
      air: { high: 5, highFreq: 12000 },
      noLows: { low: -18, lowFreq: 200 },
    },
    color: {
      smile: { low: 5, lowFreq: 80, mid: -3, midFreq: 800, high: 5, highFreq: 8000 },
      phone: { low: -18, lowFreq: 400, mid: 6, midFreq: 1500, high: -18, highFreq: 3500 },
    },
  },
  repeater: {
    fills: {
      lastBeat: { every: 2, offset: 12, length: 4, slice: 1, decay: 0.1 },
      halfBarRoll: { every: 2, offset: 8, length: 8, slice: 1 },
      buildUp: { every: 4, offset: 48, length: 16, slice: 2, pitch: 1 },
    },
    glitch: {
      stutter: { every: 0, offset: 2, length: 2, slice: 0, chance: 0.5 },
      tapeStop: { every: 2, offset: 12, length: 4, slice: 2, pitch: -2, decay: 0.15 },
      backwards: { every: 2, offset: 14, length: 2, slice: 3, direction: 1 },
    },
  },
  compressor: {
    mix: {
      glue: { threshold: -12, ratio: 2, attack: 0.03, release: 0.3, knee: 6, makeup: 2 },
      voice: { threshold: -24, ratio: 3, attack: 0.005, release: 0.1, knee: 6, makeup: 6 },
      punch: { threshold: -15, ratio: 4, attack: 0.02, release: 0.08, knee: 3, makeup: 3 },
      drumBus: { threshold: -18, ratio: 3, attack: 0.01, release: 0.15, knee: 3, makeup: 4 },
    },
    // Escuchan la pista 1, donde va el bombo en un proyecto nuevo.
    pump: {
      pumpSoft: { threshold: -24, ratio: 4, attack: 0.002, release: 0.15, knee: 6, sidechain: 1 },
      pumpHard: { threshold: -36, ratio: 20, attack: 0.001, release: 0.25, knee: 0, sidechain: 1 },
      pumpFast: { threshold: -30, ratio: 10, attack: 0.001, release: 0.08, knee: 3, sidechain: 1 },
    },
  },
} as const satisfies Record<EffectId, Record<string, Record<string, Params>>>;

type KeysOf<T> = T extends unknown ? keyof T & string : never;
type ValuesOf<T> = T extends unknown ? T[keyof T] : never;
type Groups = (typeof EFFECT_PRESETS)[EffectId];
export type PresetCategory = KeysOf<Groups>;
export type PresetName = KeysOf<ValuesOf<Groups>>;

/** Los de un efecto, en orden. */
export const presetsOf = (id: EffectId) =>
  (Object.entries(EFFECT_PRESETS[id]) as [PresetCategory, Partial<Record<PresetName, Params>>][])
    .map(([category, all]) => ({
      category, presets: (Object.entries(all) as [PresetName, Params][]).map(([name, params]) => ({ name, params })),
    }));
