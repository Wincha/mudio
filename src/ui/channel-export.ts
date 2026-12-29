import type { AudioOutput } from '../engines/audio-system.ts';
import type { Channel } from '../core/channel.ts';
import { CHANNEL_EXTENSION, CHANNEL_TYPE, channelProject, encodeChannel } from '../core/channel-file.ts';
import type { Compression } from '../core/codecs.ts';
import { renderNote, type Watch } from '../core/export.ts';
import { impulsesOf } from '../core/mixer.ts';
import { noteName } from '../core/note-name.ts';
import { plugins } from '../core/plugins.ts';
import type { ProjectState } from '../core/project-state.ts';
import type { SampleLibrary } from '../core/sample-library.ts';
import type { SampleData } from '../core/types.ts';
import { encodeWav } from '../core/wav.ts';
import { t } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { saveAs, type FileKind } from './files.ts';
import { showDone } from './hint.ts';
import { runJob } from './jobs.ts';
import { openPopup } from './popup.ts';
import { soundOf, type Sound } from './sound-drag.ts';

export const CHANNEL_FILE: FileKind = { name: () => t('channelFile.kind'), extension: CHANNEL_EXTENSION, type: CHANNEL_TYPE };
const WAV: FileKind = { name: () => 'WAV', extension: '.wav', type: 'audio/wav' };

/** Un canal solo, sus samples y la nota con la que se prueba: lo que hace falta para oírlo sin ponerlo. */
export interface Trial {
  project: ProjectState;
  sampleOf(id: string): Promise<SampleData>;
  notes: readonly number[];
  seconds: number;
}

export interface ChannelExportHost {
  ctx: AudioOutput;
  library: SampleLibrary;
  compression(): Compression;
  /** La de exportar: lo que se guarda ya se queda así. */
  precision: () => Watch['precision'];
  project: { hold(on: boolean): void };
  capture(): ProjectState;
  /** Un canal nuevo al final del rack con ese sonido. */
  insert(sound: Sound): Promise<Channel>;
  /** Cuántas canciones se han abierto. */
  opened(): number;
  report(work: Promise<unknown>): void;
}

/** Con qué nota se oye un canal: la base de su sample o Do central, si no se le ha cerrado la zona. */
export function trialOf(project: ProjectState, sampleOf: Trial['sampleOf']): Trial {
  const [{ synth, params }] = project.channels;
  const note = synth ? 60 : Math.round(params.root);
  return { project, sampleOf, notes: [Math.min(params.keyTo, Math.max(params.keyFrom, note))], seconds: 2 };
}

/** Lo que sale de un canal hacia fuera: él entero, en un archivo, o lo que suena, en un sample. */
export function createChannelExport(host: ChannelExportHost) {
  const { ctx, library, project, report } = host;

  /** El canal con toda su configuración, sus efectos del mixer y sus samples. */
  function save(channel: Channel): void {
    const content = async () => {
      await plugins.capture();
      const state = host.capture();
      const alone = channelProject(state, channel.id);
      const ids = [...alone.channels.flatMap((c) => [c.sample, ...(c.visual?.media ? [c.visual.media.id] : [])]), ...impulsesOf(alone.mixer).map((i) => i.id)];
      return encodeChannel(state, channel.id, library.filesOf(ids), library.missingOf(ids), { compression: host.compression() });
    };
    report(saveAs(CHANNEL_FILE, channel.name, content()).then((file) => showDone(t('file.saved', { file }))));
  }

  /** El canal, como suena ahora: el tono general también cuenta. */
  const channelTrial = (channel: Channel) => async (): Promise<Trial> => {
    await plugins.capture();
    const state = host.capture();
    return trialOf({ ...channelProject(state, channel.id), pitch: state.pitch }, (id) => library.get(id));
  };
  function channelToSample(channel: Channel, x: number, y: number): void {
    const { root, keyFrom, keyTo } = channel.params;
    const note = Math.min(keyTo, Math.max(keyFrom, channel.synth ? 60 : Math.round(root)));
    toSample(channel.name, note, 2, channelTrial(channel), x, y, (copy, effects) => {
      copy.describe(copy.name, channel.color);
      // Sin los efectos dentro, los de su pista le siguen haciendo falta.
      if (!effects) copy.mixerTrack = channel.mixerTrack;
      // El tono general ya va dentro.
      copy.setParams({ mainPitch: false });
    });
  }

  /** Pregunta con qué nota, si con sus efectos, y dónde dejarlo: en un archivo o en un canal nuevo. */
  function toSample(name: string, first: number, long: number, read: () => Promise<Trial>, x: number, y: number, place?: (copy: Channel, effects: boolean) => void): void {
    const note = document.createElement('select');
    for (let n = 127; n >= 0; n--) note.append(new Option(noteName(n), String(n), n === first, n === first));
    const seconds = Object.assign(document.createElement('input'), { type: 'number', min: '0.05', max: '30', step: 'any', value: String(long) });
    const field = (text: string, input: HTMLElement) => {
      const label = document.createElement('label');
      label.append(text, input);
      return label;
    };
    let effects = true;
    const check = checkButton('toSample.effects', () => effects, (on) => {
      effects = on;
      check.refresh();
    });
    check.refresh();

    const made = async () => {
      const length = Math.min(30, Math.max(0.05, Number(seconds.value) || long));
      const sample = await runJob(t('toSample.working', { name }), async (signal, progress) => {
        const { project, sampleOf } = await read();
        return renderNote(project, { notes: [Number(note.value)], seconds: length, effects }, sampleOf, ctx.sampleRate, { signal, progress, precision: host.precision() });
      });
      if (!sample) throw new Error(t('toSample.silent', { name }));
      return sample;
    };
    const toFile = async () => {
      const sample = await made();
      // En 24 bits no cabe más de uno: si se pasa, baja entero.
      const top = sample.channels.reduce((m, side) => side.reduce((a, v) => Math.max(a, Math.abs(v)), m), 1);
      const channels = top > 1 ? sample.channels.map((side) => side.map((v) => v / top)) : sample.channels;
      return encodeWav({ ...sample, channels }, '24', undefined, undefined, Number(note.value));
    };
    async function toChannel(): Promise<void> {
      const mine = host.opened();
      const root = Number(note.value);
      const wav = await encodeWav(await made(), 'float');
      if (mine !== host.opened()) return;
      project.hold(true);
      try {
        const copy = await host.insert(soundOf(new File([wav], `${name.replace(/[\\/:*?"<>|]/g, '_')}.wav`)));
        copy.volume = 1;
        copy.setParams({ root });
        copy.describe(name, copy.color);
        place?.(copy, effects);
      } finally {
        project.hold(false);
      }
      showDone(t('toSample.done', { name }));
    }

    const title = document.createElement('strong');
    title.textContent = t('toSample.title', { name });
    const el = div('form bring to-sample', title, field(t('toSample.note'), note), field(t('toSample.seconds'), seconds), check.el, div('bring-end',
      keyButton('cancel', () => close()),
      keyButton('toSample.file', () => {
        close();
        // El selector se abre ya, desde la pulsación; mientras se elige, se calcula.
        const content = toFile();
        // Si se cancela, lo que falle después no le importa a nadie.
        content.catch(() => {});
        report(saveAs(WAV, name, content).then((file) => showDone(t('file.saved', { file }))));
      }),
      keyButton('toSample.channel', () => {
        close();
        report(toChannel());
      })));
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', title.textContent);
    const close = openPopup(el, x, y);
  }
  return { save, channelToSample, toSample };
}
