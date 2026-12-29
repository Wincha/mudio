import { bringChannels } from './bring.ts';
import type { Format, PackOptions } from './container.ts';
import { DEFAULTS } from './instrument.ts';
import { isPreset, presetKind, presetTarget, type PresetFile } from './preset-file.ts';
import { decodeDocument, encodeDocument, infoOf, type ProjectFile, type SampleRef, type StoredSample } from './project-file.ts';
import { defaultProject, PROJECT_COMPATIBLE, PROJECT_VERSION, type ChannelState, type ProjectState } from './project-state.ts';
import { packCut, readCut, WHOLE } from './sample-loop.ts';
import { readSamplerValues, SAMPLER } from './sampler-preset.ts';
import { EMPTY } from './sample-library.ts';
import { readSynthParams } from './synth.ts';

/** Un canal del rack en un archivo: lo mismo que un proyecto, con ese canal y sus pistas del mixer, y sin notas. */
export const CHANNEL_EXTENSION = '.mdchannel';
export const CHANNEL_TYPE = 'application/x-mudio-channel';
export const isChannelFile = (name: string) => name.toLowerCase().endsWith(CHANNEL_EXTENSION);
/** Dentro va un canal de un proyecto: cuando cambia uno, cambia el otro. */
const FORMAT: Format = { name: 'mudio-channel', version: PROJECT_VERSION, compatible: PROJECT_COMPATIBLE };

/** Una canción vacía, al tempo de esa: lo que va al compás tiene que seguir yendo igual. */
const bare = (bpm: number): ProjectState => ({ ...defaultProject(), bpm, channels: [] });

/** Ese canal, solo: con toda su configuración y las pistas por las que pasa. Silenciarlo es cosa de la canción. */
export function channelProject(state: ProjectState, id: number): ProjectState {
  const alone = bringChannels(bare(state.bpm), state, { channels: [id], notes: false, effects: true });
  return { ...alone, channels: alone.channels.map((c) => ({ ...c, muted: false })) };
}

/** Lo que es un sonido, como los presets: `sampler`, `synth.trio`… Un canal puede ser también `midi` o `visual`. `plugin`, su nombre. */
export interface SoundOf { kind: string; plugin?: string }
export const soundOfChannel = ({ midi, visual, synth }: Pick<ChannelState, 'midi' | 'visual' | 'synth'>): SoundOf => (
  midi ? { kind: 'midi' } : visual ? { kind: `visual.${visual.id}` } : synth
    ? { kind: `synth.${synth.id}`, ...(synth.plugin && { plugin: synth.plugin.name }) } : { kind: SAMPLER });

export const encodeChannel = (state: ProjectState, id: number, samples: StoredSample[], external: SampleRef[], options: PackOptions): Promise<Blob> => {
  const project = channelProject(state, id);
  return encodeDocument(FORMAT, CHANNEL_TYPE, project, samples, external, { ...options, info: { ...soundOfChannel(project.channels[0]) } });
};

/** Lee un canal guardado. Lanza si no lo es. */
export async function decodeChannel(file: ArrayBuffer): Promise<ProjectFile> {
  const content = await decodeDocument(FORMAT, file);
  if (content.project.channels.length !== 1) throw new Error('El canal está dañado');
  return content;
}

/** Lo que es un canal o un preset guardado, leyendo lo menos posible. De otro archivo, o de uno dañado, nada. */
export async function soundOfFile(name: string, file: Blob): Promise<SoundOf | undefined> {
  if (isPreset(name)) {
    const kind = await presetKind(file).catch(() => undefined);
    return kind === undefined ? undefined : { kind };
  }
  if (!isChannelFile(name)) return undefined;
  const { kind, plugin } = await infoOf(FORMAT, file);
  return typeof kind === 'string' ? { kind, ...(typeof plugin === 'string' && { plugin: plugin.slice(0, 200) }) } : undefined;
}

/**
 * `into` con ese canal en el sitio de uno suyo, que conserva sus notas y cómo se maneja: su sitio, su grupo, de quién recibe y si
 * está silenciado. Las pistas que trae van a unas libres: por la que tenía puede pasar algo más. Si no trae, sigue por ella.
 */
export function putChannel(into: ProjectState, id: number, from: ProjectState): ProjectState {
  const { channels, ...rest } = bringChannels(into, from, { channels: [from.channels[0].id], notes: false, effects: true });
  const came = channels[channels.length - 1];
  return {
    ...rest, channels: channels.slice(0, -1).map((c) => {
      if (c.id !== id) return c;
      const { muted, receives, midiIn, pads, group } = c;
      const { group: _, ...own } = came;
      return {
        ...own, id, muted, mixerTrack: from.mixer.length > 0 ? came.mixerTrack : c.mixerTrack,
        ...(receives !== undefined && { receives }), ...(midiIn !== undefined && { midiIn }), ...(pads && { pads }), ...(group && { group }),
      };
    }),
  };
}

/** Un preset como un canal suelto, para oírlo sin ponerlo. Lanza si es de un efecto. */
export function presetProject({ kind, name, values, sample }: PresetFile): ProjectState {
  const target = presetTarget(kind);
  if (!target || target.type === 'effect') throw new Error('Ese preset no es de un canal');
  const [plain] = defaultProject().channels;
  const channel: ChannelState = { ...plain, id: 1, name, mixerTrack: 0, sample: sample?.id ?? EMPTY };
  if (target.type === 'synth') channel.synth = { id: target.id, params: readSynthParams(target.id, values) };
  else {
    const { fx, params } = readSamplerValues(values);
    const cut = packCut(sample ? readCut({ ...sample }) : WHOLE);
    Object.assign(channel, { fx, fineTune: sample?.fineTune ?? 0, params: { ...plain.params, ...params, ...cut, root: sample?.root ?? DEFAULTS.root } });
  }
  return { ...bare(130), channels: [channel] };
}
