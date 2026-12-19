import { MAX_VOICES, playbackRate, type Note, type SampleData } from './types.ts';

const ATTACK = 0;
const DECAY = 1;
const SUSTAIN = 2;
const RELEASE = 3;

class Voice {
  active = false;
  order = 0;
  startFrame = 0;
  pos = 0;
  endPos = 0;
  rate = 1;
  gain = 1;
  gateLeft = 0;
  stage = ATTACK;
  stageLeft = 0;
  level = 0;
  inc = 0;
  decay = 0;
  sustain = 1;
  release = 0;

  enter(stage: number): void {
    this.stage = stage;
    if (stage === DECAY) {
      this.level = 1;
      if (this.decay > 0) {
        this.stageLeft = this.decay;
        this.inc = (this.sustain - 1) / this.decay;
        return;
      }
      stage = this.stage = SUSTAIN;
    }
    if (stage === SUSTAIN) {
      this.level = this.sustain;
      this.inc = 0;
      this.stageLeft = Infinity;
    } else if (stage === RELEASE) {
      if (this.release > 0) {
        this.stageLeft = this.release;
        this.inc = -this.level / this.release;
      } else {
        this.active = false;
      }
    }
  }
}

/**
 * Sampler polifónico. Corre en el hilo de audio: `process` y `noteOn` no
 * asignan memoria. `crates/dsp/src/sampler.rs` es el mismo algoritmo en Rust.
 */
export class Sampler {
  private readonly voices: Voice[];
  private left = new Float32Array(0);
  private right = new Float32Array(0);
  private sampleRate = 0;
  private counter = 0;

  constructor(private readonly outRate: number, maxVoices = MAX_VOICES) {
    this.voices = Array.from({ length: maxVoices }, () => new Voice());
  }

  get activeVoices(): number {
    let n = 0;
    for (const v of this.voices) if (v.active) n++;
    return n;
  }

  setSample(sample: SampleData): void {
    this.stopAll();
    this.left = sample.channels[0];
    this.right = sample.channels[1] ?? sample.channels[0];
    this.sampleRate = sample.sampleRate;
  }

  stopAll(): void {
    for (const v of this.voices) v.active = false;
  }

  noteOn(n: Note): void {
    const v = this.allocate();
    v.active = true;
    v.order = this.counter++;
    v.startFrame = Math.round(n.when * this.outRate);
    v.pos = Math.max(0, Math.round(n.start * this.sampleRate));
    v.endPos = Math.min(this.left.length, Math.round(n.end * this.sampleRate));
    v.rate = (playbackRate(n.note, n.root) * this.sampleRate) / this.outRate;
    v.gain = n.velocity;
    v.gateLeft = Math.round(n.duration * this.outRate);
    v.decay = Math.round(n.adsr.decay * this.outRate);
    v.sustain = n.adsr.sustain;
    v.release = Math.round(n.adsr.release * this.outRate);
    const attack = Math.round(n.adsr.attack * this.outRate);
    if (attack > 0) {
      v.stage = ATTACK;
      v.level = 0;
      v.stageLeft = attack;
      v.inc = 1 / attack;
    } else {
      v.enter(DECAY);
    }
  }

  /** Suma las voces activas en `outL` y `outR`. `frame` es el primer frame del bloque. */
  process(outL: Float32Array, outR: Float32Array, frame: number): void {
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (v.active && v.startFrame < frame + outL.length) this.renderVoice(v, outL, outR, frame);
    }
  }

  private allocate(): Voice {
    let oldest = this.voices[0];
    for (let i = 0; i < this.voices.length; i++) {
      const v = this.voices[i];
      if (!v.active) return v;
      if (v.order < oldest.order) oldest = v;
    }
    return oldest;
  }

  private renderVoice(v: Voice, outL: Float32Array, outR: Float32Array, frame: number): void {
    const { left, right } = this;
    const last = left.length - 1;
    const stereo = left !== right;
    const { rate, gain } = v;
    let i = Math.max(0, v.startFrame - frame);
    // Una vez empezada, la voz continúa siempre desde el principio del bloque.
    v.startFrame = -Infinity;

    while (v.active && i < outL.length) {
      if (v.gateLeft === 0 && v.stage !== RELEASE) {
        v.enter(RELEASE);
        continue;
      }
      const sampleLeft = Math.ceil((v.endPos - v.pos) / rate);
      if (sampleLeft <= 0) {
        v.active = false;
        break;
      }
      let count = Math.min(outL.length - i, v.stageLeft, sampleLeft);
      if (v.stage !== RELEASE) count = Math.min(count, v.gateLeft);

      let { pos, level } = v;
      const { inc } = v;
      for (const stop = i + count; i < stop; i++) {
        const k = Math.floor(pos);
        const t = pos - k;
        const k0 = k > 0 ? k - 1 : 0;
        const k2 = k < last ? k + 1 : last;
        const k3 = k + 1 < last ? k + 2 : last;
        const g = level * gain;
        const l = hermite(left[k0], left[k], left[k2], left[k3], t) * g;
        outL[i] += l;
        outR[i] += stereo ? hermite(right[k0], right[k], right[k2], right[k3], t) * g : l;
        pos += rate;
        level += inc;
      }
      v.pos = pos;
      v.level = level;
      v.stageLeft -= count;
      if (v.stage !== RELEASE) v.gateLeft -= count;
      if (v.stageLeft === 0) {
        if (v.stage === RELEASE) v.active = false;
        else v.enter(v.stage + 1);
      }
    }
  }
}

/** Interpolación cúbica de 4 puntos (Catmull-Rom). */
function hermite(a: number, b: number, c: number, d: number, t: number): number {
  const c1 = 0.5 * (c - a);
  const c2 = a - 2.5 * b + 2 * c - 0.5 * d;
  const c3 = 0.5 * (d - a) + 1.5 * (b - c);
  return ((c3 * t + c2) * t + c1) * t + b;
}
