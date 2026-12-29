import type { Precision } from '../core/precision.ts';
import type { AudioOutput } from '../engines/audio-system.ts';
import { AudioTake, lapsOf, overloads } from '../core/audio-take.ts';
import type { Channel } from '../core/channel.ts';
import { freezeChannel, freezeTrack, sungNotes, type Watch } from '../core/export.ts';
import { LANGUAGES } from '../core/languages.ts';
import { scoresOf } from '../core/singer.ts';
import { octavesFor, sing, type Singer } from '../core/singers.ts';
import { runJob } from './jobs.ts';
import { MASTER, type Mixer } from '../core/mixer.ts';
import { STEPS } from '../core/notes.ts';
import { plugins } from '../core/plugins.ts';
import type { ProjectState } from '../core/project-state.ts';
import type { Player, Song } from '../core/song.ts';
import type { SampleData } from '../core/types.ts';
import { encodeWav } from '../core/wav.ts';
import { t } from '../i18n/index.ts';
import type { AudioCapture } from './recording.ts';
import { mediaKind } from '../core/media.ts';
import { NO_STRETCH } from '../core/stretch.ts';
import { showDone } from './hint.ts';
import { soundOf, type Sound } from './sound-drag.ts';

export interface AudioClipsHost {
  ctx: AudioOutput;
  song: Song;
  mixer: Mixer;
  /** La de exportar: lo que se pasa a audio ya se queda así. */
  precision(): Precision;
  project: { touch(): void; hold(on: boolean): void };
  hint(text: string): void;
  /** Cuenta el error si ese trabajo falla. */
  report(work: Promise<void>): void;
  channels(): Channel[];
  /** Lo quita del rack y de la canción. */
  remove(channel: Channel): void;
  /** Un canal nuevo al final del rack con ese sonido. */
  insert(sound: Sound): Promise<Channel>;
  /** Los de una foto o un vídeo: el que se ve y, si suena, el de su sonido. */
  insertMedia(sound: Sound): Promise<Channel[]>;
  capture(): ProjectState;
  sample(id: string): Promise<SampleData>;
  /** Cuántas canciones se han abierto: si cambia mientras se trabaja, lo hecho ya no es de esta. */
  opened(): number;
  /** Lo que tarda en llegar lo que entra por el micro, en segundos. */
  latency(): number;
  showPlaylist(): void;
  /** Modo canción, con el playlist a la vista. */
  arranged(): void;
}

/** Lo que acaba en un clip de audio del playlist: un sonido soltado, un canal, el micro grabado y lo pasado a audio. */
export function createAudioClips(host: AudioClipsHost) {
  const { ctx, song, mixer, project, hint, report } = host;

  /** En la primera pista con sitio, desde `from`. Devuelve cuál. */
  function placeFree(channel: Channel, start: number, from = 0): number {
    const clip = song.placeAudio(channel, -1, start);
    clip.track = Math.min(99, song.freeTrack(start, song.clipLength(clip), from));
    song.edited();
    project.touch();
    return clip.track;
  }

  /** Graba la entrada de audio: un canal y un clip por cada pista que la escucha, con lo suyo y por ella. */
  function captureInput(): AudioCapture | undefined {
    const tracks = mixer.tracks.flatMap(({ input }, track) => (input ? [{ input, track }] : []));
    if (tracks.length === 0) return undefined;
    const take = new AudioTake();
    const end = mixer.capture((chunk) => take.push(chunk));
    const mine = host.opened();
    const replaces = (channel: Player, only?: number) => tracks.some(({ track }) => (only === undefined || track === only) && (channel as Channel).mixerTrack === track);
    return {
      replaces: (channel) => replaces(channel),
      finish(time, step, loop, over, redo) {
        // Lo que se canta va con lo que se oye, que sale más tarde, y aún tarda en entrar.
        const from = Math.round((time + (ctx.outputLatency || ctx.baseLatency || 0) + host.latency()) * ctx.sampleRate);
        report((async () => {
          await end();
          const sides = take.cut(from);
          if (!sides) throw new Error(t(take.end === 0 ? 'mixer.input.failed' : 'record.nothing'));
          // Se ha abierto otra canción mientras tanto: no es de ella.
          if (mine !== host.opened()) return;
          const recorded = sides[0].length / ctx.sampleRate;
          // Se ha parado antes de llegar al tramo.
          if (redo && recorded <= redo.skip) throw new Error(t('record.nothing'));
          const inside = redo && { start: redo.start, skip: redo.skip, ...(recorded - redo.skip >= redo.seconds && { length: redo.length }) };
          const at = over ? song.start + step : step;
          const laps = loop ? lapsOf(recorded, at, loop) : { clips: [{ start: at, skip: 0 }], best: 0 };
          project.hold(true);
          try {
            const base = over && song.place(over, song.freeTrack(song.start, song.patternLength(over)), song.start);
            const heard = tracks.map(({ input, track }) => ({ track, sides: input === 'stereo' ? sides : [sides[input === 'left' ? 0 : 1]] }));
            for (const { track, sides } of heard) {
              const channel = await keepTake(sides, track);
              if (inside) song.placeRedo(channel, inside, (c) => replaces(c, track));
              else song.placeTakes(channel, laps);
              project.touch();
            }
            if (base) song.repeatUntil(base, Math.max(...song.clips.map((c) => c.start + song.clipLength(c))));
            const hot = Math.max(...heard.map((x) => overloads(x.sides, ctx.sampleRate)));
            if (hot > 0) showDone(t('record.hot', { n: hot }));
            else if (laps.clips.length > 1) hint(t('record.takes', { n: laps.clips.length }));
          } finally {
            project.hold(false);
          }
          // A la vista donde ha quedado, y con la base: con darle a reproducir se oye todo.
          host.arranged();
        })());
      },
    };
  }
  /**
   * El canal pasado a audio: lo que toca en la canción o, si no está en ella, en el patrón elegido. Queda en un canal
   * nuevo con su clip, por la misma pista, y el de antes, silenciado: para volver atrás basta con encenderlo.
   */
  const freeze = (channel: Channel) => toAudio(channel.name, [channel],
    (state, sampleOf, pattern, watch) => freezeChannel(state, channel.id, sampleOf, ctx.sampleRate, pattern, watch),
    (copy) => {
      copy.describe(copy.name, channel.color);
      copy.mixerTrack = channel.mixerTrack;
    });

  /** Lo mismo con una pista del mixer, con sus efectos: sale por una pista nueva y limpia, hacia donde iba la de antes. */
  function freezeStrip(track: number, name: string): Promise<void> {
    const from = host.channels().filter((c) => c.mixerTrack === track && !c.midi && !c.visual);
    return toAudio(name, from, (state, sampleOf, pattern, watch) => freezeTrack(state, track, sampleOf, ctx.sampleRate, pattern, watch), (copy) => {
      // La que ya le tocaba por ser un canal nuevo. Sin ninguna libre, la general.
      if (copy.mixerTrack === MASTER) return;
      const { sends, color } = mixer.tracks[track];
      mixer.change(copy.mixerTrack, { name: copy.name, color });
      if (sends.length === 0) mixer.setSend(copy.mixerTrack, MASTER, undefined);
      sends.forEach((s, i) => {
        if (i === 0) mixer.sendOnly(copy.mixerTrack, s.track);
        mixer.setSend(copy.mixerTrack, s.track, s.level);
      });
    });
  }

  async function toAudio(
    from: string, channels: readonly Channel[],
    render: (state: ProjectState, sampleOf: (key: string) => Promise<SampleData>, pattern?: number, watch?: Watch) => ReturnType<typeof freezeChannel>,
    place: (copy: Channel) => void,
  ): Promise<void> {
    const mine = host.opened();
    await plugins.capture();
    const state = host.capture();
    const sampleOf = host.sample;
    const { inSong, made } = await runJob(t('freeze.working', { name: from }), async (signal, progress) => {
      const watch = { signal, progress, precision: host.precision() };
      const inSong = state.clips.length > 0 ? await render(state, sampleOf, undefined, watch) : undefined;
      return { inSong, made: inSong ?? await render(state, sampleOf, song.current.id, watch) };
    });
    if (!made) throw new Error(t('freeze.silent', { name: from }));
    // Mientras se calculaba se ha podido abrir otra canción, o quitar alguno.
    if (mine !== host.opened() || !channels.every((c) => host.channels().includes(c))) return;
    project.hold(true);
    try {
      const name = t('freeze.name', { name: from });
      // Con decimales: puede pasar de cero, y en el mixer se baja.
      const wav = await encodeWav(made.sample, 'float');
      const copy = await host.insert(soundOf(new File([wav], `${name.replace(/[\\/:*?"<>|]/g, '_')}.wav`)));
      copy.describe(name, copy.color);
      place(copy);
      copy.volume = 1;
      // El tono general ya va dentro.
      copy.setParams({ mainPitch: false });
      // Si después cambia el tempo, lo sigue.
      copy.stretch = { ...NO_STRETCH, mode: 'music', bpm: state.bpm };
      placeFree(copy, made.step + (inSong ? 0 : song.start));
      for (const c of channels) c.muted = true;
    } finally {
      project.hold(false);
    }
    host.showPlaylist();
    hint(t(channels.length > 1 ? 'freeze.doneTrack' : 'freeze.done', { name: from }));
  }
  async function keepTake(channels: Float32Array<ArrayBuffer>[], track: number): Promise<Channel> {
    let n = 1;
    while (host.channels().some((channel) => channel.name === t('record.take', { n }))) n++;
    const wav = await encodeWav({ sampleRate: ctx.sampleRate, channels }, '24');
    const channel = await host.insert(soundOf(new File([wav], `${t('record.take', { n })}.wav`)));
    // Por la misma pista y al mismo volumen: suena como sonaba al grabarlo.
    channel.mixerTrack = track;
    channel.volume = 1;
    channel.stretch = { ...NO_STRETCH, mode: 'voice', bpm: song.bpm * song.rate };
    return channel;
  }

  /**
   * La letra de un canal, cantada por una persona: queda en un canal nuevo con su clip, por la misma pista, y el sintético, en
   * silencio. Si ya estaba cantada, sustituye a la de antes.
   */
  async function singChannel(channel: Channel, singer: Singer): Promise<void> {
    const mine = host.opened();
    const state = host.capture();
    const at = host.channels().indexOf(channel);
    const { id } = state.channels[at];
    const pattern = song.current;
    const found = (state.clips.length > 0 && sungNotes(state, id)) || sungNotes(state, id, song.current.id);
    if (!found) throw new Error(t('singer.nothing', { name: channel.name }));
    if (!found.notes.some((n) => n.text)) throw new Error(t('singer.noWords', { name: channel.name }));
    // En la canción si está en ella; si no, el patrón, donde se empieza a oír.
    const inSong = state.clips.length > 0 && sungNotes(state, id) !== undefined;
    const move = 12 * octavesFor(found.notes.map((n) => n.note), singer);
    const params = channel.synth?.params ?? {};
    const scores = scoresOf(found.notes.map((n) => ({ ...n, note: n.note + move })), LANGUAGES[params.language ?? 0]);
    const sample = await runJob(t('singer.working', { name: channel.name }), (signal, progress) =>
      sing(singer, scores, { vibrato: params.vibrato ?? 0.25, rate: params.vibratoRate ?? 5.5, delay: params.vibratoDelay ?? 0.25 }, progress, signal));
    if (mine !== host.opened() || !host.channels().includes(channel)) return;
    const name = t('singer.name', { name: channel.name });
    project.hold(true);
    try {
      const before = host.channels().find((c) => c.name === name && c.clipSeconds > 0);
      const wav = await encodeWav(sample, '24');
      const copy = await host.insert(soundOf(new File([wav], `${name.replace(/[\\/:*?"<>|]/g, '_')}.wav`)));
      copy.describe(name, channel.color);
      copy.mixerTrack = before?.mixerTrack ?? channel.mixerTrack;
      copy.volume = before?.volume ?? channel.volume;
      copy.stretch = { ...NO_STRETCH, mode: 'voice', bpm: state.bpm };
      if (before) host.remove(before);
      let start = 0;
      if (!inSong) {
        // El patrón que canta, también a la canción, al final de lo que haya: si no, se oiría la voz sola.
        const end = Math.max(song.start, ...song.clips.map((c) => c.start + song.clipLength(c)));
        start = song.start + Math.ceil((end - song.start) / STEPS) * STEPS;
        song.place(pattern, Math.min(99, song.freeTrack(start, song.patternLength(pattern))), start);
      }
      placeFree(copy, start + found.step);
      channel.muted = true;
    } finally {
      project.hold(false);
    }
    // La voz solo está en la canción: con darle a reproducir, se oye.
    host.arranged();
    hint(t('singer.done', { name: channel.name }));
  }

  /** El sample del canal, de clip en el playlist: donde empieza la canción, en la primera pista con sitio. */
  function toPlaylist(channel: Channel): void {
    placeFree(channel, song.start);
    host.showPlaylist();
  }
  /** Un sonido en una pista del playlist: su canal y su clip, en un solo paso. */
  async function dropClip(sound: Sound, track: number, start: number): Promise<void> {
    if (mediaKind(sound.name)) return addMedia(sound, start, track);
    const channel = await host.insert(sound);
    if (channel.clipSeconds > 0) song.placeAudio(channel, track, start);
  }

  /** Varios sonidos soltados a la vez, en un solo paso. Los que no se puedan leer se dicen, sin dejar fuera a los demás. */
  async function insertAll(sounds: Promise<Sound[]>, put: (sound: Sound) => Promise<unknown>): Promise<void> {
    const all = await sounds;
    const failed: Error[] = [];
    await runJob(t('drop.loading', { count: all.length }), async (signal, progress) => {
      project.hold(true);
      try {
        for (const [i, sound] of all.entries()) {
          // Cancelado, los que ya están se quedan: se quitan con deshacer.
          if (signal.aborted) break;
          await put(sound).catch((e: Error) => failed.push(e));
          progress((i + 1) / all.length);
        }
      } finally {
        project.hold(false);
      }
    });
    if (failed.length > 0) throw new Error(failed.map((e) => e.message).join(' '));
  }
  /** Las pistas sueltas de una canción: todas empiezan en ese paso, cada una en su pista desde esa, saltando las ocupadas. */
  function dropClips(sounds: Promise<Sound[]>, track: number, start: number): Promise<void> {
    let next = track;
    return insertAll(sounds, async (sound) => {
      if (mediaKind(sound.name)) {
        const free = Math.min(99, song.freeTrack(start, 1, next));
        await addMedia(sound, start, free);
        next = free + 1;
        return;
      }
      const channel = await host.insert(sound);
      if (channel.clipSeconds > 0) next = placeFree(channel, start, next) + 1;
    });
  }

  /** Una foto o un vídeo, con su clip ahí o donde empieza la canción. Su sonido va en la primera pista con sitio. */
  async function addMedia(sound: Sound, start = song.start, track?: number): Promise<void> {
    project.hold(true);
    try {
      const [seen, heard] = await host.insertMedia(sound);
      if (track === undefined) placeFree(seen, start);
      else song.placeAudio(seen, track, start);
      if (heard) placeFree(heard, start);
    } finally {
      project.hold(false);
    }
    host.showPlaylist();
  }

  return { insert: host.insert, addMedia, toPlaylist, dropClip, dropClips, insertAll, captureInput, freeze, freezeStrip, singChannel };
}
