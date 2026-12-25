import { ChannelProcessor } from './channel.ts';
import { Engine } from './dsp.ts';
import type { WasmOptions } from './protocol.ts';

/** Un canal suelto, en su propio nodo. Los del programa van dentro del mezclador, en `master.worklet.ts`. */
class WasmProcessor extends AudioWorkletProcessor {
  private readonly engine: Engine;
  private readonly channel: ChannelProcessor;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.engine = new Engine((options.processorOptions as WasmOptions).wasm);
    this.channel = new ChannelProcessor(this.engine, this.port);
  }

  process(_in: Float32Array[][], [out]: Float32Array[][]): boolean {
    const frames = out[0].length;
    this.channel.feed();
    const over = this.engine.dsp.conduct_alone(this.channel.index, currentFrame, frames, Date.now()) !== 0;
    this.engine.copyTo(out, frames);
    if (over) this.channel.closed();
    return !over;
  }
}

registerProcessor('wasm-sampler', WasmProcessor);
