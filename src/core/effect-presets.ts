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
      chamber: { size: 0.45, seconds: 1.4, predelay: 0.012, lowCut: 180, highCut: 7500 },
      ambience: { size: 0.15, seconds: 0.3, predelay: 0, lowCut: 250, highCut: 12000 },
      stadium: { size: 1, seconds: 4.5, predelay: 0.08, lowCut: 180, highCut: 7000 },
    },
    color: {
      plate: { size: 0.4, seconds: 1.6, predelay: 0, lowCut: 250, highCut: 14000 },
      snare: { size: 0.3, seconds: 0.9, predelay: 0.01, lowCut: 300, highCut: 10000 },
      dark: { size: 0.7, seconds: 4, predelay: 0.03, lowCut: 60, highCut: 2500 },
      endless: { size: 1, seconds: 20, predelay: 0.1, lowCut: 200, highCut: 7000 },
      vocalPlate: { size: 0.5, seconds: 2.2, predelay: 0.045, lowCut: 300, highCut: 11000 },
      lofiRoom: { size: 0.35, seconds: 0.8, predelay: 0, lowCut: 350, highCut: 3000 },
    },
    rhythm: {
      kickReturn: { size: 0.35, seconds: 1.8, predelay: 0, lowCut: 120, highCut: 7000, return: 2, gate: 1.5 },
      gated: { size: 0.6, seconds: 2.5, predelay: 0, lowCut: 150, highCut: 9000, gate: 1.5 },
      rumble: { size: 0.45, seconds: 1.6, predelay: 0, lowCut: 25, highCut: 500, return: 1, gate: 2.75 },
      bigGate: { size: 0.8, seconds: 4, predelay: 0, lowCut: 120, highCut: 10000, gate: 3 },
    },
  },
  distortion: {
    gentle: {
      warm: { drive: 8, shape: 2, tone: 12000, output: -3 },
      tape: { drive: 12, shape: 0, tone: 8000, output: -4 },
      bass: { drive: 14, shape: 2, tone: 5000, output: -4 },
      drumWarmth: { drive: 10, shape: 2, tone: 9000, output: -3 },
      thicken: { drive: 6, shape: 0, tone: 16000, output: -2 },
    },
    strong: {
      overdrive: { drive: 24, shape: 0, tone: 7000, output: -8 },
      fuzz: { drive: 42, shape: 1, tone: 6000, output: -14 },
      grit: { drive: 18, shape: 1, tone: 9000, output: -9 },
      bassFuzz: { drive: 34, shape: 2, tone: 3500, output: -11 },
    },
    special: {
      metal: { drive: 20, shape: 3, tone: 14000, output: -8 },
      phone: { drive: 30, shape: 1, tone: 2000, output: -10 },
      folded: { drive: 14, shape: 3, tone: 9000, output: -7 },
    },
  },
  delay: {
    rhythm: {
      eighth: { time: 2, feedback: 0.35, highCut: 7000, repeats: 0 },
      dotted: { time: 3, feedback: 0.45, highCut: 6000, repeats: 0 },
      quarter: { time: 4, feedback: 0.4, highCut: 6000, repeats: 0 },
      sixteenth: { time: 1, feedback: 0.3, highCut: 8000 },
      halfNote: { time: 8, feedback: 0.35, highCut: 5000 },
    },
    spaces: {
      slap: { time: 1, feedback: 0.1, highCut: 9000, repeats: 0 },
      sides: { time: 3, feedback: 0.5, highCut: 5000, repeats: 1 },
      far: { time: 6, feedback: 0.65, highCut: 2500, repeats: 1 },
      dub: { time: 3, feedback: 0.8, highCut: 1800, repeats: 0 },
      vocalThrow: { time: 4, feedback: 0.55, highCut: 3500, repeats: 1 },
      tapeEcho: { time: 3, feedback: 0.6, highCut: 2600 },
      widener: { time: 0.25, feedback: 0, highCut: 12000, repeats: 1 },
    },
  },
  eq: {
    mix: {
      voice: { low: -6, lowFreq: 150, mid: 2.5, midFreq: 3000, high: 3, highFreq: 10000 },
      punch: { low: 5, lowFreq: 60, mid: -4, midFreq: 350, high: 3, highFreq: 4000 },
      air: { high: 5, highFreq: 12000 },
      noLows: { low: -18, lowFreq: 200 },
      warmth: { low: 3, lowFreq: 120, high: -2, highFreq: 8000 },
      cutHarsh: { mid: -4, midFreq: 3200 },
      guitarFit: { low: -6, lowFreq: 180, mid: 2, midFreq: 2200 },
    },
    color: {
      smile: { low: 5, lowFreq: 80, mid: -3, midFreq: 800, high: 5, highFreq: 8000 },
      phone: { low: -18, lowFreq: 400, mid: 6, midFreq: 1500, high: -18, highFreq: 3500 },
      radio: { low: -12, lowFreq: 250, mid: 4, midFreq: 1200, high: -10, highFreq: 5000 },
    },
  },
  repeater: {
    fills: {
      lastBeat: { every: 2, offset: 12, length: 4, slice: 1, decay: 0.1 },
      halfBarRoll: { every: 2, offset: 8, length: 8, slice: 1 },
      buildUp: { every: 4, offset: 48, length: 16, slice: 2, pitch: 1 },
      tripletFill: { every: 4, offset: 60, length: 4, slice: 1, chance: 1 },
    },
    glitch: {
      stutter: { every: 0, offset: 2, length: 2, slice: 0, chance: 0.5 },
      tapeStop: { every: 2, offset: 12, length: 4, slice: 2, pitch: -2, decay: 0.15 },
      backwards: { every: 2, offset: 14, length: 2, slice: 3, direction: 1 },
      octaveUp: { every: 2, offset: 14, length: 2, slice: 1, pitch: 12 },
      brokenLoop: { every: 1, offset: 6, length: 3, slice: 1, chance: 0.6 },
    },
  },
  compressor: {
    mix: {
      glue: { threshold: -12, ratio: 2, attack: 0.03, release: 0.3, knee: 6, makeup: 2 },
      voice: { threshold: -24, ratio: 3, attack: 0.005, release: 0.1, knee: 6, makeup: 6 },
      punch: { threshold: -15, ratio: 4, attack: 0.02, release: 0.08, knee: 3, makeup: 3 },
      drumBus: { threshold: -18, ratio: 3, attack: 0.01, release: 0.15, knee: 3, makeup: 4 },
      bassEven: { threshold: -24, ratio: 5, attack: 0.008, release: 0.12, knee: 4, makeup: 5 },
      vocalUpfront: { threshold: -30, ratio: 4, attack: 0.002, release: 0.07, knee: 6, makeup: 9 },
      guitarSmooth: { threshold: -20, ratio: 3, attack: 0.015, release: 0.2, knee: 8, makeup: 3 },
    },
    // Escuchan la pista 1, donde va el bombo en un proyecto nuevo.
    pump: {
      pumpSoft: { threshold: -24, ratio: 4, attack: 0.002, release: 0.15, knee: 6, sidechain: 1 },
      pumpHard: { threshold: -36, ratio: 20, attack: 0.001, release: 0.25, knee: 0, sidechain: 1 },
      pumpFast: { threshold: -30, ratio: 10, attack: 0.001, release: 0.08, knee: 3, sidechain: 1 },
      // La música, debajo de quien habla: baja con calma y no vuelve entre palabra y palabra.
      underVoice: { threshold: -38, ratio: 2.5, attack: 0.05, release: 1.2, knee: 10, sidechain: 1, listenFrom: 120 },
    },
    master: {
      busGlue: { threshold: -16, ratio: 1.8, attack: 0.03, release: 0.25, knee: 10, makeup: 1.5, listenFrom: 90 },
      busOpen: { threshold: -12, ratio: 1.4, attack: 0.05, release: 0.4, knee: 12, makeup: 1, listenFrom: 120 },
    },
  },
  controller: {
    rhythm: {
      followLevel: { level: 1, attack: 0.003, release: 0.3 },
      duckLevel: { base: 1, level: -1, attack: 0.002, release: 0.2 },
      slowFollow: { level: 1, attack: 0.2, release: 1.2 },
      tremoloEighths: { base: 0, level: 0, lfo: 1, cycle: 2, shape: 0 },
      sidePump: { base: 0, level: 0, lfo: 1, cycle: 3, shape: 2, phase: 0.5 },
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
      deBoom: { crossLow: 140, ratio1: 4, threshold1: -24, attack1: 0.02, release1: 0.2, ratio2: 1.2, ratio3: 1.2, gain1: 1 },
      broadcast: { crossLow: 200, crossHigh: 3000, threshold1: -28, threshold2: -28, threshold3: -32, ratio1: 4, ratio2: 4, ratio3: 4, gain1: 5, gain2: 5, gain3: 6 },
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
      eighties: { rate: 0.9, depth: 0.0025, delay: 0.009, voices: 2, spread: 0.9 },
    },
    strong: {
      ensemble: { rate: 1.2, depth: 0.004, delay: 0.015, voices: 4, spread: 0.8 },
      deep: { rate: 0.25, depth: 0.008, delay: 0.02, voices: 2, spread: 0.6 },
      thick: { rate: 1.5, depth: 0.005, delay: 0.01, voices: 3, spread: 0.5 },
      vibratoOnly: { rate: 5, depth: 0.0012, delay: 0.004, voices: 1, spread: 0 },
    },
  },
  flanger: {
    gentle: {
      slowSweep: { rate: 0.1, depth: 0.8, delay: 0.006, feedback: 0.5, spread: 0.25 },
      light: { rate: 0.3, depth: 0.5, delay: 0.003, feedback: 0.2, spread: 0.5 },
      barrel: { rate: 0.05, depth: 0.95, delay: 0.004, feedback: 0.35, spread: 0.6 },
    },
    strong: {
      jet: { rate: 0.15, depth: 1, delay: 0.008, feedback: 0.85, spread: 0.1 },
      metallic: { rate: 0.5, depth: 0.4, delay: 0.002, feedback: 0.9, spread: 0.3 },
      negative: { rate: 0.2, depth: 0.9, delay: 0.005, feedback: -0.8, spread: 0.25 },
      robotTube: { rate: 0.06, depth: 0.15, delay: 0.004, feedback: 0.95, spread: 0 },
    },
  },
  phaser: {
    gentle: {
      classic: { rate: 0.5, depth: 1, from: 300, to: 2500, stages: 4, feedback: 0.4, spread: 0.25 },
      slow: { rate: 0.08, depth: 1, from: 150, to: 4000, stages: 6, feedback: 0.3, spread: 0.5 },
      vibe: { rate: 1.6, depth: 0.7, from: 200, to: 1600, stages: 4, feedback: 0.15, spread: 0.1 },
    },
    strong: {
      fast: { rate: 4, depth: 0.7, from: 400, to: 2000, stages: 4, feedback: 0.2, spread: 0 },
      resonant: { rate: 0.3, depth: 1, from: 200, to: 5000, stages: 8, feedback: 0.85, spread: 0.25 },
      wideSweep: { rate: 0.15, depth: 1, from: 60, to: 12000, stages: 12, feedback: 0.5, spread: 1 },
      liquid: { rate: 0.6, depth: 0.9, from: 250, to: 3500, stages: 8, feedback: 0.65, spread: 0.4 },
    },
  },
  autoFilter: {
    rhythm: {
      wobble: { type: 0, cutoff: 300, resonance: 0.6, depth: 3, cycle: 2, shape: 0 },
      chop16: { type: 0, cutoff: 200, resonance: 0.2, depth: 5, cycle: 1, shape: 3 },
      randomSteps: { type: 1, cutoff: 1200, resonance: 0.5, depth: 2, cycle: 1, shape: 4 },
      autoWah: { type: 1, cutoff: 450, resonance: 0.6, depth: 0, follow: 3, release: 0.12 },
      quarterPump: { type: 0, cutoff: 500, resonance: 0.2, depth: 4, cycle: 3, shape: 2 },
    },
    sweeps: {
      barSweep: { type: 0, cutoff: 600, resonance: 0.5, depth: 3, cycle: 5, shape: 1 },
      slowOpen: { type: 0, cutoff: 300, resonance: 0.3, depth: 5, cycle: 7, shape: 2 },
      highSweep: { type: 2, cutoff: 1000, resonance: 0.4, depth: 3, cycle: 6, shape: 0 },
      filterClose: { type: 0, cutoff: 1500, resonance: 0.35, depth: 4, cycle: 7, shape: 2, phase: 0.5 },
    },
  },
  gate: {
    clean: {
      tightDrums: { threshold: -30, attack: 0.0002, hold: 0.02, release: 0.06, range: -80 },
      noiseOff: { threshold: -50, attack: 0.001, hold: 0.1, release: 0.3, range: -24 },
      vocalGate: { threshold: -45, attack: 0.002, hold: 0.15, release: 0.25, range: -18 },
      reverbGate: { threshold: -34, attack: 0.001, hold: 0.18, release: 0.04, range: -80 },
      tomGate: { threshold: -28, attack: 0.0005, hold: 0.12, release: 0.2, range: -40 },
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
      lispSafe: { frequency: 7000, threshold: -32, range: 4 },
    },
    special: {
      brightHats: { frequency: 8000, threshold: -24, range: 6 },
      wholeEss: { frequency: 6500, threshold: -30, range: 8, mode: 1 },
      cymbalTame: { frequency: 5000, threshold: -26, range: 8 },
      guitarSqueak: { frequency: 3500, threshold: -30, range: 7 },
    },
  },
  limiter: {
    master: {
      safe: { gain: 0, ceiling: -1, release: 0.1 },
      loud: { gain: 6, ceiling: -0.3, release: 0.08 },
      louder: { gain: 10, ceiling: -0.3, release: 0.05 },
      forStreaming: { gain: 4, ceiling: -1, release: 0.1, ahead: 0.003, peaks: 1 },
      podcast: { gain: 6, ceiling: -1.5, release: 0.15, ahead: 0.004, peaks: 1 },
      clubMaster: { gain: 7, ceiling: -0.3, release: 0.05, ahead: 0.002 },
      justPeaks: { gain: 0, ceiling: -1, release: 0.05, ahead: 0.005, peaks: 1 },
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
      choirVoder: { bands: 24, note: 60, resonance: 0.4, attack: 0.01, release: 0.12, noise: 0.05 },
    },
    color: {
      crisp: { bands: 32, resonance: 0.9, attack: 0.001, release: 0.02, noise: 0.2 },
      softBands: { bands: 8, resonance: 0.2, attack: 0.01, release: 0.15 },
      alien: { bands: 16, shift: 9, resonance: 0.95, noise: 0, note: 52 },
      telephoneBot: { bands: 8, from: 300, to: 3400, noise: 0.05 },
    },
  },
  cutter: {
    rhythm: {
      chopEighths: { grid: 2, pattern: 0 },
      offbeatChop: { pattern: 1, fade: 0.005 },
      gallopGate: { pattern: 3, depth: 0.8 },
      tranceGate: { grid: 1, pattern: 4, fade: 0.004 },
      softPulse: { grid: 3, pattern: 0, depth: 0.6, fade: 0.02 },
      halfBarCut: { grid: 1, pattern: 2 },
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
      pitchMinor: { retune: 0.02, scale: 1 },
      pitchFifth: { retune: 0.05, transpose: 7 },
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
      smallRoom: { space: 1, size: 0.5, length: 0.4 },
      hugeHall: { space: 3, size: 2, predelay: 0.04 },
    },
    color: {
      plate: { space: 6, lowCut: 200 },
      shortPlate: { space: 6, length: 0.35, lowCut: 250 },
      springTank: { space: 7, lowCut: 150 },
      backwards: { space: 8, lowCut: 200 },
      guitarCab: { space: 9 },
      darkPlate: { space: 6, highCut: 4000, lowCut: 150 },
    },
  },
  transient: {
    rhythm: {
      punchyDrums: { attack: 0.6, sustain: -0.1 },
      tightDrums: { attack: 0.2, sustain: -0.6 },
      softHits: { attack: -0.6, sustain: 0.1 },
      bigRoom: { attack: 0.1, sustain: 0.6, output: -3 },
      snappy: { attack: 0.9, sustain: -0.4, time: 0.01, output: -2 },
      roomKiller: { attack: 0, sustain: -0.9 },
      clickBass: { attack: 0.7, sustain: 0, time: 0.015, output: -2 },
      loopGlue: { attack: -0.25, sustain: 0.2 },
    },
  },
  crusher: {
    color: {
      sampler12: { bits: 12, sampling: 26000 },
      console8: { bits: 8, sampling: 11000 },
      toy: { bits: 5, sampling: 8000, highCut: 6000 },
      lofiCrush: { bits: 10, sampling: 16000, jitter: 0.2, highCut: 7000 },
      destroyed: { bits: 3, sampling: 4000 },
      arcade: { bits: 4, sampling: 14000 },
      dirtyTape: { bits: 12, sampling: 18000, jitter: 0.5, highCut: 9000 },
      robotic: { bits: 6, sampling: 3200, highCut: 9000 },
    },
  },
  stereo: {
    mix: {
      monoBass: { monoBelow: 150 },
      wideMix: { monoBelow: 120, width: 1.2, highWidth: 1.3 },
      airyTop: { monoBelow: 20, highWidth: 1.7, highFreq: 6000 },
      narrow: { monoBelow: 20, width: 0.5 },
      allMono: { monoBelow: 20, width: 0 },
      hugeSides: { monoBelow: 180, width: 1.6, highWidth: 1.2 },
    },
    master: {
      masterWidth: { monoBelow: 110, width: 1.08, highWidth: 1.2, highFreq: 5000 },
      vinylSafe: { monoBelow: 250, width: 0.95, highWidth: 0.9 },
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
      bassSpace: { type1: 4, freq1: 35, q1: 0.71, freq2: 80, gain2: 2.5, q2: 1, freq3: 300, gain3: -3, q3: 1.1, freq5: 1200, gain5: 1.5, q5: 1 },
      snareCrack: { type1: 4, freq1: 90, q1: 0.71, freq2: 200, gain2: 2, q2: 1.4, freq3: 500, gain3: -3, q3: 1.5, freq6: 5000, gain6: 4, q6: 1 },
      padBack: { type1: 5, freq1: 200, q1: 0.71, freq5: 2500, gain5: -3, q5: 0.7 },
    },
    master: {
      masterClean: { type1: 5, freq1: 25, q1: 0.71, freq2: 250, gain2: -1, q2: 0.8, freq7: 12000, gain7: 1 },
      masterSmile: { type1: 2, freq1: 80, gain1: 1.5, freq4: 700, gain4: -1.2, q4: 0.5, freq7: 9000, gain7: 1.8 },
      masterWarm: { freq1: 110, gain1: 1.2, freq5: 3500, gain5: -1.2, q5: 0.6, freq7: 11000, gain7: -0.8 },
      sideAir: { place: 2, type1: 5, freq1: 120, q1: 0.71, freq7: 9000, gain7: 2.5 },
      middlePunch: { place: 1, freq1: 70, gain1: 1.5, freq5: 3000, gain5: 1.2, q5: 0.8 },
    },
  },
  exciter: {
    master: {
      masterSheen: { warmth: 0.1, air: 0.2, highFreq: 7000, color: 0.4 },
      phoneBass: { warmth: 0.7, lowFreq: 110, air: 0, color: 0.35 },
      wakeUp: { warmth: 0.3, air: 0.5, highFreq: 4500, color: 0.5 },
    },
    mix: {
      voiceAir: { warmth: 0, air: 0.55, highFreq: 6000, color: 0.2 },
      subHarmonics: { warmth: 1, lowFreq: 80, air: 0, color: 0.2 },
      dullDrums: { warmth: 0.2, air: 0.7, highFreq: 3500, color: 0.7 },
    },
  },
  clipper: {
    master: {
      invisible: { gain: 1.5, ceiling: -0.3, softness: 0.1 },
      beforeLimiter: { gain: 3, ceiling: -0.5, softness: 0.25 },
      clubClip: { gain: 5, ceiling: -0.3, softness: 0.4 },
    },
    mix: {
      drumClip: { gain: 6, ceiling: -3, softness: 0.2 },
      roundOff: { gain: 4, ceiling: -4, softness: 1 },
      hardEdge: { gain: 10, ceiling: -6, softness: 0 },
    },
  },
  tape: {
    master: {
      masterTape: { drive: 4, speed: 2, bump: 1 },
      warmMix: { drive: 7, speed: 1, bump: 2 },
    },
    mix: {
      drumTape: { drive: 12, speed: 1, bump: 2.5 },
      bassTape: { drive: 10, speed: 0, bump: 3 },
    },
    color: {
      cassette: { drive: 11, speed: 0, bump: 3, wow: 0.35 },
      oldReel: { drive: 9, speed: 0, bump: 4, wow: 0.7 },
    },
  },
  dynamicEq: {
    master: {
      masterTame: { freq1: 80, range1: -3, threshold1: -22, freq2: 280, range2: -2.5, threshold2: -28, freq3: 3200, range3: -2.5, threshold3: -32, freq4: 8000, range4: -2, threshold4: -36 },
      boomControl: { freq1: 65, q1: 1.5, range1: -7, threshold1: -24 },
    },
    mix: {
      harshVoiceDyn: { freq3: 3200, q3: 2, range3: -7, threshold3: -34 },
      essDyn: { freq4: 7000, q4: 1.6, range4: -9, threshold4: -38, attack: 0.001, release: 0.05 },
      bassNotes: { freq1: 55, q1: 2, range1: -6, threshold1: -26, freq2: 110, q2: 2, range2: -6, threshold2: -26 },
      liveDrums: { freq1: 60, range1: 4, threshold1: -26, freq4: 6000, range4: 4, threshold4: -34, attack: 0.002, release: 0.08 },
    },
  },
  amp: {
    gentle: {
      ampClean: { type: 0, drive: 0.15, low: 1, high: -2, presence: 0.35, cab: 1, mic: 0.5 },
      ampFunk: { type: 0, drive: 0.3, low: -3, mid: 1, high: 3, presence: 0.7, cab: 2, mic: 0.1 },
      ampChime: { type: 0, drive: 0.75, low: -2, mid: 2, high: 2, presence: 0.65, cab: 2, mic: 0.2 },
      ampBlues: { type: 1, drive: 0.2, low: 1, mid: 1, presence: 0.45, cab: 1, mic: 0.35 },
    },
    strong: {
      ampRock: { type: 1, drive: 0.55, low: 1, mid: 2, high: 1, presence: 0.55, cab: 3, mic: 0.25 },
      ampPunk: { type: 1, drive: 0.85, mid: 3, high: 2, presence: 0.6, cab: 3, mic: 0.2 },
      ampMetal: { type: 2, drive: 0.6, low: 3, mid: -4, high: 2, presence: 0.7, cab: 3, mic: 0.2 },
      ampSolo: { type: 2, drive: 0.7, low: -1, mid: 4, high: -2, presence: 0.35, cab: 3, mic: 0.5 },
    },
    basses: {
      ampBassRound: { type: 3, drive: 0.2, low: 2, high: -2, presence: 0.4, cab: 4, mic: 0.6 },
      ampBassGrit: { type: 3, drive: 0.75, mid: 3, high: 2, presence: 0.6, cab: 4, mic: 0.2 },
    },
    special: {
      ampPocket: { type: 1, drive: 0.65, low: -10, mid: 6, high: -3, presence: 0.4, cab: 1 },
      ampKeys: { type: 0, drive: 0.9, low: 1, high: -3, presence: 0.3, cab: 2, mic: 0.7 },
      ampWall: { type: 2, drive: 1, low: 4, high: -1, cab: 3, mic: 0.4 },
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
  // Los de un plugin van en su ventana.
  plugin: {},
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
