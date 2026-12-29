import type { Precision } from '../core/precision.ts';
import { clicksOf, cropProject, ENDINGS, introLoop, isSilent, lapSeconds, pluginsIn, rehearse, renderProject, stemTracks, type Ending } from '../core/export.ts';
import { zip, type ZipFile } from '../core/zip.ts';
import { bitrate, renderVideo, videoCodec, VIDEO_SIZES, type VideoSize } from '../core/video-export.ts';
import { plugins } from '../core/plugins.ts';
import { div } from './dom.ts';
import { trackName } from './names.ts';
import type { ProjectState } from '../core/project-state.ts';
import { encodeFlac } from '../core/flac.ts';
import { isCompact, isTouch } from './layout.ts';
import { encodeMp3, mp3Rate } from '../core/mp3.ts';
import { amplify, gainTo, type Loudness } from '../core/loudness.ts';
import { writeMidiFile } from '../core/midi/file.ts';
import { projectToMidi } from '../core/midi/song.ts';
import { afterLead, besideClick, clickAudio } from '../core/click-track.ts';
import { hasGuitar, hasTab, projectToScore } from '../core/score.ts';
import { CAPO_MAX, TUNINGS, type Tablature } from '../core/tablature.ts';
import type { SampleData } from '../core/types.ts';
import { encodeWav, WAV_FORMATS, wavSize, type LoopPoints, type WavFormat } from '../core/wav.ts';
import type { MediaFiles } from './media.ts';
import { language, t, tag, type Key } from '../i18n/index.ts';
import { canSave, download, pickDestination, writeFile, type FileKind } from './files.ts';
import { inLanes } from '../core/performance.ts';
import { createSelect } from './select.ts';
import { precisionSelect } from './audio-settings.ts';
import { button } from './settings.ts';
import { findWindow, openWindow } from './window.ts';

export interface ExportHost {
  capture(): ProjectState;
  /** Patrón elegido, y su nombre. */
  pattern(): { id: number; name: string };
  /** El tramo elegido en el playlist, en pasos. */
  range(): readonly [number, number] | undefined;
  /** Nombre que se propone para el archivo. */
  name(): string;
  sample(id: string): Promise<SampleData>;
  media: MediaFiles;
  /** Samples del proyecto que faltan. */
  missing(): number;
  sampleRate: number;
  /** Cuántos cálculos caben a la vez en este equipo. */
  lanes(): number;
  /** Cómo se leen los samples al exportar. Se recuerda: es del programa. */
  precision: { get(): Precision; set(precision: Precision): void };
}

const WAV: FileKind = { name: () => 'WAV', extension: '.wav', type: 'audio/wav' };
const FLAC: FileKind = { name: () => 'FLAC', extension: '.flac', type: 'audio/flac' };
const MP3: FileKind = { name: () => 'MP3', extension: '.mp3', type: 'audio/mpeg' };
const ZIP: FileKind = { name: () => 'ZIP', extension: '.zip', type: 'application/zip' };
const MIDI: FileKind = { name: () => 'MIDI', extension: '.mid', type: 'audio/midi' };
const SCORE: FileKind = { name: () => 'MusicXML', extension: '.musicxml', type: 'application/vnd.recordare.musicxml+xml' };
const WEBM: FileKind = { name: () => 'WebM', extension: '.webm', type: 'video/webm' };
/** Lo que lleva el audio de un vídeo, en bits por segundo. */
const SOUND = 192000;
/** Todo en un archivo, o un archivo por pista del mixer, juntos en un zip. */
/** `practice`: una por pista, con la suya delante y las demás detrás. */
type Split = 'mix' | 'stems' | 'practice';
/** Lo que baja el limitador sin que se note, en dB. */
const AUDIBLE = 1;
/** Los LUFS a los que se puede llevar: nada, música para bailar, la red, voz y televisión. */
const LEVELS = [0, -9, -14, -16, -23] as const;
const clean = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_');
const FORMATS = [...WAV_FORMATS, 'flac16', 'flac24', 'mp3320', 'mp3192', 'mp3128', 'video', 'midi', 'score'] as const;
type Format = (typeof FORMATS)[number];
/** Los bits de un FLAC; nada si es WAV. */
const flacBits = (format: Format) => (format === 'flac16' ? 16 : format === 'flac24' ? 24 : undefined);
/** El caudal de un MP3, en kbps; nada si es otra cosa. */
const mp3Kbps = (format: Format) => (format.startsWith('mp3') ? +format.slice(3) : undefined);
type Source = 'song' | 'range' | 'pattern';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

/** Ventana para exportar la canción o un patrón a un archivo de audio. */
export function createExport(host: ExportHost) {
  // Se recuerda hasta que se recarga la página.
  let source: Source = 'song';
  let ending: Ending = 'tail';
  // En un teléfono es para mandarlo: un wav ocupa seis veces más.
  let format: Format = isCompact() && isTouch() ? 'mp3320' : '24';
  let split: Split = 'mix';
  let size: VideoSize = '720p';
  let sound = true;
  let tab: Tablature['tuning'] | 'off' = 'normal';
  let capo = 0;
  let click = false;
  let level: (typeof LEVELS)[number] = 0;
  let running: AbortController | undefined;
  let refresh = () => {};

  function open(): void {
    const opened = findWindow('export');
    if (opened) {
      opened.raise();
      return refresh();
    }
    // Sin nada en el playlist, lo que hay es el patrón.
    source = host.capture().clips.length === 0 ? 'pattern' : host.range() ? 'range' : 'song';
    openWindow({
      id: 'export', title: () => t('export'),
      tabs: [{
        id: 'export', label: () => t('export'), icon: '', createGui,
        // Cerrar la ventana no es dejarlo a medias sin avisar: se cancela.
        destroyGui() {
          refresh = () => {};
          running?.abort();
        },
      }],
    });
  }

  function createGui(): HTMLElement {
    const row = (label: Key, control: HTMLElement) => div('export-row', tag(document.createElement('span'), 'text', label), control);
    const what = createSelect<Source>('export.what',
      () => [{ value: 'song', label: 'song' }, ...(host.range() ? [{ value: 'range', label: 'export.range' } as const] : []), { value: 'pattern', label: 'export.pattern' }],
      () => source, (v) => { source = v; refresh(); });
    // La intro es de la canción entera, y un vídeo no dice por dónde se repite.
    const withIntro = () => source === 'song' && format !== 'video';
    const end = createSelect<Ending>('export.end', () => ENDINGS.filter((v) => v !== 'intro' || withIntro()).map((value) => ({ value, label: `export.end.${value}` as const })),
      () => ending, (v) => { ending = v; refresh(); });
    const parts = createSelect<Split>('export.split',
      [{ value: 'mix', label: 'export.split.mix' }, { value: 'stems', label: 'export.split.stems' }, { value: 'practice', label: 'export.split.practice' }],
      () => split, (v) => { split = v; refresh(); });
    const quality = createSelect<Format>('export.format', FORMATS.map((value) => ({ value, label: `export.format.${value}` as const })),
      () => format, (v) => { format = v; refresh(); });
    const sizes = createSelect<VideoSize>('export.size', (Object.keys(VIDEO_SIZES) as VideoSize[]).map((value) => ({ value, label: `export.size.${value}` as const })),
      () => size, (v) => { size = v; refresh(); });
    const audio = createSelect<boolean>('export.sound', [{ value: true, label: 'export.sound.on' }, { value: false, label: 'export.sound.off' }],
      () => sound, (v) => { sound = v; refresh(); });
    const tabs = createSelect<typeof tab>('export.tab', [...TUNINGS, 'off' as const].map((value) => ({ value, label: `export.tab.${value}` as const })),
      () => tab, (v) => { tab = v; refresh(); });
    const capos = createSelect<number>('sheet.capo', Array.from({ length: CAPO_MAX + 1 }, (_, value) => ({ value, label: 'sheet.capo.none' as const, ...(value > 0 && { name: `${value}` }) })),
      () => capo, (v) => { capo = v; refresh(); });
    // Lo que se repite no tiene un principio donde contar.
    const withClick = () => ending === 'tail' || ending === 'cut';
    const clicking = createSelect<boolean>('export.click', () => [{ value: false, label: 'export.click.off' }, { value: true, label: split === 'mix' ? 'export.click.left' : 'export.click.own' }],
      () => click, (v) => { click = v; refresh(); });
    const levels = createSelect<(typeof LEVELS)[number]>('export.level', LEVELS.map((value) => ({ value, label: value === 0 ? 'export.level.none' : `export.level.${-value}` as Key })),
      () => level, (v) => { level = v; refresh(); });
    const precision = precisionSelect('precision.export', host.precision.get, host.precision.set);
    const precisionRow = row('precision', precision.el);
    const levelRow = row('export.level', levels.el);
    const endRow = row('export.end', end.el);
    const splitRow = row('export.split', parts.el);
    const clickRow = row('export.click', clicking.el);
    const videoRows = [row('export.size', sizes.el), row('export.sound', audio.el)];
    const tabRow = row('export.tab', tabs.el);
    const capoRow = row('sheet.capo', capos.el);
    const info = div('dim export-info');
    const about = div('dim');
    const bar = document.createElement('progress');
    bar.max = 1;
    tag(bar, 'label', 'export.working');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const go = button('export.go', () => void run());
    go.classList.add('primary');
    const cancel = button('cancel', () => running?.abort());
    /** Lo último que se ha exportado, si el aparato sabe pasárselo a otra aplicación. */
    let done: File | undefined;
    const share = button('export.share', () => {
      // Cerrar lo que ofrece el sistema sin elegir nada no es un error.
      void navigator.share({ files: [done!], title: done!.name.replace(/\.\w+$/, '') }).catch((e: Error) => { if (e.name !== 'AbortError') say(t('export.failed')); });
    });

    let empty = false;
    /** El proyecto o, con un tramo, solo eso. */
    const chosen = () => {
      const range = source === 'range' ? host.range() : undefined;
      return range ? cropProject(host.capture(), ...range) : host.capture();
    };
    refresh = () => {
      if (source === 'range' && !host.range()) source = 'song';
      if (ending === 'intro' && !withIntro()) ending = 'loop';
      end.refresh();
      clicking.refresh();
      const state = chosen();
      const pattern = host.pattern();
      // Un bucle que empieza con la canción no tiene intro, pero vale.
      const unmarked = ending === 'intro' && !state.markers?.some((m) => m.kind === 'loop');
      const region = ending === 'intro' ? introLoop(state) : undefined;
      empty = source !== 'pattern' && state.clips.length === 0;
      const seconds = lapSeconds(region ? cropProject(state, 0, region[1]) : state, source === 'pattern' ? pattern.id : undefined);
      const bits = flacBits(format);
      const kbps = mp3Kbps(format);
      const rate = kbps ? mp3Rate(host.sampleRate) : host.sampleRate;
      const video = format === 'video';
      /** Solo notas: no hay nada que calcular ni que elegir. */
      const notes = format === 'midi' || format === 'score';
      const files = split !== 'mix' && !video && !notes ? Math.max(1, stemTracks(state).length) + Number(split === 'practice') : 1;
      // Lo que ocupe un vídeo depende de la imagen: se da lo que se espera.
      const megas = (video ? seconds * (bitrate(size) + (sound ? SOUND : 0)) / 8 : kbps ? files * seconds * kbps * 125
        : files * wavSize(seconds * host.sampleRate, 2, bits ? `${bits}` : format as WavFormat)) / 1e6;
      splitRow.hidden = video || notes;
      // Las pistas sueltas tienen que seguir sumando lo mismo.
      levelRow.hidden = video || notes || split !== 'mix';
      clickRow.hidden = video || notes || !withClick();
      endRow.hidden = precisionRow.hidden = notes;
      tabRow.hidden = format !== 'score' || !hasTab(state);
      capoRow.hidden = tabRow.hidden || tab === 'off' || !hasGuitar(state);
      about.hidden = video;
      tag(about, 'text', format === 'score' ? 'export.format.score.tip' : notes ? 'export.format.midi.tip' : kbps && (ending === 'loop' || ending === 'intro') ? 'export.loop.mp3' : kbps ? 'export.format.mp3.tip' : 'export.format.tip');
      for (const r of videoRows) r.hidden = !video;
      info.textContent = empty ? t('export.empty') : unmarked && !notes ? t('export.loop.none') : [
        ...(source === 'pattern' ? [pattern.name] : []), ...(files > 1 ? [t('export.split.count', { n: files })] : []), clock(seconds),
        // Lo que ocupe un FLAC depende de la música: solo se sabe que será menos.
        ...(notes ? [] : [video ? VIDEO_SIZES[size].join(' × ') : `${rate / 1000} kHz`,
        `${bits ? '< ' : video ? '≈ ' : ''}${megas < 10 ? megas.toFixed(1) : Math.round(megas)} MB`]),
      ].join(' · ');
      const busy = running !== undefined;
      go.hidden = busy;
      go.disabled = empty || (unmarked && !notes);
      cancel.hidden = bar.hidden = !busy;
      share.hidden = busy || !done;
      for (const { el } of [what, end, parts, levels, quality, precision, sizes, audio, tabs, capos, clicking]) (el as HTMLButtonElement).disabled = busy;
    };
    const say = (text: string) => {
      status.textContent = text;
      // En un móvil puede quedar por debajo de lo que se ve.
      if (text) status.scrollIntoView({ block: 'nearest' });
    };

    async function run(): Promise<void> {
      let state = chosen();
      const pattern = source === 'pattern' ? host.pattern() : undefined;
      const name = clean([host.name(), ...(pattern ? [pattern.name] : [])].join(' - '));
      const controller = running = new AbortController();
      const { signal } = controller;
      bar.removeAttribute('value');
      say('');
      done = undefined;
      refresh();
      const bits = flacBits(format);
      const kbps = mp3Kbps(format);
      const sampleRate = kbps ? mp3Rate(host.sampleRate) : host.sampleRate;
      const each = kbps ? MP3 : bits ? FLAC : WAV;
      const video = format === 'video';
      const kind = video ? WEBM : format === 'midi' ? MIDI : format === 'score' ? SCORE : split !== 'mix' ? ZIP : each;
      let to: FileSystemFileHandle | undefined;
      let written = false;
      /** Lo que suena de fuerte lo que se ha exportado. */
      let loud: Loudness | undefined;
      /** Lo que se ha pasado del techo la mezcla, en dB, y lo ha bajado el limitador. */
      let over = 0;
      /** Por dónde se repite lo exportado. */
      let loop: LoopPoints | undefined;
      try {
        // El navegador solo deja elegir el destino justo después del clic: antes de calcular nada.
        if (canSave()) to = await pickDestination(kind, name);
        // Con los plugins como están ahora.
        await plugins.capture();
        state = chosen();
        /** La parte de la barra que se lleva calcular el sonido; el resto, codificarlo. Un MP3 tarda más que la propia canción. */
        const sounding = kbps ? 0.5 : bits ? 0.8 : 1;
        const encode = (audio: SampleData, progress?: (done: number) => void) => (kbps ? encodeMp3(audio, kbps, state.info, { signal, progress, last: true })
          : bits ? encodeFlac(audio, bits, state.info, { signal, progress, last: true }, loop) : encodeWav(audio, format as WavFormat, state.info, loop));
        const silent = [...new Set(plugins.split(pluginsIn(state)).silent.map((p) => p.name))];
        let file: Blob;
        if (format === 'midi') {
          const song = projectToMidi(state, state.info.title || name, pattern?.id);
          if (song.parts.length === 0) throw new Error(t('export.noNotes'));
          file = new Blob([writeMidiFile(song)], { type: MIDI.type });
        } else if (format === 'score') {
          const score = projectToScore(state, state.info.title || name, pattern?.id, language(), tab === 'off' ? undefined : { tuning: tab, capo });
          if (!score) throw new Error(t('export.noNotes'));
          file = new Blob([score], { type: SCORE.type });
        } else if (video) {
          if (!await videoCodec(size)) throw new Error(t('export.noVideo'));
          const frames = host.media.frames();
          try {
            file = await renderVideo(state, host.sample, {
              pattern: pattern?.id, ending, precision: host.precision.get(), size, audio: sound, signal, progress: (done) => { bar.value = done; }, media: frames.at,
            });
          } finally {
            frames.close();
          }
        } else if (split !== 'mix') {
          const count = click && withClick() ? clicksOf(state, pattern?.id) : undefined;
          const tracks = stemTracks(state);
          const stems: ZipFile[] = [];
          const options = { pattern: pattern?.id, ending, sampleRate, precision: host.precision.get(), signal };
          const practice = split === 'practice';
          const first = practice || ending === 'tail' || ending === 'intro' ? 1 : 0;
          const tell = (part: number) => (done: number) => { bar.value = (part + done) / (tracks.length + first); };
          // Con su cola, duran lo que dure la mezcla: hay que calcularla antes. Y para ensayar, es lo que va detrás.
          const mix = first ? await renderProject(state, host.sample, { ...options, progress: tell(0) }) : undefined;
          loop = mix?.loop;
          const length = ending === 'tail' ? mix?.channels[0].length : undefined;
          const pack = async (audio: SampleData, track: number, label: string): Promise<ZipFile> => (
            { name: clean(`${String(track).padStart(3, '0')} ${label}${each.extension}`), bytes: new Uint8Array(await (await encode(count ? afterLead(audio, count) : audio)).arrayBuffer()) });
          // Varias a la vez, si el equipo da para ello. Con plugins, de una en una: cada cálculo abre los suyos.
          const width = plugins.split(pluginsIn(state)).ready.length > 0 ? 1 : host.lanes();
          const parts = tracks.map(() => 0);
          let longest = mix?.channels[0].length ?? 0;
          const made = await inLanes(width, tracks, async (track, i) => {
            const audio = await renderProject(state, host.sample, {
              ...options, solo: track, length, loop, progress(done) {
                parts[i] = done;
                tell(first)(parts.reduce((sum, x) => sum + x, 0));
              },
            });
            loop ??= audio.loop;
            longest = Math.max(longest, audio.channels[0].length);
            const silent = audio.channels.every(isSilent);
            // Con su nombre, o el de lo que lleva, como en el mixer.
            const inside = state.channels.filter((c) => c.mixerTrack === track).map((c) => c.name).join(', ');
            const label = state.mixer.find((m) => m.track === track)?.name || inside || trackName(track);
            return { silent, ...await pack(practice && !silent ? rehearse(audio, mix!) : audio, track, label) };
          });
          if (practice) stems.push(await pack(mix!, 0, t('export.split.mix')));
          // Las que no suenan no se llevan, salvo que no suene ninguna.
          const heard = made.filter((s) => !s.silent);
          stems.push(...(heard.length > 0 ? heard : made.slice(-1)));
          // La primera, para encontrarla.
          if (count) stems.unshift({ name: clean(`${t('export.click')}${each.extension}`), bytes: new Uint8Array(await (await encode(clickAudio(count, longest, sampleRate))).arrayBuffer()) });
          // El audio apenas se comprime: se guarda tal cual, y así se abre deprisa.
          file = await zip(stems, 'store');
        } else {
          const made = await renderProject(state, host.sample, {
            pattern: pattern?.id, ending, sampleRate, precision: host.precision.get(), signal, progress: (done) => { bar.value = done * sounding; }, onPeak: (peak) => { over = 20 * Math.log10(peak); },
          });
          loop = made.loop;
          let audio: SampleData = made;
          // Sin tocar el nivel, se mide mientras se codifica.
          const heard = listen(audio);
          heard.catch(() => {});
          if (level !== 0) {
            loud = await heard;
            signal.throwIfAborted();
            const gain = gainTo(level, loud);
            audio = amplify(audio, gain);
            loud = { integrated: loud.integrated + gain, loudest: loud.loudest + gain, peak: loud.peak + gain };
          }
          if (click && withClick()) audio = besideClick(audio, clicksOf(state, pattern?.id));
          file = await encode(audio, (done) => { bar.value = sounding + done * (1 - sounding); });
          loud ??= await heard;
        }
        bar.removeAttribute('value');
        signal.throwIfAborted();
        if (to) await writeFile(to, file);
        else await download(file, name + kind.extension);
        written = true;
        const ready = new File([file], to?.name ?? name + kind.extension, { type: kind.type });
        if (navigator.canShare?.({ files: [ready] })) done = ready;
        const db = (x: number) => x.toFixed(1).replace('-', '−');
        say([t('export.done', { file: to?.name ?? name + kind.extension }),
          ...(loud && Number.isFinite(loud.integrated) ? [t(level !== 0 && loud.integrated < level - 0.2 ? 'export.limited' : 'export.loudness', { lufs: db(loud.integrated), peak: db(loud.peak) })] : []),
          // Hay motores que piden los puntos a mano, en segundos o en muestras.
          ...(loop && loop.start > 0 ? [t('export.looped', { from: (loop.start / sampleRate).toFixed(3), to: (loop.end / sampleRate).toFixed(3), start: loop.start, end: loop.end })] : []),
          ...(over > AUDIBLE ? [t('export.over', { db: db(over) })] : []),
          ...(host.missing() > 0 ? [t('export.missing', { n: host.missing() })] : []),
          ...(format !== 'midi' && format !== 'score' && silent.length > 0 ? [t('export.noPlugins', { names: silent.join(', ') })] : [])].join(' '));
      } catch (e) {
        if ((e as Error).name !== 'AbortError') {
          console.error(e);
          const { message } = e as Error;
          say(message === t('export.noVideo') || message === t('export.noNotes') ? message : t('export.failed'));
        }
      } finally {
        if (to && !written) await discard(to);
        if (running === controller) running = undefined;
        refresh();
      }
    }

    refresh();
    return div('export',
      row('export.what', what.el), endRow, row('export.format', quality.el), precisionRow, splitRow, clickRow, levelRow, ...videoRows, tabRow, capoRow,
      about, info, div('line', go, share, bar, cancel), status);
  }

  return { open, refresh: () => refresh() };
}

function listen(audio: SampleData): Promise<Loudness> {
  const worker = new Worker(new URL('../worklets/loudness.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<Loudness>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Loudness>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage(audio);
  }).finally(() => worker.terminate());
}

/** El selector crea el archivo vacío al elegirlo. Si al final no se escribe, sobra; uno con contenido no se toca. */
async function discard(file: FileSystemFileHandle & { remove?(): Promise<void> }): Promise<void> {
  try {
    if ((await file.getFile()).size === 0) await file.remove?.();
  } catch (e) {
    console.error(e);
  }
}
