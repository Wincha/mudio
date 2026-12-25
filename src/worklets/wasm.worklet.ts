import { Engine } from './dsp.ts';
import type { WasmOptions } from './protocol.ts';

/** Un canal suelto, en su propio nodo. Los del programa van dentro del mezclador, en `master.worklet.ts`. */
class WasmProcessor extends AudioWorkletProcessor {
  private readonly engine: Engine;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.engine = new Engine((options.processorOptions as WasmOptions).wasm, this.port);
  }

  process(_in: Float32Array[][], [out]: Float32Array[][]): boolean {
    const { engine } = this;
    const frames = out[0].length;
    engine.feed();
    const over = engine.dsp.conduct_alone(0, currentFrame, frames, Date.now()) !== 0;
    engine.copyTo(out, frames);
    engine.report();
    return !over;
  }
}

registerProcessor('wasm-sampler', WasmProcessor);
