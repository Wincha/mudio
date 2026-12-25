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

/** Codifica con el módulo de `url`, que se descarga al usarlo. */
export async function encodeWith(url: string, { channels, sampleRate }: SampleData, quality: number): Promise<{ header: Uint8Array<ArrayBuffer>; parts: Uint8Array<ArrayBuffer>[] }> {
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
    // La página sigue respondiendo.
    await new Promise((done) => setTimeout(done));
  }
  if (wasm.finish) parts.push(take(wasm.finish(session)));
  return { header: take(wasm.header(session)), parts };
}
