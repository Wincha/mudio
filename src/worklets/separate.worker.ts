import { stemBits, STEMS, type Stem, type Stems } from '../core/separate.ts';
import type { SampleData } from '../core/types.ts';
import wasmUrl from '../wasm/dsp.wasm?url';

export interface SeparateJob { sample: SampleData; stems: readonly Stem[] }
export type SeparateNews = { done: number } | { stems: Stems } | { error: string };

interface Separator {
  memory: WebAssembly.Memory;
  render_begin(frames: number, channels: number, rate: number): void;
  render_ptr(channel: number): number;
  separate_begin(wanted: number): void;
  separate_step(): number;
  separate_ptr(stem: number, channel: number): number;
}

// Con los tipos del DOM, `self` es una ventana.
const port = self as unknown as {
  onmessage: (e: MessageEvent<SeparateJob>) => void;
  postMessage(message: SeparateNews, transfer?: Transferable[]): void;
};

/** Un encargo por hilo. */
port.onmessage = async ({ data: { sample: { channels, sampleRate }, stems } }) => {
  try {
    const { instance } = await WebAssembly.instantiateStreaming(fetch(wasmUrl));
    const dsp = instance.exports as unknown as Separator;
    const frames = channels[0].length;
    // Con mucha memoria, las direcciones pasan de lo que cabe en un entero con signo.
    const view = (ptr: number) => new Float32Array(dsp.memory.buffer as ArrayBuffer, ptr >>> 0, frames);
    dsp.render_begin(frames, channels.length, sampleRate);
    channels.forEach((x, c) => view(dsp.render_ptr(c)).set(x));
    dsp.separate_begin(stemBits(stems));
    let told = 0;
    for (let done = 0; done < 1;) {
      done = dsp.separate_step();
      if (done - told < 0.01) continue;
      told = done;
      port.postMessage({ done });
    }
    const out = Object.fromEntries(stems.map((stem) =>
      [stem, { sampleRate, channels: channels.map((_, c) => view(dsp.separate_ptr(STEMS.indexOf(stem), c)).slice()) }])) as Record<Stem, SampleData>;
    port.postMessage({ stems: out }, Object.values(out).flatMap((s) => s.channels.map((x) => x.buffer)));
  } catch (e) {
    port.postMessage({ error: (e as Error).message });
  }
};
