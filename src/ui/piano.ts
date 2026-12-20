import type { Channel } from '../core/channel.ts';
import { t } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { onMenu } from './long-press.ts';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** La nota MIDI 60 es C5. */
export const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12)}`;

const WHITE = 16;
const KEYS_HEIGHT = 76;

export interface Piano extends Control {
  /** Lleva la nota base al centro. Hay que llamarlo con el teclado ya en pantalla. */
  center(): void;
}

/** Teclado para escuchar el canal (clic) y, con `roots`, elegir la nota base (clic derecho). */
export function createPiano(channel: Channel, hint: (text: string) => void, roots = true): Piano {
  const el = document.createElement('div');
  el.className = 'piano';
  const strip = document.createElement('div');
  strip.className = 'piano-strip';
  el.append(strip);

  let whites = 0;
  const keys = Array.from({ length: 128 }, (_, note) => {
    const key = document.createElement('div');
    const black = NAMES[note % 12].includes('#');
    key.className = black ? 'black' : 'white';
    key.dataset.note = String(note);
    key.style.left = `${whites * WHITE - (black ? 5 : 0)}px`;
    if (!black) whites++;
    if (note % 12 === 0) key.dataset.label = noteName(note);
    return key;
  });
  strip.style.width = `${whites * WHITE}px`;
  strip.append(...keys);

  const keyAt = (e: Event) => (e.target as Element).closest<HTMLElement>('[data-note]');
  let playing: number | undefined;
  const stop = (at: number) => {
    if (playing === undefined) return;
    channel.noteOff(playing, at);
    keys[playing].classList.remove('down');
    playing = undefined;
  };
  const play = (e: PointerEvent) => {
    const key = keyAt(e);
    if (!key) return;
    const note = Number(key.dataset.note);
    if (note === playing) return;
    stop(e.timeStamp);
    // Cuanto más abajo se pulsa, más fuerte.
    const y = e.clientY - key.getBoundingClientRect().top;
    const velocity = Math.min(1, Math.max(0.1, y / (key.classList.contains('black') ? 50 : KEYS_HEIGHT)));
    channel.noteOn(note, { velocity, pressedAt: e.timeStamp });
    key.classList.add('down');
    playing = note;
  };
  strip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    // En táctil el navegador captura el puntero, y no se podría deslizar a otra tecla.
    if (target.hasPointerCapture(e.pointerId)) target.releasePointerCapture(e.pointerId);
    play(e);
  };
  strip.onpointerover = (e) => {
    const key = keyAt(e);
    const note = key && noteName(Number(key.dataset.note));
    if (note) hint(roots ? t('piano.tip', { note }) : note);
    if (playing !== undefined) play(e);
  };
  strip.onpointerup = strip.onpointerleave = (e) => {
    stop(e.timeStamp);
    if (e.type === 'pointerleave') hint('');
  };
  if (roots) onMenu(strip, (_x, _y, target) => {
    const key = target.closest<HTMLElement>('[data-note]');
    if (key) channel.setParams({ root: Number(key.dataset.note) });
  });

  const refresh = () => keys.forEach((key, n) => key.classList.toggle('root', roots && n === channel.params.root));
  refresh();
  return {
    el, refresh,
    center() {
      const key = keys[roots ? channel.params.root : 60];
      el.scrollLeft = key.offsetLeft - el.clientWidth / 2;
    },
  };
}
