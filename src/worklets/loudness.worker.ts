import { measure } from '../core/loudness.ts';
import type { SampleData } from '../core/types.ts';

/** Una canción entera es casi un segundo de cuentas: aquí, para que la página no se pare. Un encargo por hilo. */
onmessage = ({ data }: MessageEvent<SampleData>) => postMessage(measure(data));
