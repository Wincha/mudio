import type { InputChunk } from '../core/audio-take.ts';
import { SCOPE } from '../core/analyzer.ts';
import { LoadMeter } from '../core/console.ts';
import { TRACKS, type Levels, type ToMixer } from '../core/mixer.ts';
import { ChannelProcessor } from './channel.ts';
import { Engine } from './dsp.ts';
import { EVERYONE, followsOf, MAIL, movesOf, post, segmentOf } from './mail.ts';
import type { WasmOptions } from './protocol.ts';

/** Cada cuántos segundos se manda el nivel: una vez por fotograma. */
const REPORT = 1 / 60;
/** Frames de cada trozo de la entrada que se manda al grabar: unos 85 ms. */
const CHUNK = 4096;
/** Por debajo no se avisa: es silencio para el medidor. */
const SILENCE = 0.001;

/**
 * Todo lo que suena, en un solo nodo: los canales, el mezclador y el limitador. Un nodo por canal gastaba
 * más en pasar el sonido de uno a otro que en calcularlo. Lo dirige `conductor.rs`: aquí se le pasan los mensajes y se cuenta a
 * la página lo que pasa. Lo que entra por la primera entrada va directo a la general;
 * por la segunda llega la entrada de audio (el micro), que va a las pistas que la escuchan.
 */
class MasterProcessor extends AudioWorkletProcessor {
  private readonly engine: Engine;
  private readonly channels = new Map<number, ChannelProcessor>();
  private reported = 0;
  private watched = false;
  /** Los medidores de efectos que se ven: pista y ranura, seguidas. */
  private meters: number[] = [];
  private scopes: number[] = [];
  private latency = 0;
  /** Las pistas que escuchan la entrada de audio, con su lado: ver `ToMixer`. */
  private inputs: number[] = [];
  /** Lo que se está grabando de la entrada, hasta llenar un trozo. */
  private take?: { frame: number; filled: number; sides: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] };
  private capturing = false;
  /** Lo que se está grabando de la salida. */
  private tape?: { filled: number; sides: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] };
  private taping = false;
  private readonly load = new LoadMeter(sampleRate, 128, 0.5);

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.engine = new Engine((options.processorOptions as WasmOptions).wasm);
    this.port.onmessage = ({ data }: MessageEvent<ToMixer>) => this.receive(data);
  }

  private receive(data: ToMixer): void {
    const { dsp } = this.engine;
    /** `again`: ha cambiado algo que puede estar moviéndose solo, y hay que volver a ponerlo encima. */
    const touch = (again: boolean) => post(dsp, EVERYONE, MAIL.touch, [Number(again)]);
    if (data.type === 'channel') {
      const channel = new ChannelProcessor(this.engine, data.port);
      this.channels.set(channel.index, channel);
    } else if (data.type === 'track') {
      const [ll, lr, rl, rr] = data.gains;
      dsp.set_track(data.track, ll, lr, rl, rr);
      touch(true);
    } else if (data.type === 'automation') {
      post(dsp, EVERYONE, MAIL.automation, ...movesOf(data.sequence));
    } else if (data.type === 'follow') {
      post(dsp, EVERYONE, MAIL.follow, [data.places.length, ...data.places], ...followsOf(data.tables));
    } else if (data.type === 'transport') {
      post(dsp, EVERYONE, MAIL.transport, segmentOf(data.segment));
    } else if (data.type === 'sends') {
      dsp.clear_sends(data.track);
      for (const { track, gain } of data.sends) dsp.set_send(data.track, track, gain);
    } else if (data.type === 'effect') {
      const { track, slot, kind, wet, params } = data;
      dsp.set_effect(track, slot, kind);
      for (let i = 0; i < params.length; i++) dsp.set_effect_param(track, slot, i, params[i]);
      dsp.set_effect_wet(track, slot, wet);
      touch(true);
    } else if (data.type === 'impulse') {
      const { track, slot, sides } = data;
      const frames = sides[0].length;
      const ptr = dsp.effect_impulse(track, slot, frames);
      if (!ptr) return;
      const to = new Float32Array(dsp.memory.buffer, ptr, 2 * frames);
      sides.forEach((x, i) => to.set(x, i * frames));
      dsp.effect_impulse_ready(track, slot);
    } else if (data.type === 'swap') {
      dsp.swap_effects(data.track, data.a, data.b);
      touch(false);
    } else if (data.type === 'volume') {
      dsp.set_main_volume(data.volume);
      touch(false);
    } else if (data.type === 'ping') {
      this.tellLatency();
      this.port.postMessage('pong');
    } else if (data.type === 'meters') {
      this.meters = data.slots;
    } else if (data.type === 'scopes') {
      this.scopes = data.slots;
    } else if (data.type === 'capture') {
      this.capturing = data.on;
      if (!data.on) {
        this.sendTake();
        this.port.postMessage('captured');
      }
    } else if (data.type === 'tape') {
      this.taping = data.on;
      if (!data.on) {
        this.sendTape();
        this.port.postMessage('taped');
      }
    } else if (data.type === 'inputs') {
      this.inputs = data.inputs;
    } else {
      this.watched = data.on;
    }
  }

  process([input, audio]: Float32Array[][], [out]: Float32Array[][]): boolean {
    const began = Date.now();
    const { engine } = this;
    const frames = out[0].length;
    for (const channel of this.channels.values()) channel.feed();
    if (engine.dsp.conduct(currentFrame, frames) > 0) this.sweep();
    // Sin nada conectado, la entrada llega sin canales.
    if (input.length > 0) {
      const { out: sides } = engine;
      sides[0].set(input[0]);
      sides[1].set(input[1]);
      engine.dsp.mix_track(0, frames);
    }
    if (this.capturing) this.capture(audio, frames);
    // Siempre llega en estéreo: un micro mono suena igual en los dos lados.
    if (audio?.length > 0) {
      const { out: sides } = engine;
      for (let i = 0; i < this.inputs.length; i += 2) {
        const side = this.inputs[i + 1];
        sides[0].set(audio[side === 3 ? 1 : 0]);
        sides[1].set(audio[side === 2 ? 0 : 1]);
        engine.dsp.mix_track(this.inputs[i], frames);
      }
    }
    engine.dsp.conduct_end(frames, Date.now());
    this.tellLatency();
    engine.copyTo(out, frames);
    if (this.taping) {
      const tape = this.tape ??= { filled: 0, sides: [new Float32Array(CHUNK), new Float32Array(CHUNK)] };
      tape.sides.forEach((side, i) => side.set(out[i], tape.filled));
      tape.filled += frames;
      if (tape.filled + frames > CHUNK) this.sendTape();
    }
    if (currentTime - this.reported >= REPORT) {
      this.reported = currentTime;
      this.report();
    }
    const load = this.load.block(Date.now() - began);
    if (load !== undefined) this.port.postMessage({ load });
    return true;
  }

  /** Los canales que han acabado de cerrarse. */
  private sweep(): void {
    for (let i; (i = this.engine.dsp.take_closed()) >= 0;) {
      this.channels.get(i)?.closed();
      this.channels.delete(i);
    }
  }

  /** Avisa si cambia: también puede hacerlo un mando grabado. */
  private tellLatency(): void {
    const latency = this.engine.dsp.mix_latency();
    if (latency === this.latency) return;
    this.latency = latency;
    this.port.postMessage({ latency });
  }

  /** Guarda lo que entra. Sin nada conectado no se manda nada: será silencio. */
  private capture(audio: Float32Array[] | undefined, frames: number): void {
    if (!audio?.length) return this.sendTake();
    const take = this.take ??= { frame: currentFrame, filled: 0, sides: [new Float32Array(CHUNK), new Float32Array(CHUNK)] };
    take.sides.forEach((side, i) => side.set(audio[i], take.filled));
    take.filled += frames;
    if (take.filled + frames > CHUNK) this.sendTake();
  }
  private sendTape(): void {
    if (!this.tape) return;
    const { filled, sides: [l, r] } = this.tape;
    this.tape = undefined;
    this.port.postMessage({ output: [l.subarray(0, filled), r.subarray(0, filled)] }, [l.buffer, r.buffer]);
  }
  private sendTake(): void {
    if (!this.take) return;
    const { frame, filled, sides } = this.take;
    this.take = undefined;
    const input: InputChunk = { frame, sides: [sides[0].subarray(0, filled), sides[1].subarray(0, filled)] };
    this.port.postMessage({ input }, sides.map((x) => x.buffer));
  }

  private report(): void {
    const { dsp } = this.engine;
    const levels: Levels = [currentTime, dsp.take_peak(0), dsp.take_peak(1)];
    let any = Math.max(levels[1], levels[2]) > SILENCE;
    if (this.watched) {
      // Todas, aunque no les llegue nada: puede sonar la cola de un efecto.
      for (let track = 1; track < TRACKS; track++) {
        const l = dsp.take_track_peak(track, 0);
        const r = dsp.take_track_peak(track, 1);
        if (Math.max(l, r) <= SILENCE) continue;
        levels.push(track, l, r);
        any = true;
      }
    }
    if (any) this.port.postMessage(levels);
    // Siempre, aunque no suene nada: así vuelven a cero.
    if (this.meters.length > 0) {
      const meters: number[] = [];
      for (let i = 0; i < this.meters.length; i += 2) {
        const [track, slot] = [this.meters[i], this.meters[i + 1]];
        meters.push(track, slot, dsp.take_meter(track, slot));
      }
      this.port.postMessage({ meters });
    }
    for (let i = 0; i < this.scopes.length; i += 2) {
      const [track, slot] = [this.scopes[i], this.scopes[i + 1]];
      const at = dsp.take_scope(track, slot);
      if (!at) continue;
      const samples = new Float32Array(dsp.memory.buffer, at, 2 * SCOPE).slice();
      this.port.postMessage({ scope: [track, slot], samples, frame: currentFrame }, [samples.buffer]);
    }
  }
}

registerProcessor('master', MasterProcessor);
