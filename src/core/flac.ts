import type { ProjectInfo } from './project-state.ts';
import { flacTags } from './tags.ts';
import type { SampleData } from './types.ts';

interface Flac {
  memory: WebAssembly.Memory;
  start(rate: number, channels: number, bits: number): number;
  /** Muestras por canal que caben en cada tanda. */
  chunk(): number;
  input(session: number): number;
  push(session: number, frames: number): bigint;
  header(session: number): bigint;
}

async function load(): Promise<Flac> {
  const { default: url } = await import('../wasm/flac.wasm?url');
  const { instance } = await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer());
  return instance.exports as unknown as Flac;
}

/** FLAC: sin pérdida, y bastante más pequeño que un WAV. El codificador está en `crates/flac` y se descarga al usarlo. */
/** Con `info`, la información del proyecto va en comentarios Vorbis. */
export async function encodeFlac({ channels, sampleRate }: SampleData, bits: 16 | 24, info?: ProjectInfo): Promise<Blob> {
  const wasm = await load();
  const session = wasm.start(sampleRate, channels.length, bits);
  const take = (result: bigint) => {
    const both = BigInt.asUintN(64, result);
    // Una copia: la memoria se reutiliza en la tanda siguiente.
    return new Uint8Array(wasm.memory.buffer as ArrayBuffer, Number(both >> 32n), Number(both & 0xffffffffn)).slice();
  };
  const size = wasm.chunk();
  const at = wasm.input(session) >>> 0;
  const parts: BlobPart[] = [];
  for (let from = 0; from < channels[0].length; from += size) {
    const frames = Math.min(size, channels[0].length - from);
    channels.forEach((pcm, c) => new Float32Array(wasm.memory.buffer, at + c * size * 4, frames).set(pcm.subarray(from, from + frames)));
    parts.push(take(wasm.push(session, frames)));
    // La página sigue respondiendo.
    await new Promise((done) => setTimeout(done));
  }
  return new Blob([flacTags(take(wasm.header(session)), info), ...parts], { type: 'audio/flac' });
}
