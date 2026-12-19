import { LiveClock } from '../core/live-clock.ts';
import { StepSequencer } from '../core/step-sequencer.ts';
import { MAX_VOICES, type LiveNote, type Note } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  note_on(...params: number[]): void;
  set_params(...params: number[]): void;
  note_off(id: number, when: number): void;
  cut(when: number): void;
  set_gains(left: number, right: number): void;
  stop_all(): void;
  out_ptr(channel: number): number;
  process(frame: number, frames: number): void;
}

class WasmProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private views: Float32Array[] = [];
  private closeFrame = Infinity;
  private nextFrame = currentFrame;
  private readonly clock = new LiveClock(sampleRate);
  private readonly sequencer = new StepSequencer(sampleRate);
  private stepNote?: LiveNote;
  private gate = false;
  private cut = false;
  private readonly hit = (frame: number, stepSeconds: number, times: number) => {
    if (!this.stepNote) return;
    if (this.cut) this.dsp.cut(frame / sampleRate);
    // Cortándose a sí mismo, dos golpes a la vez son uno.
    for (let i = this.cut ? 1 : times; i > 0; i--) {
      this.play(this.stepNote, frame / sampleRate, this.gate ? stepSeconds : Infinity);
    }
  };

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const module = new WebAssembly.Module((options.processorOptions as WasmOptions).wasm);
    this.dsp = new WebAssembly.Instance(module).exports as unknown as Dsp;
    this.dsp.init(sampleRate, MAX_VOICES);
    this.port.onmessage = ({ data }: MessageEvent<ToProcessor>) => this.receive(data);
  }

  /** Instante, en segundos, en que debe oírse lo pulsado a esa hora. */
  private liveTime(pressedAt: number): number {
    return this.clock.frameAt(pressedAt, this.nextFrame) / sampleRate;
  }

  private play(n: Note | LiveNote, when: number, duration = n.duration): void {
    const live = 'id' in n ? n : undefined;
    const { attack, decay, sustain, release } = n.adsr;
    this.dsp.note_on(live?.id ?? -1, when, duration, n.note, n.root, n.velocity, n.start, n.end,
      live?.adsr.delay ?? 0, attack, live?.adsr.hold ?? 0, decay, sustain, release, live?.declick ?? 0);
  }

  private receive(msg: ToProcessor): void {
    if (msg.type === 'note') {
      this.play(msg.note, msg.pressedAt === undefined ? msg.note.when : this.liveTime(msg.pressedAt));
    } else if (msg.type === 'gains') {
      this.dsp.set_gains(msg.left, msg.right);
    } else if (msg.type === 'steps') {
      this.sequencer.steps = msg.sequence.steps;
      this.sequencer.offset = msg.sequence.offset;
      this.stepNote = msg.note;
      this.gate = msg.gate;
      this.cut = msg.cut;
    } else if (msg.type === 'transport') {
      if (msg.segment) {
        this.sequencer.addSegment(msg.segment);
      } else {
        this.sequencer.stop();
        this.dsp.stop_all();
      }
    } else if (msg.type === 'params') {
      const { root, end, envelope: e } = msg.params;
      this.dsp.set_params(root, end, e.delay, e.attack, e.hold, e.decay, e.sustain, e.release);
    } else if (msg.type === 'off') {
      this.dsp.note_off(msg.id, msg.pressedAt === undefined ? 0 : this.liveTime(msg.pressedAt));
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
    this.sequencer.process(currentFrame, frames, this.hit);
    this.dsp.process(currentFrame, frames);
    this.nextFrame = currentFrame + frames;
    this.clock.observe(this.nextFrame, Date.now());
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
