import '@fontsource-variable/archivo/index.css';
import '@fontsource-variable/outfit/index.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/700.css';
import type { Environment } from '../core/environment.ts';
import { BUILTIN, findTheme, imageType, SLOTS, type Fit, type Font, type Knobs, type Theme } from '../core/theme.ts';

// Van con mudio: no se piden a nadie, y el navegador solo baja la que se usa.
const FONTS: Record<Font, string> = {
  outfit: "'Outfit Variable', ", archivo: "'Archivo Variable', ", barlow: 'Barlow, ', system: '',
};
const FITS: Record<Fit, string> = { cover: 'center / cover no-repeat', tile: '0 0 / auto repeat', stretch: '0 0 / 100% 100% no-repeat' };

let current: Theme = BUILTIN.plum;
let urls: string[] = [];
const listeners = new Set<() => void>();
/** Para lo que no se pinta con estilos y hay que volver a dibujar. */
export const onTheme = (listener: () => void) => void listeners.add(listener);

/** Color de un patrón que no tiene uno propio. */
export const patternTint = (id: number) => current.patterns[(id - 1) % current.patterns.length];

function apply(theme: Theme, knobs: Knobs): void {
  current = theme;
  const { style, dataset } = document.documentElement;
  const set = (name: string, value: string) => style.setProperty(`--${name}`, value);
  for (const [name, color] of Object.entries(theme.colors)) set(name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), color);
  theme.channels.forEach((color, i) => set(`channel-${i + 1}`, color));
  set('radius', `${theme.radius}px`);
  set('control-radius', `${theme.controlRadius}px`);
  set('font', `${FONTS[theme.font]}'Segoe UI', system-ui, sans-serif`);
  style.colorScheme = theme.scheme;
  const old = urls;
  urls = [];
  for (const slot of SLOTS) {
    const image = theme.images[slot];
    const url = image && URL.createObjectURL(new Blob([image.bytes], { type: `image/${imageType(image.bytes)}` }));
    if (url) urls.push(url);
    set(`img-${slot.toLowerCase()}`, url ? `url("${url}") ${FITS[image!.fit]}` : 'none');
  }
  for (const url of old) URL.revokeObjectURL(url);
  Object.assign(dataset, { scheme: theme.scheme, steps: theme.steps, knobs });
  for (const listener of listeners) listener();
}

export const showTheme = (env: Pick<Environment, 'theme' | 'themes' | 'knobs'>) => apply(findTheme(env.theme, env.themes), env.knobs);

// El de fábrica desde el principio, para que la página nunca se vea sin colores.
apply(BUILTIN.plum, 'dial');
