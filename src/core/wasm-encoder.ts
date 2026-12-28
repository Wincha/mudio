import type { SampleData } from './types.ts';

/** Lo que tienen en común los codificadores de `crates/`: el audio entra a tandas y el principio del archivo sale el último. */
interface Encoder {
  memory: WebAssembly.Memory;
  /** `quality` es lo que elija cada uno: los bits por muestra o el caudal. */
  start(rate: number, channels: number, quality: number): number;
  /** Muestras por canal que caben en cada tanda. */
  chunk(): number;
  input(session: number): number;
  push(session: number, frames: number): bigint;
  /** Lo que le quede dentro, si se guarda algo. */
  finish?(session: number): bigint;
  header(session: number): bigint;
}

export interface Encoded { header: Uint8Array<ArrayBuffer>; parts: Uint8Array<ArrayBuffer>[] }
export interface EncodeOptions {
  signal?: AbortSignal;
  /** De 0 a 1. */
  progress?(done: number): void;
  /** El sample ya no hace falta fuera: se pasa al otro hilo sin copiarlo, que en una canción larga son cientos de megas. */
  last?: boolean;
}

/** Codifica con el módulo de `url`, en otro hilo. */
export function encodeWith(url: string, sample: SampleData, quality: number, { signal, progress, last }: EncodeOptions = {}): Promise<Encoded> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('../worklets/encode.worker.ts', import.meta.url), { type: 'module' });
  let stop = () => {};
  return new Promise<Encoded>((resolve, reject) => {
    stop = () => reject(signal!.reason as Error);
    signal?.addEventListener('abort', stop);
    worker.onmessage = ({ data }: MessageEvent<number | Encoded>) => (typeof data === 'number' ? progress?.(data) : resolve(data));
    worker.onerror = (e) => reject(new Error(e.message));
    // Los canales pueden ser trozos de una misma memoria.
    const memory = last ? [...new Set(sample.channels.map((c) => c.buffer))].filter((b) => b instanceof ArrayBuffer) : [];
    worker.postMessage({ url: new URL(url, location.href).href, sample, quality }, memory);
  }).finally(() => {
    signal?.removeEventListener('abort', stop);
    worker.terminate();
  });
}

/** Lo mismo, en el hilo donde se llama. */
export async function encodeHere(url: string, { channels, sampleRate }: SampleData, quality: number, progress: (done: number) => void): Promise<Encoded> {
  const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer());
  const wasm = instance.exports as unknown as Encoder;
  const session = wasm.start(sampleRate, channels.length, quality);
  const take = (result: bigint) => {
    const both = BigInt.asUintN(64, result);
    // Una copia: la memoria se reutiliza en la tanda siguiente.
    return new Uint8Array(wasm.memory.buffer as ArrayBuffer, Number(both >> 32n), Number(both & 0xffffffffn)).slice();
  };
  const size = wasm.chunk();
  const at = wasm.input(session) >>> 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (let from = 0; from < channels[0].length; from += size) {
    const frames = Math.min(size, channels[0].length - from);
    channels.forEach((pcm, c) => new Float32Array(wasm.memory.buffer, at + c * size * 4, frames).set(pcm.subarray(from, from + frames)));
    parts.push(take(wasm.push(session, frames)));
    progress((from + frames) / channels[0].length);
  }
  if (wasm.finish) parts.push(take(wasm.finish(session)));
  return { header: take(wasm.header(session)), parts };
}
