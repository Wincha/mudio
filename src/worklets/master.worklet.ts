import { Engine } from './dsp.ts';
import type { WasmOptions } from './protocol.ts';

/**
 * Todo lo que suena, en un solo nodo: los canales, el mezclador y el limitador. Un nodo por canal gastaba más en pasar el sonido de
 * uno a otro que en calcularlo. Lo hace todo el motor, en Rust; esto solo lo une al navegador. Lo que entra por la primera entrada
 * va directo a la general; por la segunda llega la entrada de audio (el micro), que va a las pistas que la escuchan.
 */
class MasterProcessor extends AudioWorkletProcessor {
  private readonly engine: Engine;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    this.engine = new Engine((options.processorOptions as WasmOptions).wasm, this.port);
  }

  process([input, audio]: Float32Array[][], [out]: Float32Array[][]): boolean {
    const began = Date.now();
    const { engine } = this;
    const { dsp } = engine;
    const frames = out[0].length;
    engine.feed();
    dsp.conduct(currentFrame, frames);
    // Sin nada conectado, la entrada llega sin canales; con algo, siempre en estéreo: un micro mono suena igual en los dos lados.
    if (input.length > 0) {
      engine.sides('out').forEach((side, i) => side.set(input[i]));
      dsp.mix_track(0, frames);
    }
    const sound = audio?.length > 0;
    if (sound) engine.sides('in').forEach((side, i) => side.set(audio[i]));
    dsp.hear(frames, Number(sound));
    dsp.conduct_end(frames, Date.now());
    engine.copyTo(out, frames);
    dsp.report_load(Date.now() - began, frames);
    engine.report();
    return true;
  }
}

registerProcessor('master', MasterProcessor);
