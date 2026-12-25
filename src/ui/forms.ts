import { t } from '../i18n/index.ts';
import { openPopup } from './popup.ts';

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

/** Pide nombre y color para un canal o un patrón. */
export function openRename(
  now: { name: string; color?: string }, x: number, y: number, done: (name: string, color: string | undefined) => void,
): void {
  const name = field(t('name'), 'text', now.name);
  const color = field(t('color'), 'color', now.color ?? '#62707a');
  const plain = button(t('noColor'));
  const el = form(name.label, color.label, plain, button(t('accept'), 'submit'));
  const apply = (next: string | undefined) => {
    done(name.input.value.trim() || now.name, next);
    close();
  };
  let picked = now.color;
  color.input.oninput = () => { picked = color.input.value; };
  plain.onclick = () => apply(undefined);
  el.onsubmit = (e) => {
    e.preventDefault();
    apply(picked);
  };
  const close = openPopup(el, x, y);
  name.input.select();
}

/** Pide un nombre, u otra cosa que diga `label`. `problem` dice por qué no vale, si no vale: se ve en el formulario, que no se cierra. */
export function openName(now: string, action: string, x: number, y: number, done: (name: string) => void, problem?: (name: string) => string | undefined,
  label = t('name')): void {
  const name = field(label, 'text', now);
  const error = document.createElement('p');
  error.setAttribute('role', 'alert');
  const el = form(name.label, button(action, 'submit'), error);
  el.onsubmit = (e) => {
    e.preventDefault();
    const text = name.input.value.trim() || now;
    const wrong = problem?.(text);
    if (wrong) {
      error.textContent = wrong;
      return name.input.select();
    }
    close();
    done(text);
  };
  const close = openPopup(el, x, y);
  name.input.select();
}

export function openConfirm(question: string, action: string, x: number, y: number, run: () => void): void {
  openChoice(question, [{ label: action, run }], x, y);
}

/** Pregunta qué hacer. Siempre se puede cancelar. */
export function openChoice(question: string, options: { label: string; run(): void }[], x: number, y: number): void {
  const cancel = button(t('cancel'));
  const el = form(question, ...options.map(({ label, run }) => {
    const b = button(label);
    b.onclick = () => {
      close();
      run();
    };
    return b;
  }), cancel);
  if (options.length > 1) el.classList.add('choice');
  const close = openPopup(el, x, y);
  cancel.onclick = close;
  cancel.focus();
}

/** Si sobre ese color se lee mejor el texto oscuro. */
export function isLight(color: string): boolean {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 140;
}
