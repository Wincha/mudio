import type { Channel } from '../core/channel.ts';
import { t, tag } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { onMenu } from './long-press.ts';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** La nota MIDI 60 es C5. */
export const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12)}`;

const WHITE = 16;
const KEYS_HEIGHT = 76;

/** Interruptor de si el canal sigue el tono general. */
export function followsMain(channel: Channel): Control {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'check';
  const led = document.createElement('i');
  led.className = 'option';
  el.append(led, tag(document.createElement('span'), 'text', 'main.pitch.follow'));
  el.onclick = () => channel.setParams({ mainPitch: !channel.params.mainPitch });
  const refresh = () => { for (const x of [el, led]) x.setAttribute('aria-pressed', String(channel.params.mainPitch)); };
  refresh();
  return { el, refresh };
}

export interface Piano extends Control {
  /** Lleva la nota base al centro. Hay que llamarlo con el teclado ya en pantalla. */
  center(): void;
}

/**
 * Teclado para escuchar el canal (clic) y elegir la nota base (clic derecho). Con `zone`, arrastrar en la regla
 * elige la zona de teclas en la que suena, y el clic derecho en ella la quita.
 */
export function createPiano(channel: Channel, hint: (text: string) => void, zone = true): Piano {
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
  const ruler = document.createElement('div');
  ruler.className = 'piano-ruler';
  const band = document.createElement('div');
  band.className = 'piano-zone';
  ruler.append(band);
  strip.append(...(zone ? [ruler] : []), ...keys);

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
    if (note) hint(t('piano.tip', { note }));
    if (playing !== undefined) play(e);
  };
  strip.onpointerup = strip.onpointerleave = (e) => {
    stop(e.timeStamp);
    if (e.type === 'pointerleave') hint('');
  };
  onMenu(strip, (_x, _y, target) => {
    const key = target.closest<HTMLElement>('[data-note]');
    if (key) channel.setParams({ root: Number(key.dataset.note) });
  });

  /** La tecla bajo ese punto de la regla: una negra si cae en ella. */
  const noteAt = (e: PointerEvent) => {
    const x = e.clientX - strip.getBoundingClientRect().left;
    const at = (black: boolean) => keys.findIndex((key) => key.classList.contains('black') === black
      && x >= key.offsetLeft && x < key.offsetLeft + (black ? 10 : WHITE));
    const note = at(true) >= 0 ? at(true) : at(false);
    return note >= 0 ? note : x < 0 ? 0 : 127;
  };
  let anchor: number | undefined;
  const reach = (e: PointerEvent) => {
    if (anchor === undefined) return;
    const note = noteAt(e);
    const [keyFrom, keyTo] = [Math.min(anchor, note), Math.max(anchor, note)];
    if (keyFrom !== channel.params.keyFrom || keyTo !== channel.params.keyTo) channel.setParams({ keyFrom, keyTo });
  };
  ruler.onpointerdown = (e) => {
    // Que el teclado no suelte la captura: sin ella no se podría arrastrar.
    e.stopPropagation();
    if (e.button !== 0) return;
    ruler.setPointerCapture(e.pointerId);
    anchor = noteAt(e);
    reach(e);
  };
  ruler.onpointermove = reach;
  ruler.onpointerup = ruler.onpointercancel = () => { anchor = undefined; };
  ruler.onpointerenter = () => hint(t('piano.zone.tip'));
  ruler.onpointerleave = () => hint('');
  onMenu(ruler, () => channel.setParams({ keyFrom: 0, keyTo: 127 }));

  const refresh = () => {
    const { root, keyFrom, keyTo } = channel.params;
    keys.forEach((key, n) => {
      key.classList.toggle('root', n === root);
      key.classList.toggle('out', zone && (n < keyFrom || n > keyTo));
    });
    const whole = keyFrom === 0 && keyTo === 127;
    band.hidden = whole;
    if (whole) return;
    const [first, last] = [keys[keyFrom], keys[keyTo]];
    band.style.left = first.style.left;
    band.style.width = `${parseFloat(last.style.left) + (last.classList.contains('black') ? 10 : WHITE) - parseFloat(first.style.left)}px`;
  };
  refresh();
  return {
    el, refresh,
    center() {
      const key = keys[channel.params.root];
      el.scrollLeft = key.offsetLeft - el.clientWidth / 2;
    },
  };
}
