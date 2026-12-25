import { transcribe, type Listener, type Transcription, type Transcribed } from '../core/transcribe.ts';
import wasmUrl from '../wasm/dsp.wasm?url';

export interface TranscribeJob { kind: Transcription; x: Float32Array; rate: number; stepSeconds: number }

/** Pasar a notas un sample largo puede tardar: aquí, para que la página no se pare. Un encargo por hilo. */
onmessage = ({ data: { kind, x, rate, stepSeconds } }: MessageEvent<TranscribeJob>) => void WebAssembly.instantiateStreaming(fetch(wasmUrl))
  .then(({ instance }) => postMessage(transcribe(instance.exports as unknown as Listener, kind, x, rate, stepSeconds) satisfies Transcribed))
  // Un fallo en una promesa no le llega solo a quien ha hecho el encargo.
  .catch(reportError);
