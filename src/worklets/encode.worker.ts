import type { SampleData } from '../core/types.ts';
import { encodeHere } from '../core/wasm-encoder.ts';

/** Codificar una canción larga son decenas de segundos: aquí, la página sigue libre. Un encargo por hilo. */
onmessage = async ({ data }: MessageEvent<{ url: string; sample: SampleData; quality: number }>) => {
  const made = await encodeHere(data.url, data.sample, data.quality, (done) => postMessage(done));
  postMessage(made, { transfer: [made.header.buffer, ...made.parts.map((p) => p.buffer)] });
};
