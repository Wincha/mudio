import { MAX_VOICES } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  note_on(...params: number[]): void;
  set_params(...params: number[]): void;
  note_off(id: number): void;
  stop_all(): void;
  out_ptr(channel: number): number;
  process(frame: number, frames: number): void;
}

class WasmProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private views: Float32Array[] = [];
  private closeFrame = Infinity;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const module = new WebAssembly.Module((options.processorOptions as WasmOptions).wasm);
    this.dsp = new WebAssembly.Instance(module).exports as unknown as Dsp;
    this.dsp.init(sampleRate, MAX_VOICES);
    this.port.onmessage = ({ data }: MessageEvent<ToProcessor>) => this.receive(data);
  }

  private receive(msg: ToProcessor): void {
    if (msg.type === 'note') {
      const { when, duration, note, root, velocity, start, end } = msg.note;
      const live = 'id' in msg.note ? msg.note : undefined;
      const { attack, decay, sustain, release } = msg.note.adsr;
      this.dsp.note_on(live?.id ?? -1, when, duration, note, root, velocity, start, end,
        live?.adsr.delay ?? 0, attack, live?.adsr.hold ?? 0, decay, sustain, release, live?.declick ?? 0);
    } else if (msg.type === 'params') {
      const { root, end, envelope: e } = msg.params;
      this.dsp.set_params(root, end, e.delay, e.attack, e.hold, e.decay, e.sustain, e.release);
    } else if (msg.type === 'off') {
      this.dsp.note_off(msg.id);
    } else if (msg.type === 'sample') {
      const { channels, sampleRate: rate } = msg.sample;
      const frames = channels[0].length;
      const ptr = this.dsp.alloc_sample(frames, channels.length, rate);
      const pcm = new Float32Array(this.dsp.memory.buffer, ptr, frames * channels.length);
      channels.forEach((c, i) => pcm.set(c, i * frames));
    } else if (msg.type === 'stop') {
      this.dsp.stop_all();
    } else if (msg.type === 'close') {
      this.dsp.stop_all();
      this.closeFrame = currentFrame + 0.05 * sampleRate;
    } else {
      this.port.postMessage('pong');
    }
  }

  process(_in: Float32Array[][], [out]: Float32Array[][]): boolean {
    const frames = out[0].length;
    this.dsp.process(currentFrame, frames);
    // Al crecer la memoria WASM, las vistas anteriores quedan con longitud 0.
    if (this.views[0]?.length !== frames) {
      this.views = [0, 1].map((c) => new Float32Array(this.dsp.memory.buffer, this.dsp.out_ptr(c), frames));
    }
    out[0].set(this.views[0]);
    out[1].set(this.views[1]);
    if (currentFrame < this.closeFrame) return true;
    this.port.postMessage('closed');
    return false;
  }
}

registerProcessor('wasm-sampler', WasmProcessor);
