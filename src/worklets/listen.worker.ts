import { trackVoice, type Listener, type Track } from '../core/transcribe.ts';
import wasmUrl from '../wasm/dsp.wasm?url';

export interface ListenJob { x: Float32Array<ArrayBuffer>; rate: number }

/** Las notas y el tono de una voz, para el editor de tono, sin parar la página. Un encargo por hilo. */
onmessage = ({ data: { x, rate } }: MessageEvent<ListenJob>) => void WebAssembly.instantiateStreaming(fetch(wasmUrl))
  .then(({ instance }) => postMessage(trackVoice(instance.exports as unknown as Listener, x, rate) satisfies Track))
  // Un fallo en una promesa no le llega solo a quien ha hecho el encargo.
  .catch(reportError);
