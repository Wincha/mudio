import type { WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  out_ptr(channel: number): number;
  limit(frames: number): void;
  take_peak(channel: number): number;
}

/** Cada cuántos segundos se manda el nivel: una vez por fotograma. */
const REPORT = 1 / 60;
/** Por debajo no se avisa: es silencio para el medidor. */
const SILENCE = 0.001;

/** Salida general: suma lo que le llega, lo pasa por el limitador y manda su nivel: `[instante, izquierdo, derecho]`. */
class MasterProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private readonly views: Float32Array[];
  private reported = 0;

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
    if (currentTime - this.reported >= REPORT) {
      this.reported = currentTime;
      const left = this.dsp.take_peak(0);
      const right = this.dsp.take_peak(1);
      if (Math.max(left, right) > SILENCE) this.port.postMessage([currentTime, left, right]);
    }
    return true;
  }
}

registerProcessor('master', MasterProcessor);
