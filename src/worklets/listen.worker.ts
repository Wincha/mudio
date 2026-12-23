import { listenNotes } from '../core/retune.ts';

export interface ListenJob { x: Float32Array<ArrayBuffer>; rate: number }

/** Las notas y el tono de una voz, para el editor de tono, sin parar la página. Un encargo por hilo. */
onmessage = ({ data }: MessageEvent<ListenJob>) => postMessage(listenNotes(data.x, data.rate));
