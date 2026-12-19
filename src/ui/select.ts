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
export function createSelect<T>(label: Key, choices: Choice<T>[], get: () => T, change: (value: T) => void): Control {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'select-box';
  el.setAttribute('aria-haspopup', 'menu');
  tag(el, 'label', label);
  const text = el.appendChild(document.createElement('span'));
  const refresh = () => {
    if (choices.length === 0) return;
    const now = choices.find((c) => c.value === get()) ?? choices[0];
    text.removeAttribute('data-t');
    if (now.name) text.textContent = now.name;
    else tag(text, 'text', now.label, now.args);
  };
  el.onclick = () => {
    const { left, bottom } = el.getBoundingClientRect();
    openMenu(left, bottom, t(label), [[choices.map((c) => ({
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
