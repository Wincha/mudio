import type { Levels, ToMixer } from '../core/mixer.ts';
import type { WasmOptions } from './protocol.ts';

interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number, maxVoices: number): void;
  out_ptr(channel: number): number;
  set_track(track: number, ll: number, lr: number, rl: number, rr: number): void;
  clear_sends(track: number): void;
  set_send(track: number, to: number, gain: number): void;
  set_effect(track: number, slot: number, kind: number): void;
  set_effect_param(track: number, slot: number, param: number, value: number): void;
  set_effect_wet(track: number, slot: number, wet: number): void;
  swap_effects(track: number, a: number, b: number): void;
  mix_track(track: number, frames: number): void;
  mix_end(frames: number): void;
  take_peak(channel: number): number;
  take_track_peak(track: number, channel: number): number;
}

/** Cada cuántos segundos se manda el nivel: una vez por fotograma. */
const REPORT = 1 / 60;
/** Por debajo no se avisa: es silencio para el medidor. */
const SILENCE = 0.001;

/** Mezclador y salida general: cada entrada es una pista; las suma, las pasa por el limitador y manda su nivel. */
class MasterProcessor extends AudioWorkletProcessor {
  private readonly dsp: Dsp;
  private views: Float32Array[] = [];
  private reported = 0;
  private watched = false;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const module = new WebAssembly.Module((options.processorOptions as WasmOptions).wasm);
    this.dsp = new WebAssembly.Instance(module).exports as unknown as Dsp;
    this.dsp.init(sampleRate, 0);
    this.port.onmessage = ({ data }: MessageEvent<ToMixer>) => this.receive(data);
  }

  private receive(data: ToMixer): void {
    const { dsp } = this;
    if (data.type === 'track') {
      const [ll, lr, rl, rr] = data.gains;
      dsp.set_track(data.track, ll, lr, rl, rr);
    } else if (data.type === 'sends') {
      dsp.clear_sends(data.track);
      for (const { track, gain } of data.sends) dsp.set_send(data.track, track, gain);
    } else if (data.type === 'effect') {
      const { track, slot, kind, wet, params } = data;
      dsp.set_effect(track, slot, kind);
      for (let i = 0; i < params.length; i++) dsp.set_effect_param(track, slot, i, params[i]);
      dsp.set_effect_wet(track, slot, wet);
    } else if (data.type === 'swap') {
      dsp.swap_effects(data.track, data.a, data.b);
    } else if (data.type === 'ping') {
      this.port.postMessage('pong');
    } else {
      this.watched = data.on;
    }
  }

  process(inputs: Float32Array[][], [out]: Float32Array[][]): boolean {
    const frames = out[0].length;
    // Un efecto nuevo puede ampliar la memoria, y entonces las vistas que había se quedan vacías.
    if (!this.views[0]?.length) this.views = [0, 1].map((c) => new Float32Array(this.dsp.memory.buffer, this.dsp.out_ptr(c), 4096));
    const [left, right] = this.views;
    for (let track = 0; track < inputs.length; track++) {
      const input = inputs[track];
      // Sin nada conectado, la entrada llega sin canales.
      if (input.length === 0) continue;
      left.set(input[0]);
      right.set(input[1]);
      this.dsp.mix_track(track, frames);
    }
    this.dsp.mix_end(frames);
    for (let i = 0; i < frames; i++) {
      out[0][i] = left[i];
      out[1][i] = right[i];
    }
    if (currentTime - this.reported >= REPORT) {
      this.reported = currentTime;
      this.report(inputs);
    }
    return true;
  }

  private report(inputs: Float32Array[][]): void {
    const { dsp } = this;
    const levels: Levels = [currentTime, dsp.take_peak(0), dsp.take_peak(1)];
    let any = Math.max(levels[1], levels[2]) > SILENCE;
    if (this.watched) {
      // También las que no tienen nada conectado: puede sonar la cola de un efecto.
      for (let track = 1; track < inputs.length; track++) {
        const l = dsp.take_track_peak(track, 0);
        const r = dsp.take_track_peak(track, 1);
        if (Math.max(l, r) <= SILENCE) continue;
        levels.push(track, l, r);
        any = true;
      }
    }
    if (any) this.port.postMessage(levels);
  }
}

registerProcessor('master', MasterProcessor);
