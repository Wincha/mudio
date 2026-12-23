import type { TunedNote } from '../core/retune.ts';
import type { SampleData } from '../core/types.ts';
import wasmUrl from '../wasm/dsp.wasm?url';

export interface RenderJob {
  id: number;
  sample: SampleData;
  /** Las notas de una voz que se mueven de tono, antes de lo demás. */
  notes?: readonly TunedNote[];
  /** Un valor por efecto, en el orden del motor; o cómo estirarlo. Sin nada, solo las notas. */
  params?: number[] | { mode: number; ratio: number; shift: number };
}
export type RenderResult = { id: number; sample: SampleData } | { id: number; error: string };

interface Renderer {
  memory: WebAssembly.Memory;
  render_begin(frames: number, channels: number, rate: number): void;
  render_ptr(channel: number): number;
  render_param(param: number, value: number): void;
  render_note(start: number, end: number, pitch: number, to: number, keep: number): void;
  render_retune(): void;
  render_run(): number;
  render_stretch(mode: number, ratio: number, shift: number): number;
  render_channels(): number;
}

// Con los tipos del DOM, `self` es una ventana.
const port = self as unknown as {
  onmessage: (e: MessageEvent<RenderJob>) => void;
  postMessage(message: RenderResult, transfer?: Transferable[]): void;
};

let module: Promise<WebAssembly.Module> | undefined;

port.onmessage = async ({ data: { id, sample, notes, params } }) => {
  try {
    module ??= WebAssembly.compileStreaming(fetch(wasmUrl));
    // Una instancia por trabajo: la memoria de WASM crece, pero no se devuelve.
    const dsp = (await WebAssembly.instantiate(await module)).exports as unknown as Renderer;
    const { channels, sampleRate } = sample;
    dsp.render_begin(channels[0].length, channels.length, sampleRate);
    if (Array.isArray(params)) params.forEach((value, i) => dsp.render_param(i, value));
    const view = (c: number, frames: number) => new Float32Array(dsp.memory.buffer, dsp.render_ptr(c), frames);
    channels.forEach((pcm, c) => view(c, pcm.length).set(pcm));
    if (notes) {
      for (const n of notes) dsp.render_note(n.start, n.end, n.pitch, n.to, n.keep);
      dsp.render_retune();
    }
    const frames = !params ? channels[0].length : Array.isArray(params) ? dsp.render_run() : dsp.render_stretch(params.mode, params.ratio, params.shift);
    const out = Array.from({ length: dsp.render_channels() }, (_, c) => view(c, frames).slice());
    port.postMessage({ id, sample: { sampleRate, channels: out } }, out.map((c) => c.buffer));
  } catch (e) {
    module = undefined;
    port.postMessage({ id, error: (e as Error).message });
  }
};
