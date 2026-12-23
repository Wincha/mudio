import { transcribe, type Transcription, type Transcribed } from '../core/transcribe.ts';

export interface TranscribeJob { kind: Transcription; x: Float32Array; rate: number; stepSeconds: number }

/** Pasar a notas un sample largo son segundos de cálculo: aquí, para que la página no se pare. Un encargo por hilo. */
onmessage = ({ data }: MessageEvent<TranscribeJob>) => postMessage(transcribe(data.kind, data.x, data.rate, data.stepSeconds) satisfies Transcribed);
