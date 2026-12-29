import { measure, type Loudness } from '../core/loudness.ts';
import { Balance } from '../core/reference.ts';
import type { SampleData } from '../core/types.ts';

export interface Measured { loudness: Loudness; levels: number[] }

/** Una canción entera es más de un segundo de cuentas: aquí, para que la página no se pare. Un encargo por hilo. */
onmessage = ({ data: { sampleRate, channels: [l, r = l] } }: MessageEvent<SampleData>) => {
  const balance = new Balance(sampleRate);
  balance.push([l, r]);
  // Una en mono suena por los dos lados: se mide así.
  postMessage({ loudness: measure({ sampleRate, channels: [l, r] }), levels: balance.levels() } satisfies Measured);
};
