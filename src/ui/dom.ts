import { tag, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';

/** Lo que casi toda la interfaz crea a mano. */

export function div(className: string, ...content: (Node | string)[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

/** Botón con texto. */
export function keyButton(label: Key, onclick: () => void, className = 'key'): HTMLButtonElement {
  const b = tag(document.createElement('button'), 'text', label);
  b.type = 'button';
  b.className = className;
  b.onclick = onclick;
  return b;
}

/** Casilla con su piloto. */
export function checkButton(label: Key, get: () => boolean, change: (on: boolean) => void): Control {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'check';
  const led = document.createElement('i');
  led.className = 'option';
  el.append(led, tag(document.createElement('span'), 'text', label));
  el.onclick = () => change(!get());
  return { el, refresh: () => { for (const x of [el, led]) x.setAttribute('aria-pressed', String(get())); } };
}
