import type { RenderJob, RenderResult } from '../worklets/sample-fx.worker.ts';
import { changesSound, toRender, type SampleFx } from './sample-fx.ts';
import { changesTune, type TunedNote } from './retune.ts';
import { STRETCH_MODES, type Stretch } from './stretch.ts';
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

/** El sample con sus notas afinadas y sus efectos ya aplicados, calculado fuera de la página y del audio. Sin nada de eso, el mismo. */
export function renderSample(sample: SampleData, fx: SampleFx, tuned?: readonly TunedNote[]): Promise<SampleData> {
  if (sample.bank) return Promise.resolve(sample);
  const job = { ...(changesTune(tuned) && { notes: tuned }), ...(changesSound(fx) && { params: toRender(fx) }) };
  return job.notes || job.params ? render(sample, job) : Promise.resolve(sample);
}

/** El sample estirado hasta durar `ratio` veces lo suyo, y con su cambio de tono. Sin ninguno de los dos, el mismo. */
export function stretchSample(sample: SampleData, { mode, shift }: Stretch, ratio: number): Promise<SampleData> {
  if (sample.bank || (Math.abs(ratio - 1) < 1e-6 && shift === 0)) return Promise.resolve(sample);
  return render(sample, { params: { mode: STRETCH_MODES.indexOf(mode), ratio, shift } });
}

function render(sample: SampleData, job: Pick<RenderJob, 'notes' | 'params'>): Promise<SampleData> {
  return new Promise((resolve, reject) => {
    const id = ++created;
    waiting.set(id, { resolve, reject });
    worker ??= start();
    worker.postMessage({ id, sample, ...job } satisfies RenderJob);
  });
}
