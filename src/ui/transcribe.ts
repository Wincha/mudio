import type { Channel } from '../core/channel.ts';
import { MAX_STEPS, STEP_NOTE, type PatternNote } from '../core/notes.ts';
import type { ChannelSound } from '../core/session.ts';
import type { Song } from '../core/song.ts';
import { transposeChord } from '../core/chords.ts';
import type { Marker } from '../core/markers.ts';
import { TRANSCRIPTIONS, type Transcribed, type Transcription } from '../core/transcribe.ts';
import { monoOf } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import type { TranscribeJob } from '../worklets/transcribe.worker.ts';
import { patternName } from './names.ts';
import { runJob } from './jobs.ts';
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
function work(job: TranscribeJob, signal: AbortSignal): Promise<Transcribed> {
  const worker = new Worker(new URL('../worklets/transcribe.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Transcribed>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Transcribed>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    signal.addEventListener('abort', () => reject(signal.reason));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
}

interface Part { name: string; sound: ChannelSound; notes: PatternNote[] }

/** Lo que suena en el sample, como lo toca el canal: con su fragmento, su afinado y lo que se estire. */
async function hear(channel: Channel, kind: Transcription, stepSeconds: number): Promise<Transcribed & { up: number }> {
  const { x, rate } = monoOf(channel.sample);
  const { start, end, root, tune } = channel.params;
  const cut = x.slice(Math.round(start * rate), Math.min(x.length, Math.round(end * rate)));
  const step = (stepSeconds * (cut.length / rate)) / channel.clipSeconds;
  const up = STEP_NOTE - root + tune + (channel.stretch?.shift ?? 0);
  return { up, ...await runJob(t('transcribe.working', { name: channel.name }), (signal) => work({ kind, x: cut, rate, stepSeconds: step }, signal)) };
}

async function listen(channel: Channel, kind: Transcription, stepSeconds: number): Promise<Part[]> {
  const { up, notes = [], kick = [], snare = [], hat = [] } = await hear(channel, kind, stepSeconds);
  const tuned = (notes: PatternNote[]) => notes.map((n) => ({ ...n, note: Math.round(n.note + up) })).filter((n) => n.note >= 0 && n.note <= 127);
  if (kind !== 'drums') return [{ name: t('transcribe.name', { name: channel.name }), sound: kind === 'melody' ? 'trio.soft' : 'trio.electric', notes: tuned(notes) }];
  return [
    { name: t('session.kick'), sound: 'kit:Kick', notes: kick }, { name: t('session.snare'), sound: 'kit:Snare', notes: snare }, { name: t('session.hat'), sound: 'kit:Hat', notes: hat },
  ];
}

/** Pasa a notas lo que suena en el sample de un canal, en canales nuevos que lo tocan. Pregunta antes qué hay en él. */
export function openTranscribe(channel: Channel, host: TranscribeHost, x: number, y: number): void {
  const { song, hint } = host;
  async function run(kind: Transcription): Promise<void> {
    if (kind === 'markers') return toRuler();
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
  /** Sus acordes, en la regla del playlist desde donde empieza su primer clip. */
  async function toRuler(): Promise<void> {
    const { chords = [], up } = await hear(channel, 'markers', 15 / host.tempo());
    if (chords.length === 0) return hint(t('transcribe.nothing', { name: channel.name }));
    const from = Math.min(...song.clips.filter((c) => 'audio' in c && c.audio === channel).map((c) => c.start));
    const start = Number.isFinite(from) ? from : 0;
    const added = chords.map((c): Marker => ({ step: Math.round(start + c.start), kind: 'chord', name: transposeChord(c.name, Math.round(up)) }));
    const last = start + Math.max(...chords.map((c) => c.end));
    song.markers = [...song.markers.filter((m) => m.kind !== 'chord' || m.step < start || m.step >= last), ...added];
    hint(t('transcribe.ruler', { n: added.length }));
  }
  openMenu(x, y, t('transcribe.what'), [[TRANSCRIPTIONS.map((kind) => ({ label: t(`transcribe.${kind}`), run: () => host.report(run(kind)) }))]]);
}
