import { tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';

/** Lo que tarda en enseñarse, en milisegundos: lo que acaba antes no parpadea. */
const WAIT = 400;
let list: HTMLElement | undefined;
/** Pone algo en marcha a la vista, abajo a la derecha. Contesta cómo quitarlo. */
export function showRow(...content: HTMLElement[]): () => void {
  if (!list) {
    list = div('jobs');
    list.setAttribute('role', 'status');
    document.body.append(list);
  }
  const row = div('job', ...content);
  list.append(row);
  return () => row.remove();
}

/**
 * Un trabajo largo, a la vista mientras dura: lo que hace, por dónde va (de 0 a 1, si lo dice) y un botón para cancelarlo, que
 * lo hace rechazar con `AbortError`.
 */
export async function runJob<T>(text: string, work: (signal: AbortSignal, progress: (done: number) => void) => Promise<T>): Promise<T> {
  const over = new AbortController();
  const bar = document.createElement('progress');
  const name = document.createElement('span');
  name.textContent = text;
  const cancel = keyButton('cancel', () => over.abort());
  tag(bar, 'label', 'job.progress');
  let hide = () => {};
  const showing = setTimeout(() => { hide = showRow(name, bar, cancel); }, WAIT);
  try {
    // Aunque el trabajo no se entere de la señal, quien lo espera sí.
    const cancelled = new Promise<never>((_, reject) => over.signal.addEventListener('abort', () => reject(over.signal.reason)));
    return await Promise.race([work(over.signal, (done) => { bar.value = done; }), cancelled]);
  } finally {
    clearTimeout(showing);
    hide();
  }
}
