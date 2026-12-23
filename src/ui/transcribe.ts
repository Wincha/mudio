import type { Channel } from '../core/channel.ts';
import { MAX_STEPS, STEP_NOTE, type PatternNote } from '../core/notes.ts';
import type { ChannelSound } from '../core/session.ts';
import type { Song } from '../core/song.ts';
import { TRANSCRIPTIONS, type Transcribed, type Transcription } from '../core/transcribe.ts';
import { monoOf } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import type { TranscribeJob } from '../worklets/transcribe.worker.ts';
import { patternName } from './names.ts';
import { openMenu } from './popup.ts';

export interface TranscribeHost {
  song: Song;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  tempo(): number;
  /** Un canal nuevo, al final del rack. */
  create(name: string, sound: ChannelSound): Promise<Channel>;
}

/** En un hilo aparte, que se cierra al acabar. */
function work(job: TranscribeJob): Promise<Transcribed> {
  const worker = new Worker(new URL('../worklets/transcribe.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Transcribed>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Transcribed>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
}

interface Part { name: string; sound: ChannelSound; notes: PatternNote[] }

/** Las notas de lo que suena en el sample, como lo toca el canal: con su fragmento, su afinado y lo que se estire. */
async function listen(channel: Channel, kind: Transcription, stepSeconds: number): Promise<Part[]> {
  const { x, rate } = monoOf(channel.sample);
  const { start, end, root, tune } = channel.params;
  const cut = x.slice(Math.round(start * rate), Math.min(x.length, Math.round(end * rate)));
  const step = (stepSeconds * (cut.length / rate)) / channel.clipSeconds;
  const up = STEP_NOTE - root + tune + (channel.stretch?.shift ?? 0);
  const tuned = (notes: PatternNote[]) => notes.map((n) => ({ ...n, note: Math.round(n.note + up) })).filter((n) => n.note >= 0 && n.note <= 127);
  const { notes = [], kick = [], snare = [], hat = [] } = await work({ kind, x: cut, rate, stepSeconds: step });
  if (kind !== 'drums') return [{ name: t('transcribe.name', { name: channel.name }), sound: kind === 'melody' ? 'trio.soft' : 'trio.electric', notes: tuned(notes) }];
  return [
    { name: t('session.kick'), sound: 'kit:Kick', notes: kick }, { name: t('session.snare'), sound: 'kit:Snare', notes: snare }, { name: t('session.hat'), sound: 'kit:Hat', notes: hat },
  ];
}

/** Pasa a notas lo que suena en el sample de un canal, en canales nuevos que lo tocan. Pregunta antes qué hay en él. */
export function openTranscribe(channel: Channel, host: TranscribeHost, x: number, y: number): void {
  const { song, hint } = host;
  async function run(kind: Transcription): Promise<void> {
    hint(t('transcribe.working', { name: channel.name }));
    const parts = (await listen(channel, kind, 15 / host.tempo())).filter((p) => p.notes.length > 0);
    if (parts.length === 0) return hint(t('transcribe.nothing', { name: channel.name }));
    const end = Math.max(...parts.flatMap((p) => p.notes.map((n) => n.start + n.length)));
    host.hold(true);
    try {
      // Donde no quepa, en un patrón nuevo.
      if (song.current.curve || end > (song.current.length ?? MAX_STEPS)) song.select(song.addPattern());
      for (const { name, sound, notes } of parts) (await host.create(name, sound)).setNotes(notes);
    } finally {
      host.hold(false);
    }
    hint(t('transcribe.done', { n: parts.reduce((sum, p) => sum + p.notes.length, 0), pattern: patternName(song.current) }));
  }
  openMenu(x, y, t('transcribe.what'), [[TRANSCRIPTIONS.map((kind) => ({ label: t(`transcribe.${kind}`), run: () => host.report(run(kind)) }))]]);
}
