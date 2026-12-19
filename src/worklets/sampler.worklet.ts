import { Sampler } from '../core/sampler.ts';
import type { ToProcessor } from './protocol.ts';

class SamplerProcessor extends AudioWorkletProcessor {
  private readonly sampler = new Sampler(sampleRate);

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToProcessor>) => {
      if (data.type === 'note') this.sampler.noteOn(data.note);
      else if (data.type === 'sample') this.sampler.setSample(data.sample);
      else if (data.type === 'stop') this.sampler.stopAll();
      else this.port.postMessage('pong');
    };
  }

  process(_in: Float32Array[][], [out]: Float32Array[][]): boolean {
    this.sampler.process(out[0], out[1], currentFrame);
    return true;
  }
}

registerProcessor('ts-sampler', SamplerProcessor);
