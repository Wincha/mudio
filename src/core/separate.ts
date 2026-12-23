import type { SeparateJob, SeparateNews } from '../worklets/separate.worker.ts';
import type { SampleData } from './types.ts';

/** Separar una canción ya mezclada en pistas. Lo hace `fx/separate.rs`; las juntas vuelven a dar lo de antes. */

/** En el orden de `Stem` de `fx/separate.rs`. */
export const STEMS = ['voice', 'drums', 'bass', 'other'] as const;
export type Stem = (typeof STEMS)[number];
export type Stems = Partial<Record<Stem, SampleData>>;

/** Lo que se puede pedir: en cada una, lo que no está se queda en lo demás. */
export const SEPARATIONS = {
  all: ['voice', 'drums', 'bass', 'other'], voice: ['voice', 'other'], drums: ['drums', 'other'], bass: ['bass', 'other'],
} as const satisfies Record<string, readonly Stem[]>;
export type Separation = keyof typeof SEPARATIONS;

export const stemBits = (stems: readonly Stem[]) => stems.reduce((bits, s) => bits | (1 << STEMS.indexOf(s)), 0);

/** Por debajo de esto, en una pista no hay nada. */
const SILENCE = 1e-3;
export const isSilent = ({ channels }: SampleData) => channels.every((x) => x.every((v) => Math.abs(v) < SILENCE));

/** En un hilo aparte, que se cierra al acabar: se lleva un segundo por cada quince de música. `progress`, de 0 a 1. */
export function separate(sample: SampleData, stems: readonly Stem[], progress: (done: number) => void, signal?: AbortSignal): Promise<Stems> {
  const worker = new Worker(new URL('../worklets/separate.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Stems>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<SeparateNews>) => {
      if ('stems' in data) resolve(data.stems);
      else if ('error' in data) reject(new Error(data.error));
      else progress(data.done);
    };
    worker.onerror = (e) => reject(new Error(e.message));
    signal?.addEventListener('abort', () => reject(signal.reason));
    worker.postMessage({ sample, stems } satisfies SeparateJob);
  }).finally(() => worker.terminate());
}
