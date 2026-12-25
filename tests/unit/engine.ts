import { readFileSync } from 'node:fs';
import type { Listener } from '../../src/core/transcribe.ts';

/** El motor de verdad, para lo que la página le encarga fuera del audio. Lo deja hecho `pnpm wasm`. */
export const engine = () => new WebAssembly.Instance(new WebAssembly.Module(readFileSync('src/wasm/dsp.wasm'))).exports as unknown as Listener;
