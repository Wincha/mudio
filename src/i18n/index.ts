import { es, type Key, type Messages } from './es.ts';

export type { Key };
export type Args = Record<string, string | number>;

/** Cada idioma se descarga solo si se usa. */
const LOADERS = {
  es: async () => es,
  en: async () => (await import('./en.ts')).messages,
  ca: async () => (await import('./ca.ts')).messages,
  gl: async () => (await import('./gl.ts')).messages,
  eu: async () => (await import('./eu.ts')).messages,
  fr: async () => (await import('./fr.ts')).messages,
  it: async () => (await import('./it.ts')).messages,
  pt: async () => (await import('./pt.ts')).messages,
  zh: async () => (await import('./zh.ts')).messages,
  ja: async () => (await import('./ja.ts')).messages,
  ko: async () => (await import('./ko.ts')).messages,
} satisfies Record<string, () => Promise<Messages>>;

export type Language = keyof typeof LOADERS;
/** Cada uno con su propio nombre, en el orden en que se ofrecen. */
export const LANGUAGES: Record<Language, string> = {
  es: 'Español', en: 'English', ca: 'Català', gl: 'Galego', eu: 'Euskara', fr: 'Français',
  it: 'Italiano', pt: 'Português', zh: '中文', ja: '日本語', ko: '한국어',
};

let current: Language = 'es';
let messages: Messages = es;
const listeners = new Set<() => void>();

export const language = () => current;
/** Para lo que no está etiquetado en la página y hay que volver a escribir. */
export const onLanguage = (listener: () => void) => void listeners.add(listener);

export const isLanguage = (x: string): x is Language => Object.hasOwn(LOADERS, x);
/** El primer idioma del usuario que tengamos; si ninguno, inglés. */
export const pickLanguage = (wanted: readonly string[]): Language =>
  wanted.map((x) => x.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en';

export const loadMessages = (code: Language): Promise<Messages> => LOADERS[code]();

/** En un Mac, los atajos van con Cmd. El del espacio no: con Cmd es del sistema. */
const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');
const forKeys = (text: string) => (MAC ? text.replace(/Ctrl(?!\+Space)/g, '⌘') : text);

export function t(key: Key, args: Args = {}): string {
  return forKeys(messages[key]).replace(/\{(\w+)\}/g, (hole, name: string) => String(args[name] ?? hole));
}

// Los textos fijos se etiquetan en la propia página. Así, al cambiar de idioma basta con recorrerla,
// sin rehacer nada ni guardar referencias a lo que ya no está.
const PARTS = {
  text: { attribute: 'data-t', write: (el: Element, s: string) => { el.textContent = s; } },
  label: { attribute: 'data-t-label', write: (el: Element, s: string) => el.setAttribute('aria-label', s) },
  title: { attribute: 'data-t-title', write: (el: Element, s: string) => el.setAttribute('title', s) },
};
type Part = keyof typeof PARTS;

/** Nombre de un atajo, como `Ctrl+Shift+S` o `Space`. */
export const shortcut = (keys: string) =>
  forKeys(keys).replace('Shift', t('key.shift')).replace('Space', t('key.space'));

function write(el: Element, part: Part): void {
  const { attribute, write: put } = PARTS[part];
  const tag = el.getAttribute(attribute);
  if (!tag) return;
  const at = tag.indexOf('|');
  const text = at < 0 ? t(tag as Key) : t(tag.slice(0, at) as Key, JSON.parse(tag.slice(at + 1)) as Args);
  const keys = part === 'title' ? el.getAttribute('data-keys') : null;
  put(el, keys ? `${text} (${shortcut(keys)})` : text);
}

/** Pone un texto, una etiqueta o un título que cambiará solo con el idioma. */
export function tag<E extends Element>(el: E, part: Part, key: Key, args?: Args): E {
  el.setAttribute(PARTS[part].attribute, args ? `${key}|${JSON.stringify(args)}` : key);
  write(el, part);
  return el;
}

/** Vuelve a escribir todo lo etiquetado. */
function translatePage(): void {
  document.documentElement.lang = current;
  for (const part of Object.keys(PARTS) as Part[]) {
    for (const el of document.querySelectorAll(`[${PARTS[part].attribute}]`)) write(el, part);
  }
}

/** Cambia de idioma. Sin valor, el del navegador. */
export async function setLanguage(code: Language = pickLanguage(navigator.languages)): Promise<void> {
  try {
    messages = await loadMessages(code);
    current = code;
  } catch (e) {
    // Sin ese idioma se puede trabajar: se queda el que hubiera.
    console.error(e);
  }
  translatePage();
  for (const listener of listeners) listener();
}
