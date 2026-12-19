import type { RenderJob, RenderResult } from '../worklets/sample-fx.worker.ts';
import { changesSound, toRender, type SampleFx } from './sample-fx.ts';
import type { SampleData } from './types.ts';

let worker: Worker | undefined;
let created = 0;
const waiting = new Map<number, { resolve(sample: SampleData): void; reject(error: Error): void }>();

function start(): Worker {
  const w = new Worker(new URL('../worklets/sample-fx.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }: MessageEvent<RenderResult>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if ('sample' in data) job?.resolve(data.sample);
    else job?.reject(new Error(data.error));
  };
  w.onerror = (e) => {
    for (const job of waiting.values()) job.reject(new Error(e.message || 'No se pudo cargar el cálculo de efectos'));
    waiting.clear();
    worker = undefined;
  };
  return w;
}

/** El sample con sus efectos ya aplicados, calculado fuera de la página y del audio. Sin ninguno, el mismo. */
export function renderSample(sample: SampleData, fx: SampleFx): Promise<SampleData> {
  if (!changesSound(fx)) return Promise.resolve(sample);
  return new Promise((resolve, reject) => {
    const id = ++created;
    waiting.set(id, { resolve, reject });
    worker ??= start();
    worker.postMessage({ id, sample, params: toRender(fx) } satisfies RenderJob);
  });
}
