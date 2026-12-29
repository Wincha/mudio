import type { Channel } from '../core/channel.ts';
import { burnNotes, noteFxUsed } from '../core/note-fx.ts';
import { AUDIO_EXTENSIONS } from '../core/folders.ts';
import type { PluginInfo } from '../core/plugins.ts';
import type { SynthId } from '../core/synth.ts';
import { isVisual, type VisualId } from '../core/visual.ts';
import { stepNote, type PatternNote } from '../core/notes.ts';
import { shortcut, t } from '../i18n/index.ts';
import { pickAny } from './files.ts';
import { openConfirm, openRename } from './forms.ts';
import { pluginMenu } from './plugins.ts';
import { openMenu, type MenuGroup } from './popup.ts';

export const AUDIO_FILES = AUDIO_EXTENSIONS.join(',');

/** Abre el selector de archivos. Hay que llamarlo desde un gesto del usuario. */
export const pickSample = (chosen: (file: File) => void) => void pickAny(AUDIO_FILES).then((file) => { if (file) chosen(file); });

export type ChannelKind = 'sample' | 'device' | Exclude<SynthId, 'plugin'> | VisualId | PluginInfo;
export const kindName = (kind: ChannelKind) =>
  (typeof kind === 'object' ? kind.name : t(kind === 'sample' || kind === 'device' ? kind : isVisual(kind) ? `visual.${kind}` : `synth.${kind}`));

export interface ChannelActions {
  load(file: File): void;
  openPreset(): void;
  /** Guarda el canal entero en un archivo. */
  save(): void;
  /** Pasa a un sample lo que suena con una nota. Si no suena aquí, nada. */
  toSample?: () => void;
  /** Canal nuevo y vacío, justo antes de este. */
  insert(kind: ChannelKind): void;
  /** Cambia su instrumento por otro, vacío. Conserva las notas y la mezcla. */
  replace(kind: ChannelKind): void;
  /** La lleva a una pista del mixer sin usar, con su nombre. Sin ninguna libre, nada. */
  newTrack?: () => void;
  clone(): void;
  /** Abre el relleno avanzado. */
  fill(): void;
  /** Lo pone de clip de audio en el playlist. Sin sample, nada. */
  toPlaylist?: () => void;
  /** Lo pasa a un clip de audio, y lo silencia. Si no suena aquí, nada. */
  freeze?: () => void;
  /** Abre el troceador. Sin sample que trocear, nada. */
  slice?: () => void;
  /** Abre el editor de tono de su voz. Sin sample, nada. */
  retune?: () => void;
  /** Los demás canales, de los que puede recibir notas. */
  others: { id: number; name: string }[];
  /** Pasa a notas lo que suena en su sample. Sin sample, nada. */
  transcribe?: () => void;
  /** Pone aquí las notas de un archivo MIDI. */
  midiNotes(): void;
  /** Con qué pads se toca. */
  pads(): void;
  /** Separa en pistas la canción que hay en su sample. Sin sample, nada. */
  separate?: () => void;
  /** Quita las pausas de sus clips de audio. Sin ninguno, nada. */
  silences?: () => void;
  /** Mide el tempo de su sample. Sin sample, nada. */
  detectTempo?: () => void;
  openRoll(): void;
  /** Abre el visor, si es un canal de vídeo. */
  video?: () => void;
  toggleGraph(): void;
  /** Si el graph editor está abierto. */
  graph: boolean;
  remove(): void;
  /** Lo marca, o lo quita de los marcados. */
  mark(): void;
  marked: boolean;
  /** A cuántos les toca: los marcados, si es uno de ellos. */
  count: number;
  /** Calla los demás canales. Repetirlo los deja como estaban. */
  solo(): void;
  /** Elige en qué grupo del rack va. */
  group(): void;
  rename(name: string, color: string | undefined): void;
  /** Lo sube o lo baja un puesto. Sin ello, ya está en ese extremo. */
  up?(): void;
  down?(): void;
}

/** Qué clase de canal añadir. `more`, lo que vaya detrás; `first`, delante. */
export function openAddMenu(x: number, y: number, add: (kind: ChannelKind) => void, title = t('channel.add'), more: MenuGroup[] = [], first: MenuGroup = []): void {
  const group = (title: string, ...kinds: ChannelKind[]) =>
    ({ title, items: kinds.map((kind) => ({ label: kindName(kind), run: () => add(kind) })) });
  openMenu(x, y, title, [[
    ...('length' in first && first.length === 0 ? [] : [first]), group(t('channel.samples'), 'sample'), group(t('channel.synths'), 'trio', 'wave', 'fm', 'guitar', 'voice', 'multi', 'grain'), group(t('channel.drums'), 'kick', 'drum'),
    group(t('channel.devices'), 'device'), group(t('channel.video'), 'scope', 'text', 'dancer', 'karaoke', 'media'),
    ...more, ...pluginMenu(true, add),
  ]], true);
}

// Común a todos los canales: se puede copiar de uno y pegar en otro.
let clipboard: PatternNote[] | undefined;

/** Menú del botón derecho sobre el nombre del canal. */
export function openChannelMenu(channel: Channel, x: number, y: number, actions: ChannelActions): void {
  const fill = (every: number) => ({
    label: t('menu.fill', { n: every }),
    run: () => channel.setNotes(Array.from({ length: channel.length / every }, (_, i) => stepNote(i * every))),
  });
  const many = actions.count > 1 ? ` (${actions.count})` : '';
  const copy = () => { clipboard = channel.notes.map((n) => ({ ...n })); };
  openMenu(x, y, channel.name, [[
    [
      { label: t('roll'), shortcut: 'F7', run: actions.openRoll },
      { label: t('graph'), shortcut: 'Ctrl+K', checked: actions.graph, run: actions.toggleGraph },
      ...(actions.video ? [{ label: t('video.open'), run: actions.video }] : []),
    ],
    [
      { label: t('menu.rename'), run: () => openRename(channel, x, y, actions.rename) },
      { label: t('rack.mark'), checked: actions.marked, run: actions.mark },
      { label: t(many ? 'rack.soloAll' : 'rack.solo') + many, run: actions.solo },
      { label: t('menu.up') + many, shortcut: shortcut('Alt+↑'), disabled: !actions.up, run: () => actions.up?.() },
      { label: t('menu.down') + many, shortcut: shortcut('Alt+↓'), disabled: !actions.down, run: () => actions.down?.() },
      { label: t('menu.group') + many, checked: channel.group !== undefined, run: actions.group },
      { label: t('menu.newTrack') + many, disabled: !actions.newTrack, run: () => actions.newTrack?.() },
    ],
    [
      { label: t('menu.load'), run: () => pickSample(actions.load) },
      { label: t('presets.open'), run: actions.openPreset },
      { label: t('channelFile.save'), run: actions.save },
      { label: t('toSample'), disabled: !actions.toSample, run: () => actions.toSample?.() },
      { label: t('menu.toPlaylist'), disabled: !actions.toPlaylist, run: () => actions.toPlaylist?.() },
      { label: t('menu.freeze'), disabled: !actions.freeze, run: () => actions.freeze?.() },
      { label: t('menu.slice'), disabled: !actions.slice, run: () => actions.slice?.() },
      { label: t('menu.retune'), disabled: !actions.retune, run: () => actions.retune?.() },
      { label: t('menu.separate'), disabled: !actions.separate, run: () => actions.separate?.() },
      { label: t('menu.silences'), disabled: !actions.silences, run: () => actions.silences?.() },
      { label: t('menu.detect'), disabled: !actions.detectTempo, run: () => actions.detectTempo?.() },
      { label: t('menu.transcribe'), disabled: !actions.transcribe, run: () => actions.transcribe?.() },
      { label: t('menu.midiNotes'), disabled: channel.visual !== undefined, run: actions.midiNotes },
      {
        label: t('menu.receive'), checked: channel.receives !== undefined, disabled: actions.others.length === 0,
        run: () => openMenu(x, y, t('menu.receive'), [[
          [{ label: t('menu.receive.none'), checked: channel.receives === undefined, run: () => { channel.receives = undefined; } }],
          actions.others.map(({ id, name }) => ({ label: name, checked: channel.receives === id, run: () => { channel.receives = id; } })),
        ]], true),
      },
      {
        label: t('menu.midiIn'), checked: channel.midiIn !== undefined, disabled: channel.visual !== undefined,
        run: () => openMenu(x, y, t('menu.midiIn'), [[[{ label: t('menu.midiIn.none'), checked: channel.midiIn === undefined, run: () => { channel.midiIn = undefined; } }]],
          ...[0, 8].map((from) => [Array.from({ length: 8 }, (_, i) => from + i).map((n) => (
            { label: String(n + 1), checked: channel.midiIn === n, run: () => { channel.midiIn = n; } }))])], true),
      },
      { label: t('pads.menu'), checked: channel.pads.length > 0, disabled: channel.visual !== undefined, run: actions.pads },
      {
        label: t('menu.cutSelf'), checked: channel.params.cutSelf,
        run: () => channel.setParams({ cutSelf: !channel.params.cutSelf }),
      },
    ],
    [
      { label: t('menu.insert'), run: () => openAddMenu(x, y, actions.insert) },
      { label: t('menu.replace'), run: () => openAddMenu(x, y, actions.replace, t('menu.replaceWith')) },
      { label: t('menu.clone') + many, run: actions.clone },
      { label: t('menu.remove') + many, run: () => openConfirm(many ? t('rack.removeAll', { count: actions.count }) : t('channel.remove', { name: channel.name }), t('remove'), x, y, actions.remove) },
    ],
  ], [
    [
      {
        label: t('menu.cut'),
        run() {
          copy();
          channel.setNotes([]);
        },
      },
      { label: t('menu.copy'), run: copy },
      { label: t('menu.paste'), disabled: !clipboard, run: () => { if (clipboard) channel.setNotes(clipboard); } },
    ],
    [fill(2), fill(4), fill(8), { label: t('menu.advancedFill'), run: actions.fill }],
    [{
      label: t('menu.burn'), disabled: !noteFxUsed(channel.noteFx),
      run() {
        const burnt = burnNotes(channel.notes, channel.noteFx, channel.length);
        channel.setNotes(burnt.notes);
        channel.noteFx = burnt.fx;
      },
    }],
    [
      { label: t('menu.left'), shortcut: shortcut('Ctrl+Shift+←'), run: () => channel.rotate(-1) },
      { label: t('menu.right'), shortcut: shortcut('Ctrl+Shift+→'), run: () => channel.rotate(1) },
    ],
  ]]);
}
