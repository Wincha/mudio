import { t, tag, type Args, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { openMenu } from './popup.ts';

export interface Choice<T> {
  value: T;
  label: Key;
  args?: Args;
  /** Para lo que no se traduce, en lugar de `label`. */
  name?: string;
}

/** Desplegable con el aspecto de la aplicación; el nativo lo dibuja cada sistema a su manera. */
/** `choices` puede ser una función, si la lista cambia: se pide al pintar y al abrir. */
export function createSelect<T>(label: Key, choices: Choice<T>[] | (() => Choice<T>[]), get: () => T, change: (value: T) => void): Control {
  const list = () => (typeof choices === 'function' ? choices() : choices);
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'select-box';
  el.setAttribute('aria-haspopup', 'menu');
  tag(el, 'label', label);
  const text = el.appendChild(document.createElement('span'));
  const refresh = () => {
    const all = list();
    if (all.length === 0) return;
    const now = all.find((c) => c.value === get()) ?? all[0];
    text.removeAttribute('data-t');
    if (now.name) text.textContent = now.name;
    else tag(text, 'text', now.label, now.args);
  };
  el.onclick = () => {
    const { left, bottom } = el.getBoundingClientRect();
    openMenu(left, bottom, t(label), [[list().map((c) => ({
      label: c.name ?? t(c.label, c.args), checked: c.value === get(),
      run() {
        change(c.value);
        refresh();
        // Si se queda el foco, el espacio abriría la lista en vez de reproducir.
        el.blur();
      },
    }))]]);
  };
  refresh();
  return { el, refresh };
}
