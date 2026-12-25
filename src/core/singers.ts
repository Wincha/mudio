import type { SingJob, SingNews, SingStyle, VoiceBank } from '../worklets/sing.worker.ts';
import type { Language } from './languages.ts';
import type { Score } from './singer.ts';
import type { SampleData } from './types.ts';
import { openZip } from './zip.ts';

/** Las voces grabadas que cantan, y encargarles una letra. Cada una es un archivo aparte, que solo se baja al usarla. */

export interface Singer {
  /** Va en el nombre de su archivo. */
  id: string;
  woman: boolean;
  /** Los idiomas que canta: el suyo, y los que se entienden con sus sonidos, aunque tenga acento. */
  languages: readonly Language[];
  /** La nota a la que habla: cerca de ella es donde mejor canta. */
  note: number;
  url: URL;
}

/** Las de `src/voices`. De dónde sale cada una y con qué licencia, en `public/voices-notice.txt`. */
export const SINGERS: readonly Singer[] = [
  // Los demás idiomas, medidos con un reconocedor de fonemas: se quedan los que se entienden al menos como la voz inglesa de hombre.
  { id: 'es-woman', woman: true, languages: ['es', 'gl', 'eu', 'ca', 'it', 'pt', 'ja'], note: 56, url: new URL('../voices/es-woman.mdvoice', import.meta.url) },
  { id: 'es-man', woman: false, languages: ['es', 'gl', 'eu'], note: 45, url: new URL('../voices/es-man.mdvoice', import.meta.url) },
  { id: 'en-woman', woman: true, languages: ['en'], note: 53, url: new URL('../voices/en-woman.mdvoice', import.meta.url) },
  { id: 'en-man', woman: false, languages: ['en'], note: 46, url: new URL('../voices/en-man.mdvoice', import.meta.url) },
  { id: 'it-man', woman: false, languages: ['it', 'pt'], note: 52, url: new URL('../voices/it-man.mdvoice', import.meta.url) },
];

/** Las que cantan en ese idioma. */
export const singersOf = (language: Language) => SINGERS.filter((s) => s.languages.includes(language));

/** Las octavas que hay que mover una melodía para que quede donde esa voz canta bien, un poco por encima de donde habla. */
export function octavesFor(notes: readonly number[], singer: Pick<Singer, 'note'>): number {
  if (notes.length === 0) return 0;
  const middle = notes.toSorted((a, b) => a - b)[notes.length >> 1];
  return Math.round((singer.note + 3 - middle) / 12) || 0;
}

/** Dentro del archivo: el sonido y, de cada fonema, cuatro números (ver `VoiceBank`). */
export async function readVoice(file: ArrayBuffer): Promise<VoiceBank> {
  const files = openZip(new Uint8Array(file));
  const [about, phones, sound] = await Promise.all(['voice.json', 'phones.bin', 'voice.ogg'].map((name) => files.get(name)?.()));
  if (!about || !phones || !sound) throw new Error('No es una voz');
  const { rate } = JSON.parse(new TextDecoder().decode(about)) as { rate: number };
  // A su frecuencia: los sitios de los fonemas van en sus muestras.
  const buffer = await new OfflineAudioContext(1, 1, rate).decodeAudioData(sound);
  return { voice: { sampleRate: rate, channels: [buffer.getChannelData(0).slice()] }, phones: new Int32Array(phones) };
}

/** Aparte de lo de cada versión del programa: no cambian con ella. */
const STORE = 'voices';

/** Baja una voz y se la queda, para la próxima vez y para cuando no haya red. */
async function download({ url }: Singer, signal?: AbortSignal): Promise<ArrayBuffer> {
  // En una página sin permiso para guardar, se baja cada vez.
  const store = await globalThis.caches?.open(STORE).catch(() => undefined);
  const kept = await store?.match(url);
  if (kept) return kept.arrayBuffer();
  const answer = await fetch(url, { signal });
  if (!answer.ok) throw new Error(`${answer.status}`);
  await store?.put(url, answer.clone()).catch(() => undefined);
  return answer.arrayBuffer();
}

/** Lo que se lleva la descarga de lo que se enseña hecho. */
const FETCHED = 0.2;

/** Lo que se queda aprendida una voz sin usarse, en milisegundos: ocupa bastante memoria. */
const KEPT = 180_000;
/** La última que cantó, en su hilo, lista para otra letra. */
let ready: { singer: Singer; worker: Worker; leaving: number } | undefined;

function leave(): void {
  clearTimeout(ready?.leaving);
  ready?.worker.terminate();
  ready = undefined;
}

/** Canta esas voces, en un hilo aparte. `progress`, de 0 a 1. De una en una. */
export async function sing(
  singer: Singer, scores: readonly Score[], style: SingStyle, progress: (done: number) => void, signal?: AbortSignal,
): Promise<SampleData> {
  let bank: VoiceBank | undefined;
  if (ready?.singer !== singer) {
    leave();
    bank = await readVoice(await download(singer, signal));
    signal?.throwIfAborted();
    ready = { singer, worker: new Worker(new URL('../worklets/sing.worker.ts', import.meta.url), { type: 'module' }), leaving: 0 };
  }
  const mine = ready;
  clearTimeout(mine.leaving);
  progress(FETCHED);
  try {
    return await new Promise<SampleData>((resolve, reject) => {
      mine.worker.onmessage = ({ data }: MessageEvent<SingNews>) => {
        if ('sung' in data) resolve(data.sung);
        else if ('error' in data) reject(new Error(data.error));
        else progress(FETCHED + (1 - FETCHED) * data.done);
      };
      mine.worker.onerror = (e) => reject(new Error(e.message));
      signal?.addEventListener('abort', () => reject(signal.reason));
      mine.worker.postMessage({ bank, scores, style } satisfies SingJob, bank ? [bank.phones.buffer, bank.voice.channels[0].buffer] : []);
    });
  } catch (e) {
    // Cancelado o roto, el hilo se queda a medias: no vale para otra.
    if (ready === mine) leave();
    throw e;
  } finally {
    if (ready === mine) mine.leaving = globalThis.setTimeout(leave, KEPT) as unknown as number;
  }
}
