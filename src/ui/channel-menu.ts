import type { Channel } from '../core/channel.ts';
import { openMenu, openPopup } from './popup.ts';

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
  remove(): void;
}

// Común a todos los canales: se puede copiar de uno y pegar en otro.
let clipboard: boolean[] | undefined;

function button(text: string, type: 'button' | 'submit' = 'button'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = type;
  b.className = 'key';
  b.textContent = text;
  return b;
}

function form(...children: (Node | string)[]): HTMLFormElement {
  const el = document.createElement('form');
  el.className = 'form';
  el.append(...children);
  return el;
}

function field(text: string, type: string, value: string): { label: HTMLLabelElement; input: HTMLInputElement } {
  const label = document.createElement('label');
  const input = document.createElement('input');
  Object.assign(input, { type, value });
  label.append(text, input);
  return { label, input };
}

function openRename(channel: Channel, x: number, y: number): void {
  const name = field('Nombre', 'text', channel.name);
  const color = field('Color', 'color', channel.color ?? '#62707a');
  const plain = button('Sin color');
  const el = form(name.label, color.label, plain, button('Aceptar', 'submit'));
  const apply = (next: string | undefined) => {
    channel.describe(name.input.value.trim() || channel.name, next);
    close();
  };
  let picked = channel.color;
  color.input.oninput = () => { picked = color.input.value; };
  plain.onclick = () => apply(undefined);
  el.onsubmit = (e) => {
    e.preventDefault();
    apply(picked);
  };
  const close = openPopup(el, x, y);
  name.input.select();
}

function openRemove(channel: Channel, x: number, y: number, remove: () => void): void {
  const cancel = button('Cancelar');
  const el = form(`¿Eliminar «${channel.name}» y sus pasos?`, button('Eliminar', 'submit'), cancel);
  el.onsubmit = (e) => {
    e.preventDefault();
    close();
    remove();
  };
  const close = openPopup(el, x, y);
  cancel.onclick = close;
  cancel.focus();
}

/** Menú del botón derecho sobre el nombre del canal. */
export function openChannelMenu(channel: Channel, x: number, y: number, actions: ChannelActions): void {
  const fill = (every: number) => ({
    label: `Rellenar cada ${every} pasos`,
    run: () => channel.setSteps(channel.steps.map((_, i) => i < channel.length && i % every === 0)),
  });
  const copy = () => { clipboard = [...channel.steps]; };
  openMenu(x, y, channel.name, [[
    [{ label: 'Renombrar y color…', run: () => openRename(channel, x, y) }],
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
      { label: 'Eliminar…', run: () => openRemove(channel, x, y, actions.remove) },
    ],
  ], [
    [
      {
        label: 'Cortar pasos',
        run() {
          copy();
          channel.setSteps(channel.steps.map(() => false));
        },
      },
      { label: 'Copiar pasos', run: copy },
      { label: 'Pegar pasos', disabled: !clipboard, run: () => { if (clipboard) channel.setSteps(clipboard); } },
    ],
    [fill(2), fill(4), fill(8)],
    [
      { label: 'Rotar a la izquierda', shortcut: 'Ctrl+Mayús+←', run: () => channel.rotate(-1) },
      { label: 'Rotar a la derecha', shortcut: 'Ctrl+Mayús+→', run: () => channel.rotate(1) },
    ],
  ]]);
}
