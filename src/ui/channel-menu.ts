import type { Channel } from '../core/channel.ts';
import { stepNote, type PatternNote } from '../core/notes.ts';
import { openConfirm, openRename } from './forms.ts';
import { openMenu } from './popup.ts';

export const AUDIO_FILES = '.wav,.ogg,.mp3,.flac';

/** Abre el selector de archivos. Hay que llamarlo desde un gesto del usuario. */
export function pickSample(chosen: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = AUDIO_FILES;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) chosen(file);
  };
  input.click();
}

export interface ChannelActions {
  load(file: File): void;
  /** Canal nuevo, justo antes de este. */
  insert(file: File): void;
  clone(): void;
  openRoll(): void;
  toggleGraph(): void;
  /** Si el graph editor está abierto. */
  graph: boolean;
  remove(): void;
}

// Común a todos los canales: se puede copiar de uno y pegar en otro.
let clipboard: PatternNote[] | undefined;

/** Menú del botón derecho sobre el nombre del canal. */
export function openChannelMenu(channel: Channel, x: number, y: number, actions: ChannelActions): void {
  const fill = (every: number) => ({
    label: `Rellenar cada ${every} pasos`,
    run: () => channel.setNotes(Array.from({ length: channel.length / every }, (_, i) => stepNote(i * every))),
  });
  const copy = () => { clipboard = channel.notes.map((n) => ({ ...n })); };
  openMenu(x, y, channel.name, [[
    [
      { label: 'Piano roll', shortcut: 'F7', run: actions.openRoll },
      { label: 'Graph editor', shortcut: 'Ctrl+K', checked: actions.graph, run: actions.toggleGraph },
    ],
    [{ label: 'Renombrar y color…', run: () => openRename(channel, x, y, (name, color) => channel.describe(name, color)) }],
    [
      { label: 'Cargar sample…', run: () => pickSample(actions.load) },
      {
        label: 'Cortarse a sí mismo', checked: channel.params.cutSelf,
        run: () => channel.setParams({ cutSelf: !channel.params.cutSelf }),
      },
    ],
    [
      { label: 'Insertar canal…', run: () => pickSample(actions.insert) },
      { label: 'Clonar', run: actions.clone },
      { label: 'Eliminar…', run: () => openConfirm(`¿Eliminar «${channel.name}» y sus pasos?`, 'Eliminar', x, y, actions.remove) },
    ],
  ], [
    [
      {
        label: 'Cortar pasos',
        run() {
          copy();
          channel.setNotes([]);
        },
      },
      { label: 'Copiar pasos', run: copy },
      { label: 'Pegar pasos', disabled: !clipboard, run: () => { if (clipboard) channel.setNotes(clipboard); } },
    ],
    [fill(2), fill(4), fill(8)],
    [
      { label: 'Rotar a la izquierda', shortcut: 'Ctrl+Mayús+←', run: () => channel.rotate(-1) },
      { label: 'Rotar a la derecha', shortcut: 'Ctrl+Mayús+→', run: () => channel.rotate(1) },
    ],
  ]]);
}
