import { LiveClock } from '../core/live-clock.ts';
import { StepSequencer, type Hit } from '../core/step-sequencer.ts';
import { MAX_VOICES, type LiveNote, type Note, type SampleData } from '../core/types.ts';
import type { ToProcessor, WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  begin_sample(frames: number, channels: number, sampleRate: number): number;
  chunk_ptr(): number;
  chunk_size(): number;
  push_chunk(count: number): void;
  commit_sample(): void;
  note_on(...params: number[]): void;
  set_params(...params: number[]): void;
  note_off(id: number, when: number): void;
  cut(when: number): void;
  set_gains(left: number, right: number): void;
  stop_all(): void;
  synth_init(): void;
  synth_param(param: number, value: number): void;
  synth_tune(semitones: number): void;
  synth_note_on(id: number, when: number, key: number, note: number, velocity: number, pan: number): void;
  out_ptr(channel: number): number;
  process(frame: number, frames: number): void;
}

/** Un sintetizador no tiene nota base: suena en la que se toca. */
const SYNTH_ROOT = 60;

class WasmProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private views: Float32Array[] = [];
  private closeFrame = Infinity;
  private nextFrame = currentFrame;
  private readonly clock = new LiveClock(sampleRate);
  private readonly sequencer = new StepSequencer(sampleRate);
  private stepNote?: LiveNote;
  /** El canal es un sintetizador. */
  private synth = false;
  private gains: [number, number] = [1, 1];
  /** La nota base, con el afinado ya restado. */
  private root = SYNTH_ROOT;
  private cut = false;
  /** Sample que está llegando: canal y frame por los que va. `null` mientras espera sitio. */
  private incoming?: { sample: SampleData; at: { channel: number; frame: number } | null };
  private lastCut = -1;
  private readonly hit: Hit = (frame, stepSeconds, events, i) => {
    if (!this.stepNote) return;
    const length = events[i + 1];
    // Solo cortan los pasos del rack, y una vez por golpe: lo que suena a la vez no se corta entre sí.
    if (this.cut && length === 0 && frame !== this.lastCut) {
      this.dsp.cut(frame / sampleRate);
      this.lastCut = frame;
    }
    const key = (length || 1) * stepSeconds;
    this.play(this.stepNote, frame / sampleRate, key, events[i + 2], events[i + 3], events[i + 4]);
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

  private play(
    n: Note | LiveNote, when: number, key = 'key' in n ? n.key : Infinity, note = n.note, velocity = n.velocity, pan = 0,
  ): void {
    const live = 'id' in n ? n : undefined;
    if (this.synth) return this.dsp.synth_note_on(live?.id ?? -1, when, Math.min(n.duration, key), note, velocity, pan);
    const { attack, decay, sustain, release } = n.adsr;
    this.dsp.note_on(live?.id ?? -1, when, n.duration, note, n.root, velocity, n.start, n.end,
      live?.adsr.delay ?? 0, attack, live?.adsr.hold ?? 0, decay, sustain, release, live?.declick ?? 0, pan, key, Number(live?.gated ?? true));
  }

  /** Copia un trozo del sample nuevo. Entero y de golpe, uno largo pararía el audio. */
  private feed(): void {
    const { dsp, incoming } = this;
    if (!incoming) return;
    const { channels, sampleRate: rate } = incoming.sample;
    const frames = channels[0].length;
    if (!incoming.at) {
      if (!dsp.begin_sample(frames, channels.length, rate)) return;
      incoming.at = { channel: 0, frame: 0 };
    }
    const { at } = incoming;
    let space = dsp.chunk_size();
    while (space > 0 && at.channel < channels.length) {
      const part = channels[at.channel].subarray(at.frame, at.frame + space);
      new Float32Array(dsp.memory.buffer, dsp.chunk_ptr(), part.length).set(part);
      dsp.push_chunk(part.length);
      space -= part.length;
      at.frame += part.length;
      if (at.frame < frames) continue;
      at.channel++;
      at.frame = 0;
    }
    if (at.channel < channels.length) return;
    dsp.commit_sample();
    this.incoming = undefined;
  }

  private receive(msg: ToProcessor): void {
    if (msg.type === 'note') {
      this.play(msg.note, msg.pressedAt === undefined ? msg.note.when : this.liveTime(msg.pressedAt));
    } else if (msg.type === 'gains') {
      this.gains = [msg.left, msg.right];
      this.dsp.set_gains(msg.left, msg.right);
    } else if (msg.type === 'steps') {
      this.sequencer.sequence = msg.sequence;
      this.stepNote = msg.note;
      this.cut = msg.cut;
    } else if (msg.type === 'transport') {
      if (msg.segment) {
        this.sequencer.addSegment(msg.segment);
      } else {
        this.sequencer.stop();
        this.dsp.stop_all();
      }
    } else if (msg.type === 'params') {
      const { root, end, gated, envelope: e } = msg.params;
      this.root = root;
      this.dsp.synth_tune(SYNTH_ROOT - root);
      this.dsp.set_params(root, end, e.delay, e.attack, e.hold, e.decay, e.sustain, e.release, Number(gated));
    } else if (msg.type === 'synth') {
      const synth = msg.params !== null;
      if (synth !== this.synth) this.dsp.stop_all();
      if (synth && !this.synth) {
        this.dsp.synth_init();
        this.dsp.set_gains(...this.gains);
        this.dsp.synth_tune(SYNTH_ROOT - this.root);
      }
      this.synth = synth;
      msg.params?.forEach((value, i) => this.dsp.synth_param(i, value));
    } else if (msg.type === 'off') {
      this.dsp.note_off(msg.id, msg.pressedAt === undefined ? 0 : this.liveTime(msg.pressedAt));
    } else if (msg.type === 'sample') {
      const { channels, sampleRate: rate } = msg.sample;
      const frames = channels[0].length;
      const ptr = this.dsp.alloc_sample(frames, channels.length, rate);
      const pcm = new Float32Array(this.dsp.memory.buffer, ptr, frames * channels.length);
      channels.forEach((c, i) => pcm.set(c, i * frames));
    } else if (msg.type === 'swap') {
      this.incoming = { sample: msg.sample, at: null };
      // Uno corto queda puesto ya, antes de la próxima nota.
      this.feed();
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
    this.feed();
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
