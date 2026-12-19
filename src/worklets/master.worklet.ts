import type { WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  out_ptr(channel: number): number;
  limit(frames: number): void;
}

/** Salida general: suma lo que le llega y lo pasa por el limitador. */
class MasterProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private readonly views: Float32Array[];

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const module = new WebAssembly.Module((options.processorOptions as WasmOptions).wasm);
    this.dsp = new WebAssembly.Instance(module).exports as unknown as Dsp;
    this.dsp.init(sampleRate, 0);
    // Nada reserva memoria después de `init`, así que las vistas no caducan.
    this.views = [0, 1].map((c) => new Float32Array(this.dsp.memory.buffer, this.dsp.out_ptr(c), 4096));
  }

  process([input]: Float32Array[][], [out]: Float32Array[][]): boolean {
    const frames = out[0].length;
    // Sin nada conectado, la entrada llega sin canales.
    if (input.length === 0) return true;
    this.views.forEach((v, c) => v.set(input[c]));
    this.dsp.limit(frames);
    this.views.forEach((v, c) => out[c].set(v.subarray(0, frames)));
    return true;
  }
}

registerProcessor('master', MasterProcessor);
