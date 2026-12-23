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
  controller: {
    rhythm: {
      followLevel: { level: 1, attack: 0.003, release: 0.3 },
      duckLevel: { base: 1, level: -1, attack: 0.002, release: 0.2 },
      slowFollow: { level: 1, attack: 0.2, release: 1.2 },
    },
    sweeps: {
      barSine: { level: 0, lfo: 1, cycle: 5 },
      fourBarRise: { level: 0, lfo: 1, cycle: 7, shape: 2 },
      eighthSteps: { level: 0, lfo: 1, cycle: 2, shape: 4 },
    },
  },
  multiband: {
    master: {
      masterGentle: { ratio1: 1.8, ratio2: 1.5, ratio3: 1.5, threshold1: -18, threshold2: -22, threshold3: -26, gain1: 0.5, gain2: 0.5, gain3: 1 },
      masterLoud: { ratio1: 3, ratio2: 2.5, ratio3: 2.5, threshold1: -22, threshold2: -24, threshold3: -28, gain1: 3, gain2: 3, gain3: 3.5 },
    },
    mix: {
      tightBass: { crossLow: 180, ratio1: 6, threshold1: -24, attack1: 0.01, release1: 0.12, gain1: 3, ratio2: 1, ratio3: 1 },
      tameHighs: { crossHigh: 4500, ratio1: 1, ratio2: 1, ratio3: 6, threshold3: -34, attack3: 0.001, release3: 0.06 },
      clearVoice: { crossLow: 200, crossHigh: 5000, ratio1: 4, threshold1: -28, ratio2: 2, threshold2: -24, gain2: 2, ratio3: 3, threshold3: -32, gain3: 1 },
    },
    strong: {
      squash: { crossLow: 88, crossHigh: 2500, threshold1: -34, threshold2: -30, threshold3: -36, ratio1: 20, ratio2: 20, ratio3: 20, below1: -41, below2: -42, below3: -41, lift1: 4, lift2: 4, lift3: 4, attack1: 0.048, attack2: 0.022, attack3: 0.0135, release1: 0.28, release2: 0.28, release3: 0.13, gain1: 8, gain2: 5, gain3: 8 },
      detail: { ratio1: 1, ratio2: 1, ratio3: 1, lift1: 1.5, lift2: 2.5, lift3: 3, below1: -36, below2: -36, below3: -40 },
    },
  },
  chorus: {
    gentle: {
      subtle: { rate: 0.5, depth: 0.0015, delay: 0.012, voices: 1, spread: 0.3 },
      wide: { rate: 0.6, depth: 0.003, delay: 0.02, voices: 2, spread: 1 },
      doubler: { rate: 0.3, depth: 0.001, delay: 0.03, voices: 1, spread: 1 },
    },
    strong: {
      ensemble: { rate: 1.2, depth: 0.004, delay: 0.015, voices: 4, spread: 0.8 },
      deep: { rate: 0.25, depth: 0.008, delay: 0.02, voices: 2, spread: 0.6 },
      thick: { rate: 1.5, depth: 0.005, delay: 0.01, voices: 3, spread: 0.5 },
    },
  },
  flanger: {
    gentle: {
      slowSweep: { rate: 0.1, depth: 0.8, delay: 0.006, feedback: 0.5, spread: 0.25 },
      light: { rate: 0.3, depth: 0.5, delay: 0.003, feedback: 0.2, spread: 0.5 },
    },
    strong: {
      jet: { rate: 0.15, depth: 1, delay: 0.008, feedback: 0.85, spread: 0.1 },
      metallic: { rate: 0.5, depth: 0.4, delay: 0.002, feedback: 0.9, spread: 0.3 },
      negative: { rate: 0.2, depth: 0.9, delay: 0.005, feedback: -0.8, spread: 0.25 },
    },
  },
  phaser: {
    gentle: {
      classic: { rate: 0.5, depth: 1, from: 300, to: 2500, stages: 4, feedback: 0.4, spread: 0.25 },
      slow: { rate: 0.08, depth: 1, from: 150, to: 4000, stages: 6, feedback: 0.3, spread: 0.5 },
    },
    strong: {
      fast: { rate: 4, depth: 0.7, from: 400, to: 2000, stages: 4, feedback: 0.2, spread: 0 },
      resonant: { rate: 0.3, depth: 1, from: 200, to: 5000, stages: 8, feedback: 0.85, spread: 0.25 },
      wideSweep: { rate: 0.15, depth: 1, from: 60, to: 12000, stages: 12, feedback: 0.5, spread: 1 },
    },
  },
  autoFilter: {
    rhythm: {
      wobble: { type: 0, cutoff: 300, resonance: 0.6, depth: 3, cycle: 2, shape: 0 },
      chop16: { type: 0, cutoff: 200, resonance: 0.2, depth: 5, cycle: 1, shape: 3 },
      randomSteps: { type: 1, cutoff: 1200, resonance: 0.5, depth: 2, cycle: 1, shape: 4 },
    },
    sweeps: {
      barSweep: { type: 0, cutoff: 600, resonance: 0.5, depth: 3, cycle: 5, shape: 1 },
      slowOpen: { type: 0, cutoff: 300, resonance: 0.3, depth: 5, cycle: 7, shape: 2 },
      highSweep: { type: 2, cutoff: 1000, resonance: 0.4, depth: 3, cycle: 6, shape: 0 },
    },
  },
  gate: {
    clean: {
      tightDrums: { threshold: -30, attack: 0.0002, hold: 0.02, release: 0.06, range: -80 },
      noiseOff: { threshold: -50, attack: 0.001, hold: 0.1, release: 0.3, range: -24 },
      vocalGate: { threshold: -45, attack: 0.002, hold: 0.15, release: 0.25, range: -18 },
    },
    // Escuchan la pista 1, donde va el bombo en un proyecto nuevo.
    keyed: {
      kickGate: { threshold: -30, attack: 0.0002, hold: 0.05, release: 0.08, range: -80, sidechain: 1 },
      softKeyed: { threshold: -30, attack: 0.002, hold: 0.02, release: 0.2, range: -12, sidechain: 1 },
    },
  },
  deEsser: {
    voice: {
      softEss: { frequency: 6000, threshold: -28, range: 6 },
      strongEss: { frequency: 5500, threshold: -36, range: 12 },
      harshVoice: { frequency: 4000, threshold: -32, range: 10 },
    },
    special: {
      brightHats: { frequency: 8000, threshold: -24, range: 6 },
      wholeEss: { frequency: 6500, threshold: -30, range: 8, mode: 1 },
    },
  },
  limiter: {
    master: {
      safe: { gain: 0, ceiling: -1, release: 0.1 },
      loud: { gain: 6, ceiling: -0.3, release: 0.08 },
      louder: { gain: 10, ceiling: -0.3, release: 0.05 },
      forStreaming: { gain: 4, ceiling: -1, release: 0.1, ahead: 0.003, peaks: 1 },
    },
    mix: {
      smash: { gain: 12, ceiling: -3, release: 0.03 },
      bassLimit: { gain: 4, ceiling: -6, release: 0.2 },
    },
  },
  vocoder: {
    voice: {
      robot: { bands: 12, note: 43, noise: 0, release: 0.03 },
      whisper: { bands: 20, noise: 1, release: 0.08 },
      deepVoice: { shift: -5, note: 36, noise: 0.05 },
      tinyVoice: { shift: 7, note: 60, noise: 0.1 },
    },
    color: {
      crisp: { bands: 32, resonance: 0.9, attack: 0.001, release: 0.02, noise: 0.2 },
      softBands: { bands: 8, resonance: 0.2, attack: 0.01, release: 0.15 },
    },
  },
  cutter: {
    rhythm: {
      chopEighths: { grid: 2, pattern: 0 },
      offbeatChop: { pattern: 1, fade: 0.005 },
      gallopGate: { pattern: 3, depth: 0.8 },
    },
    glitch: {
      stutterFill: { pattern: 5, fill: 1 },
      randomGlitch: { grid: 0, pattern: 6, density: 0.6, fill: 3 },
      reverseChops: { grid: 2, pattern: 0, fill: 2 },
    },
  },
  pitcher: {
    voice: {
      pitchNatural: { retune: 0.12, amount: 0.8 },
      pitchTight: { retune: 0.015 },
      pitchRobot: { retune: 0 },
      pitchGentle: { retune: 0.25, amount: 0.6 },
      pitchHigh: { retune: 0.03, transpose: 12 },
      pitchLow: { retune: 0.03, transpose: -12 },
    },
  },
  analyzer: {
    mix: {
      fastSpectrum: { smoothing: 0.2 },
      slowSpectrum: { smoothing: 0.9 },
      deepFloor: { floor: -120 },
      shortWave: { view: 1, span: 0.004 },
      longWave: { view: 1, span: 0.04 },
      loudnessMeter: { view: 3 },
    },
    master: {
      masterSpectrum: { floor: -60, smoothing: 0.75 },
      stereoField: { view: 2 },
    },
  },
  convolver: {
    spaces: {
      room: { space: 1 },
      studioRoom: { space: 2, highCut: 12000 },
      hall: { space: 3, predelay: 0.02 },
      cathedral: { space: 4, predelay: 0.03 },
      cavern: { space: 5 },
    },
    color: {
      plate: { space: 6, lowCut: 200 },
      shortPlate: { space: 6, length: 0.35, lowCut: 250 },
      springTank: { space: 7, lowCut: 150 },
      backwards: { space: 8, lowCut: 200 },
      guitarCab: { space: 9 },
    },
  },
  transient: {
    rhythm: {
      punchyDrums: { attack: 0.6, sustain: -0.1 },
      tightDrums: { attack: 0.2, sustain: -0.6 },
      softHits: { attack: -0.6, sustain: 0.1 },
      bigRoom: { attack: 0.1, sustain: 0.6, output: -3 },
      snappy: { attack: 0.9, sustain: -0.4, time: 0.01, output: -2 },
    },
  },
  crusher: {
    color: {
      sampler12: { bits: 12, sampling: 26000 },
      console8: { bits: 8, sampling: 11000 },
      toy: { bits: 5, sampling: 8000, highCut: 6000 },
      lofiCrush: { bits: 10, sampling: 16000, jitter: 0.2, highCut: 7000 },
      destroyed: { bits: 3, sampling: 4000 },
    },
  },
  stereo: {
    mix: {
      monoBass: { monoBelow: 150 },
      wideMix: { monoBelow: 120, width: 1.2, highWidth: 1.3 },
      airyTop: { monoBelow: 20, highWidth: 1.7, highFreq: 6000 },
      narrow: { monoBelow: 20, width: 0.5 },
      allMono: { monoBelow: 20, width: 0 },
    },
  },
  parametric: {
    mix: {
      cleanVoice: { type1: 5, freq1: 90, q1: 0.71, freq2: 250, gain2: -2.5, q2: 1.2, freq5: 3500, gain5: 2.5, q5: 0.8, freq7: 11000, gain7: 2 },
      noLows: { type1: 5, freq1: 120, q1: 0.71 },
      noMud: { freq2: 300, gain2: -4, q2: 1 },
      kickPunch: { freq1: 60, gain1: 3, freq2: 300, gain2: -5, q2: 1.2, freq5: 3500, gain5: 4, q5: 1.2 },
      airMix: { freq7: 12000, gain7: 3 },
      telephoneBand: { type1: 5, freq1: 400, q1: 0.9, freq4: 1500, gain4: 6, q4: 0.9, type7: 7, freq7: 3200, q7: 0.9 },
    },
  },
  tuner: {
    tuning: {
      tunerGuitar: { tolerance: 3, smoothing: 0.6 },
      tunerBass: { tolerance: 3, smoothing: 0.8 },
      tunerVoice: { tolerance: 15, smoothing: 0.3 },
      tunerStrict: { tolerance: 1, smoothing: 0.7 },
      tunerQuick: { tolerance: 5, smoothing: 0 },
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
