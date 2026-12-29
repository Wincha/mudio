import type { AudioSystem, Playing } from '../engines/audio-system.ts';
import { Channel, DEFAULT_VOLUME } from '../core/channel.ts';
import { BANK_EXTENSION, encodeBank } from '../core/bank.ts';
import { decodeSample } from '../core/decode.ts';
import { decodeChannel, isChannelFile, presetProject } from '../core/channel-file.ts';
import { isFont, isSfz } from '../core/folders.ts';
import { renderNote } from '../core/export.ts';
import type { ProjectFile } from '../core/project-file.ts';
import { trialOf, type Trial } from './channel-export.ts';
import { DEFAULTS } from '../core/instrument.ts';
import { MEDIA_EXTENSIONS, mediaKind } from '../core/media.ts';
import type { Mixer } from '../core/mixer.ts';
import { isPreset, presetTarget, storedOf, type PresetFile, type PresetSample } from '../core/preset-file.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { EMPTY, type SampleLibrary } from '../core/sample-library.ts';
import { packCut, readCut, readWavLoop, WHOLE } from '../core/sample-loop.ts';
import { readSamplerValues, SAMPLER, samplerValues } from '../core/sampler-preset.ts';
import type { ChannelSound } from '../core/session.ts';
import { markOf, synthPreset, synthPresets, type SynthPreset, type SynthPresetName } from '../core/synth-presets.ts';
import { createSynth, playsSample, readSynthParams, type SynthId } from '../core/synth.ts';
import type { SampleData } from '../core/types.ts';
import { createVisual, isVisual } from '../core/visual.ts';
import { LANGUAGES } from '../core/languages.ts';
import { language, t } from '../i18n/index.ts';
import { kindName, type ChannelKind } from './channel-menu.ts';
import type { ChannelRow } from './channel-row.ts';
import { explain, pickAny } from './files.ts';
import { openChoice } from './forms.ts';
import { MediaFiles } from './media.ts';
import { freeTrack } from './mixer.ts';
import { keepLanguage, type BankHost } from './synth.ts';
import { fontSource, sfzSource, type BankSource } from './banks.ts';
import { markFactory, markOpened, presetLabel, readPresetFile } from './presets.ts';
import type { PluginInfo } from '../core/plugins.ts';
import { placePlugin } from './plugins.ts';
import { soundOf, type Sound } from './sound-drag.ts';

/** Un canal del rack, con su fila. */
export interface Entry {
  /** No se repite en el proyecto, aunque se eliminen canales. */
  id: number;
  channel: Channel;
  row: ChannelRow;
}

export interface ChannelSoundsHost {
  system: AudioSystem;
  library: SampleLibrary;
  mixer: Mixer;
  devices: { names(): string[] };
  /** Los del rack, en orden: siempre la misma lista. */
  entries: readonly Entry[];
  /** Lo pone en el rack, en ese sitio. */
  add(channel: Channel, at: number): void;
  select(entry: Entry): void;
  selected(): Entry | undefined;
  isEmpty(channel: Channel): boolean;
  /** Ha cambiado lo que suena algún canal. */
  markSilent(): void;
  /** El canal de un archivo: en el sitio de ese del rack o, sin él, al final. */
  putChannel(content: ProjectFile, at?: Entry): Promise<void>;
  /** Una foto o un vídeo, a su canal y al playlist. */
  addMedia(sound: Sound): Promise<void>;
  hint(text: string): void;
  report(work: Promise<void>): void;
}

/** Lo que pone sonido en los canales: cargar un sample, un preset o un instrumento, crear canales y oírlos antes. */
export function createChannelSounds(host: ChannelSoundsHost) {
  const { system: { ctx, master, play }, library, mixer, devices, entries, add, select, selected, isEmpty, markSilent, addMedia, putChannel, hint, report } = host;
  /** No tiene ningún sample del usuario. */
  const silent = (channel: Channel) => library.idOf(channel.source) === EMPTY;
  const title = ({ name }: Sound) => name.replace(/\.[^.]+$/, '');

  /** Espera a que se lea ese archivo y, si no se puede, lo cuenta en cristiano. */
  async function decoding(file: { name: string }, work: Promise<SampleData>): Promise<SampleData> {
    try {
      return await work;
    } catch (e) {
      console.error(e);
      throw new Error(t('sample.failed', { file: file.name }));
    }
  }
  /** Lo lee y lo deja en la biblioteca del proyecto. */
  const read = (sound: Sound) => decoding(sound,
    typeof sound.source === 'string' ? library.get(sound.source) : sound.source().then((file) => library.add(file)));

  /** El preset de un archivo, si ese sonido lo es. */
  const presetIn = async ({ name, source }: Sound) =>
    (typeof source !== 'string' && isPreset(name) ? readPresetFile(await source()) : undefined);

  /** El canal de un archivo. */
  async function channelIn({ name, source }: Sound): Promise<ProjectFile> {
    const bytes = await (await (source as () => Promise<File>)()).arrayBuffer();
    const content = await decodeChannel(bytes).catch((e: unknown) => {
      console.error(e);
      throw new Error(explain(e, name, 'channelFile.bad'));
    });
    if (content.newer) hint(t('env.newer', { file: name, version: content.app ?? '?' }));
    return content;
  }

  /** Los puntos de bucle que traiga su archivo. Quedan puestos, sin encender el bucle. */
  function loopOf(sample: SampleData) {
    const file = library.filesOf([library.idOf(sample)]).at(0);
    return (file && readWavLoop(file.bytes)) ?? {};
  }

  /** De dónde salió el instrumento de cada canal, mientras no se recargue: deja elegir otro de los que trae. */
  const sources = new WeakMap<SampleData, { source: BankSource; index: number }>();
  const isBank = ({ name }: Sound) => isFont(name) || isSfz(name);
  async function sourceOf(sound: Sound): Promise<BankSource> {
    const open = sound.source as () => Promise<File>;
    return isSfz(sound.name) ? sfzSource([{ name: sound.name, open, near: sound.near }]) : fontSource(await open());
  }

  /** Pone en el canal uno de los instrumentos que hay en `source`. Solo se guarda ese. */
  async function setBank(entry: Entry, source: BankSource, index = 0): Promise<void> {
    const { channel } = entry;
    const { bank, missing } = await source.read(index);
    const sample = await library.add(new File([encodeBank(bank)], `${bank.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}${BANK_EXTENSION}`));
    if (!entries.includes(entry)) return;
    const was = channel.synth?.id === 'multi' ? channel.synth : undefined;
    // El nombre que haya puesto el usuario se queda.
    const own = was && channel.source.bank && channel.source.bank.name !== channel.name;
    await channel.load(own ? channel.name : bank.name, sample, defaultSampleFx(), was ?? createSynth('multi'));
    if (!was) {
      channel.fineTune = 0;
      channel.setParams({ root: DEFAULTS.root });
    }
    sources.set(sample, { source, index });
    markSilent();
    if (entries.includes(entry)) select(entry);
    if (missing > 0) hint(t('multi.missing', { n: missing, file: bank.name }));
  }
  /** Lo que necesita la pestaña de un canal de estos. */
  const bankOf = (entry: Entry): BankHost => ({
    name: () => entry.channel.source.bank?.name,
    empty: () => silent(entry.channel),
    source: () => sources.get(entry.channel.source),
    put: (source, index) => setBank(entry, source, index),
    load: (sound) => load(entry, sound),
  });

  /** Un efecto no va en un canal. */
  function playable(plugin: PluginInfo): PluginInfo {
    if (!plugin.instrument) throw new Error(t('presets.forSlot', { name: plugin.name }));
    return plugin;
  }

  /** Pone uno de fábrica. El canal se llama como lo que suena, mientras no se le haya puesto otro nombre. */
  async function putFactory(entry: Entry, preset: SynthPreset): Promise<void> {
    const { channel } = entry;
    const id = preset.name.split('.')[0] as SynthId;
    const name = presetLabel(preset);
    if (channel.synth?.id === id) {
      const was = synthPresets(id).flatMap((g) => g.presets).find((p) => markOf(p.name).id === channel.preset?.id);
      if (channel.name === kindName(id as Exclude<SynthId, 'plugin'>) || (was && channel.name === presetLabel(was))) channel.describe(name, channel.color);
    }
    await openPreset(entry, { kind: `synth.${id}`, name, values: readSynthParams(id, preset.params) });
    if (entries.includes(entry)) markFactory(channel, preset);
  }

  async function load(entry: Entry, sound: Sound): Promise<void> {
    if (sound.preset) return putFactory(entry, sound.preset);
    if (sound.plugin) return void await replace(entry, playable(sound.plugin));
    if (mediaKind(sound.name)) return addMedia(sound);
    if (isChannelFile(sound.name)) return putChannel(await channelIn(sound), entry);
    if (isBank(sound)) return setBank(entry, await sourceOf(sound));
    const preset = await presetIn(sound);
    if (preset) return openPreset(entry, preset);
    const sample = await read(sound);
    const { synth } = entry.channel;
    // Un granular se queda como está, con otro sonido.
    if (synth?.id === 'grain') await entry.channel.load(title(sound), sample, defaultSampleFx(), synth);
    else {
      await entry.channel.load(title(sound), sample);
      entry.channel.setParams(loopOf(sample));
    }
    markSilent();
    if (entries.includes(entry)) select(entry);
  }

  /** Pone un preset en un canal. Si es de otro instrumento, el canal pasa a ser ese, con su nombre. */
  async function openPreset(entry: Entry, { kind, name, values, sample }: PresetFile): Promise<void> {
    /** Guarda el que trae, y da su clave. */
    const keep = ({ id, size, ...file }: PresetSample) => {
      const stored = storedOf({ id, size, ...file });
      // Con la misma clave es el mismo sonido: no se guarda dos veces.
      if (stored && library.filesOf([id]).length === 0) library.store([stored]);
      else if (!stored && !id.startsWith('kit:')) library.store([], [{ id, name: file.name, size }]);
      return id;
    };
    const { channel } = entry;
    const target = presetTarget(kind)!;
    const whole = { root: DEFAULTS.root, ...WHOLE };
    if (target.type === 'effect') throw new Error(t('presets.forSlot', { name }));
    if (target.type === 'synth') {
      const params = readSynthParams(target.id, values);
      const other = channel.synth?.id !== target.id;
      const { id } = target;
      if (playsSample(id) && sample) await channel.load(name, await library.get(keep(sample)), defaultSampleFx(), createSynth(id, params));
      // El sample que hubiera no se queda en el proyecto, y su nota base tampoco. Salvo que lo vaya a tocar el granular.
      else if (other && !silent(channel) && !(id === 'grain' && !channel.synth)) await channel.load(name, await library.get(EMPTY), defaultSampleFx());
      if (other) {
        if (!entries.includes(entry)) return;
        channel.describe(name, channel.color);
        channel.fineTune = 0;
        channel.setParams(whole);
      }
      channel.setSynth(keepLanguage(channel, params), target.id);
      markOpened(channel, kind, name, params);
    } else {
      const { fx, params } = readSamplerValues(values);
      if (sample) {
        const { root, fineTune } = sample;
        await channel.load(name, await library.get(keep(sample)), fx);
        if (!entries.includes(entry)) return;
        channel.fineTune = fineTune;
        channel.setParams({ ...params, root, ...readCut({ ...sample }) });
      } else {
        if (channel.synth || channel.midi) await channel.load(name, await library.get(EMPTY), fx);
        if (!entries.includes(entry)) return;
        channel.setFx(fx);
        channel.setParams(params);
      }
      markOpened(channel, kind, name, samplerValues(channel.fx, channel.params));
    }
    markSilent();
    select(entry);
  }

  /**
   * El canal pasa a ser otro instrumento, vacío y con su nombre. Conserva las notas, la mezcla, el tiempo,
   * los efectos de nota, los grupos de corte, las voces y la zona de teclas: lo que no es del instrumento.
   */
  async function replace(entry: Entry, kind: ChannelKind): Promise<Entry | undefined> {
    if (kind === 'media') return pickMedia();
    const { channel } = entry;
    const { cutGroup, cutBy, cutSelf, polyphony, keyFrom, keyTo } = channel.params;
    // El sample que hubiera no se queda en el proyecto, salvo que lo vaya a tocar el granular.
    const kept = kind === 'grain' && !channel.synth && !channel.midi && !channel.visual && !silent(channel);
    if (!kept && (kind === 'sample' || !silent(channel))) await channel.load(kindName(kind), await library.get(EMPTY), defaultSampleFx());
    if (!entries.includes(entry)) return undefined;
    if (typeof kind === 'object') channel.setPlugin(placePlugin(kind));
    else if (kind === 'device') channel.setMidi({ output: devices.names()[0] ?? '', channel: 0 });
    else if (isVisual(kind)) channel.setVisual(createVisual(kind));
    else if (kind !== 'sample') channel.setSynth(createSynth(kind).params, kind);
    if (!kept) channel.describe(kindName(kind), channel.color);
    channel.fineTune = 0;
    channel.setParams({ ...DEFAULTS, ...WHOLE, cutGroup, cutBy, cutSelf, polyphony, keyFrom, keyTo });
    markSilent();
    select(entry);
    return entry;
  }

  /** El sample de un canal, con su archivo si es del usuario. */
  function presetSample(channel: Channel): PresetSample | undefined {
    const id = library.idOf(channel.source);
    if (id === EMPTY) return undefined;
    const file = library.filesOf([id]).at(0);
    const { root } = channel.params;
    return {
      id, name: file?.name ?? library.missingOf([id]).at(0)?.name ?? channel.name,
      size: file?.bytes.byteLength ?? library.missingOf([id]).at(0)?.size ?? 0, bytes: file?.bytes,
      root, fineTune: channel.fineTune, ...packCut(channel.params),
    };
  }

  /** Canal nuevo con ese sample, antes de `before` o al final. */
  async function insert(name: string, sample: SampleData, before?: Entry, kind: ChannelKind = 'sample'): Promise<Entry> {
    const channel = await Channel.create(ctx, name, sample, master);
    if (typeof kind === 'object') channel.setPlugin(placePlugin(kind));
    else if (kind === 'device') channel.setMidi({ output: devices.names()[0] ?? '', channel: 0 });
    else if (isVisual(kind)) channel.setVisual(createVisual(kind));
    else if (kind !== 'sample') channel.setSynth(kind === 'voice' ? { language: Math.max(0, (LANGUAGES as readonly string[]).indexOf(language())) } : {}, kind);
    else channel.setParams(loopOf(sample));
    // Ni los equipos ni el vídeo suenan: no necesitan pista.
    if (typeof kind === 'object' || (kind !== 'device' && !isVisual(kind))) channel.mixerTrack = freeTrack(mixer, entries.map((e) => e.channel));
    const found = before ? entries.indexOf(before) : -1;
    const at = found < 0 ? entries.length : found;
    add(channel, at);
    markSilent();
    return entries[at];
  }
  /** Una foto o un vídeo: su canal y, si tiene sonido, otro que lo toca. Los dos usan el mismo archivo. */
  async function insertMedia(sound: Sound): Promise<Channel[]> {
    const kind = mediaKind(sound.name);
    if (!kind || typeof sound.source === 'string') throw new Error(t('media.failed', { file: sound.name }));
    const file = await sound.source();
    const about = await MediaFiles.describe(file, sound.name, kind).catch((e: unknown) => {
      console.error(e);
      throw new Error(t('media.failed', { file: sound.name }));
    });
    const audio = kind === 'video' ? await library.add(file).catch(() => undefined) : undefined;
    const id = audio ? library.idOf(audio) : await library.keep(file);
    const { channel: seen } = await insert(title(sound), await library.get(EMPTY), undefined, 'media');
    seen.setVisual({ ...createVisual('media'), media: { id, ...about } });
    markSilent();
    if (!audio) return [seen];
    return [seen, (await insert(title(sound), audio)).channel];
  }
  async function insertSound(sound: Sound): Promise<void> {
    if (sound.preset) return putFactory(await insert(sound.name, await library.get(EMPTY)), sound.preset);
    if (sound.plugin) return void await insertNew(playable(sound.plugin));
    if (mediaKind(sound.name)) return addMedia(sound);
    if (isChannelFile(sound.name)) return putChannel(await channelIn(sound));
    if (isBank(sound)) {
      const source = await sourceOf(sound);
      return setBank(await insert(kindName('multi'), await library.get(EMPTY), undefined, 'multi'), source);
    }
    const preset = await presetIn(sound);
    if (!preset) return void await insert(title(sound), await read(sound));
    // Antes de crear el canal, para no dejar uno vacío.
    if (presetTarget(preset.kind)?.type === 'effect') throw new Error(t('presets.forSlot', { name: preset.name }));
    await openPreset(await insert(preset.name, await library.get(EMPTY)), preset);
  }
  /** Un canal vacío, en el que cargar un sample, o un sintetizador. Contesta cuál es; una foto o un vídeo, que ya trae lo suyo, nada. */
  const insertNew = async (kind: ChannelKind, before?: Entry) => (kind === 'media' ? pickMedia() : insert(kindName(kind), await library.get(EMPTY), before, kind));
  /** Pide el archivo: un canal de foto o vídeo sin ninguno no sería nada. */
  async function pickMedia(): Promise<undefined> {
    const file = await pickAny(MEDIA_EXTENSIONS.join(','));
    if (file) await addMedia(soundOf(file));
  }
  // Lo que se oye al pulsar un sonido del navegador. No entra en el proyecto.
  let heard: Playing | undefined;
  let previews = 0;
  /** Para dejar de calcular lo que ya no se va a oír. */
  let working = new AbortController();
  /** El que toca los presets de fábrica antes de ponerlos: un canal fuera del rack, que solo existe si se usa. */
  let trying: Promise<Channel> | undefined;
  function stopPreview(): void {
    previews++;
    working.abort();
    working = new AbortController();
    heard?.stop();
    heard = undefined;
    void trying?.then((channel) => channel.silence());
  }
  /** Ese sonido como un canal suelto, para oírlo o calcularlo sin ponerlo. Un sample normal, un plugin y un banco no lo necesitan o no pueden. */
  async function trial(sound: Sound): Promise<Trial | undefined> {
    const { name, source, preset, trial: how } = sound;
    if (typeof source === 'string' && !preset) {
      return source ? trialOf(presetProject({ kind: SAMPLER, name, values: {}, sample: { id: source, name, size: 0, root: DEFAULTS.root, fineTune: 0, ...packCut(WHOLE) } }), (id) => library.get(id)) : undefined;
    }
    if (preset) {
      const { id, params } = synthPreset(preset.name);
      return { ...trialOf(presetProject({ kind: `synth.${id}`, name, values: params }), (id) => library.get(id)), ...how };
    }
    /** Los que trae el archivo; de los demás, solo los de fábrica: no se apunta que falten en esta canción. */
    const inside = (all: { id: string; bytes?: ArrayBuffer }[]) => (id: string) => {
      const own = all.find((s) => s.id === id)?.bytes;
      return own ? library.decode(own) : library.get(id === EMPTY || id.startsWith('kit:') ? id : EMPTY);
    };
    if (isChannelFile(name)) {
      const { project, samples } = await channelIn(sound);
      return trialOf(project, inside(samples));
    }
    const read = await presetIn(sound);
    if (!read) return undefined;
    if (presetTarget(read.kind)?.type === 'effect') throw new Error(t('presets.forSlot', { name: read.name }));
    return trialOf(presetProject(read), inside(read.sample ? [read.sample] : []));
  }
  async function preview(sound: Sound): Promise<void> {
    stopPreview();
    const mine = previews;
    const { source, preset, trial: how } = sound;
    if (preset && how) {
      trying ??= library.get(EMPTY).then((sample) => Channel.create(ctx, '', sample, master));
      const [channel] = await Promise.all([trying, ctx.resume()]);
      if (mine !== previews) return;
      const { id, params } = synthPreset(preset.name);
      channel.setSynth(params, id);
      for (const note of how.notes) channel.noteOn(note, { preview: true, duration: how.seconds, velocity: how.notes.length > 1 ? 0.6 : 1 });
      return;
    }
    if (isPreset(sound.name) || isChannelFile(sound.name)) {
      const { signal } = working;
      // Desde la pulsación: después, el navegador ya no deja.
      const [found] = await Promise.all([trial(sound), ctx.resume()]);
      const made = found && !signal.aborted ? await renderNote(found.project, found, found.sampleOf, ctx.sampleRate, { signal }) : undefined;
      if (mine !== previews) return;
      if (!made) return hint(t('toSample.silent', { name: sound.name }));
      const playing = await play(made, { gain: 1 });
      if (mine === previews) heard = playing;
      else playing.stop();
      return;
    }
    const sample = await decoding(sound, typeof source === 'string' ? library.get(source)
      : source().then(async (file) => decodeSample(ctx, await file.arrayBuffer())));
    if (mine !== previews) return;
    // Como sonaría en un canal nuevo.
    const playing = await play(sample, { gain: DEFAULT_VOLUME ** 2 });
    if (mine === previews) heard = playing;
    else playing.stop();
  }

  /** Carga en el canal elegido. Si ya suena a algo, pregunta antes. */
  function use(sound: Sound, x: number, y: number): void {
    const entry = selected();
    const put = (work: Promise<void>) => report(work.then(() =>
      hint(t('browser.used', { name: sound.name, channel: selected()?.channel.name ?? '' }))));
    if (!entry) return put(insertSound(sound));
    if (isEmpty(entry.channel)) return put(load(entry, sound));
    openChoice(t('browser.replace', { channel: entry.channel.name, name: sound.name }), [
      { label: t('browser.overwrite'), run: () => put(load(entry, sound)) },
      { label: t('browser.new'), run: () => put(insertSound(sound)) },
    ], x, y);
  }

  /** Un canal nuevo que ya suena a eso, al final del rack. */
  async function newChannel(name: string, sound: ChannelSound): Promise<Channel> {
    const kit = sound.startsWith('kit:');
    const { channel } = await insert(name, await library.get(kit ? sound : EMPTY));
    if (!kit) setPreset(channel, sound as SynthPresetName);
    return channel;
  }
  function setPreset(channel: Channel, preset: SynthPresetName): void {
    const { id, params } = synthPreset(preset);
    channel.preset = markOf(preset);
    channel.setSynth(params, id);
    markSilent();
  }

  return { load, openPreset, replace, presetSample, insertMedia, insertSound, insertNew, newChannel, setPreset, bankOf, decoding, preview, stopPreview, trial, use };
}
