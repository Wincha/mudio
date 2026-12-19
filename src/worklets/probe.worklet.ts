import type { FromProbe, ToProbe } from './protocol.ts';

const THRESHOLD = 1e-4;

/** Sonda transparente: detecta el primer frame con sonido y el mayor salto entre frames. */
class ProbeProcessor extends AudioWorkletProcessor {
  private armed = false;
  private blocks = 0;
  private maxStep = 0;
  private peak = 0;
  private last = 0;
  private fresh = true;

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToProbe>) => {
      if (data.type === 'arm') this.armed = true;
      else if (data.type === 'read') {
        this.send({ type: 'stats', blocks: this.blocks, maxStep: this.maxStep, peak: this.peak });
      } else {
        this.blocks = this.maxStep = this.peak = 0;
        this.fresh = true;
      }
    };
  }

  private send(msg: FromProbe): void {
    this.port.postMessage(msg);
  }

  process([input]: Float32Array[][], [output]: Float32Array[][]): boolean {
    const x = input[0];
    if (!x) return true;
    input.forEach((c, i) => output[i]?.set(c));
    this.blocks++;
    for (let i = 0; i < x.length; i++) {
      const a = Math.abs(x[i]);
      if (this.armed && a > THRESHOLD) {
        this.armed = false;
        this.send({ type: 'onset', time: (currentFrame + i) / sampleRate });
      }
      if (a > this.peak) this.peak = a;
      const step = Math.abs(x[i] - this.last);
      if (!this.fresh && step > this.maxStep) this.maxStep = step;
      this.last = x[i];
      this.fresh = false;
    }
    return true;
  }
}

registerProcessor('probe', ProbeProcessor);
