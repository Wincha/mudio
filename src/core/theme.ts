import type { Compression } from './codecs.ts';
import { migrate, openContainer, pack, readJson, type Format, type Step } from './container.ts';
import type { openZip, ZipFile } from './zip.ts';

type Bytes = Uint8Array<ArrayBuffer>;

/**
 * Un tema son datos, nunca estilos: así uno ajeno no puede esconder controles ni pedir nada a internet.
 * Los colores, siempre `#rrggbb`.
 */
export interface Theme {
  name: string;
  scheme: 'dark' | 'light';
  colors: Record<ColorName, string>;
  /** De los canales y patrones sin color propio, por orden. Siempre cinco. */
  channels: string[];
  patterns: string[];
  steps: StepShape;
  /** Esquinas de las ventanas y de los controles, en píxeles. */
  radius: number;
  controlRadius: number;
  font: Font;
  images: Partial<Record<Slot, ThemeImage>>;
}

export interface ThemeImage {
  bytes: Bytes;
  fit: Fit;
}

const COLORS = ['background', 'bar', 'panel', 'title', 'sunk', 'line', 'edge', 'ink', 'dim', 'accent', 'onAccent', 'hot',
  'warning', 'record', 'lane', 'laneAlt', 'knob', 'knobInk', 'good'] as const;
export type ColorName = typeof COLORS[number];
const STEP_SHAPES = ['pills', 'dots', 'bars'] as const;
export type StepShape = typeof STEP_SHAPES[number];
const FONTS = ['outfit', 'archivo', 'barlow', 'system'] as const;
export type Font = typeof FONTS[number];
/** Dónde puede ir una imagen. */
export const SLOTS = ['background', 'bar', 'panel', 'step', 'stepOn', 'knob'] as const;
export type Slot = typeof SLOTS[number];
const FITS = ['cover', 'tile', 'stretch'] as const;
export type Fit = typeof FITS[number];

/** Aspecto de los mandos: lo elige cada uno, con cualquier tema. */
export const KNOBS = ['dial', 'arc', 'bar'] as const;
export type Knobs = typeof KNOBS[number];
export const isKnobs = (x: unknown): x is Knobs => KNOBS.includes(x as Knobs);

const TINTS = 5;
export const MAX_IMAGE = 10 * 2 ** 20;

export const BUILTIN = {
  plum: {
    name: 'Ciruela', scheme: 'dark', steps: 'pills', radius: 14, controlRadius: 14, font: 'outfit', images: {},
    colors: {
      background: '#251a30', bar: '#35263f', panel: '#3b2b47', title: '#3b2b47', sunk: '#2a1d35', line: '#4f3c5d', edge: '#1c1225',
      ink: '#f8eef6', dim: '#c9b4cf', accent: '#ff8f70', onAccent: '#2a1424', hot: '#ffd166', warning: '#ffb4a3', record: '#ff4d63',
      lane: '#33243e', laneAlt: '#2d1f38', knob: '#fbf3f9', knobInk: '#2a1d35', good: '#7fdcb5',
    },
    channels: ['#ff8f70', '#ffc857', '#7fdcb5', '#8fbcff', '#e79bf0'],
    patterns: ['#ff8f70', '#e79bf0', '#7fdcb5', '#ffc857', '#8fbcff'],
  },
  print: {
    name: 'Imprenta', scheme: 'light', steps: 'dots', radius: 4, controlRadius: 4, font: 'archivo', images: {},
    colors: {
      background: '#d9dee6', bar: '#ffffff', panel: '#ffffff', title: '#ffffff', sunk: '#eef1f5', line: '#c3cad5', edge: '#141a26',
      ink: '#141a26', dim: '#566074', accent: '#1f46d8', onAccent: '#ffffff', hot: '#e8432a', warning: '#b3261e', record: '#d3172b',
      lane: '#f6f8fa', laneAlt: '#e9edf2', knob: '#ffffff', knobInk: '#141a26', good: '#1e8a4c',
    },
    channels: Array<string>(TINTS).fill('#1f46d8'),
    patterns: ['#1f46d8', '#c93117', '#141a26', '#6a3fb5', '#0f6e78'],
  },
  petrol: {
    name: 'Petróleo', scheme: 'dark', steps: 'bars', radius: 3, controlRadius: 2, font: 'barlow', images: {},
    colors: {
      background: '#082a2e', bar: '#0d383d', panel: '#114349', title: '#0d383d', sunk: '#082a2e', line: '#23616a', edge: '#041a1d',
      ink: '#eef7f4', dim: '#a3c6c5', accent: '#ff9db0', onAccent: '#33101a', hot: '#f4e285', warning: '#ffc2a8', record: '#ff5548',
      lane: '#0f3d43', laneAlt: '#0b343a', knob: '#eef7f4', knobInk: '#082a2e', good: '#8fe3a3',
    },
    channels: Array<string>(TINTS).fill('#ff9db0'),
    patterns: ['#ff9db0', '#f4e285', '#9fe0d6', '#d5e6e3', '#b9a4ff'],
  },
} satisfies Record<string, Theme>;
export type BuiltinId = keyof typeof BUILTIN;

/** Los importados se nombran aparte, para que no choquen con los de fábrica. */
export const idOf = (theme: Theme) => `my:${theme.name}`;
export const isBuiltin = (id: string): id is BuiltinId => Object.hasOwn(BUILTIN, id);
export const findTheme = (id: string, themes: Theme[]): Theme =>
  (isBuiltin(id) ? BUILTIN[id] : themes.find((x) => idOf(x) === id) ?? BUILTIN.plum);

export const THEME_EXTENSION = '.mdtheme';
/** La de los temas de antes, que se siguen abriendo. */
export const OLD_THEME_EXTENSION = '.wstheme';
export const THEME_TYPE = 'application/x-mudio-theme';
const DOCUMENT = 'theme.json';

/** Versiones del tema, con las mismas reglas que las del proyecto: ver `project-state.ts`. */
const STEPS: Step[] = [
  // 2: el color de grabar. Los temas que no lo traen usan el de fábrica.
  (p) => p,
  // 3: el de lo afinado. Igual.
  (p) => p,
];
const FORMAT: Format = { name: 'mudio-theme', version: STEPS.length + 1, compatible: 1 };

/** La imagen que pide un tema falta, es demasiado grande o no es de las que enseña un navegador. */
export class ImageError extends Error {
  readonly image: string;
  constructor(image: string) {
    super(`Imagen no válida: ${image}`);
    this.image = image;
  }
}

/** Por cómo empieza, no por su nombre. SVG no: puede llevar dentro otras cosas. */
export function imageType(bytes: Uint8Array): 'png' | 'jpeg' | 'gif' | 'webp' | undefined {
  const at = (from: number, mark: string) => [...mark].every((c, i) => bytes[from + i] === c.charCodeAt(0));
  if (at(1, 'PNG')) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (at(0, 'GIF8')) return 'gif';
  return at(0, 'RIFF') && at(8, 'WEBP') ? 'webp' : undefined;
}
const isImage = (x: unknown): x is Bytes => x instanceof Uint8Array && x.length <= MAX_IMAGE && imageType(x) !== undefined;

/** Lo que va en un archivo: el documento, y aparte sus imágenes dentro de `folder`. */
export function themeFiles(theme: Theme, folder = ''): { document: object; files: ZipFile[] } {
  const files: ZipFile[] = [];
  const images = Object.fromEntries(Object.entries(theme.images).map(([slot, { bytes, fit }]) => {
    const name = `${folder}images/${slot}.${imageType(bytes)}`;
    files.push({ name, bytes });
    return [slot, { file: name, fit }];
  }));
  return { document: { ...theme, images }, files };
}

/** Trae las imágenes de las que el documento solo dice el nombre. Lanza si alguna no sirve. */
export async function withImages(raw: object, files: ReturnType<typeof openZip>): Promise<object> {
  const { images } = raw as { images?: unknown };
  if (typeof images !== 'object' || images === null) return raw;
  const loaded: Record<string, object> = {};
  for (const slot of SLOTS) {
    const image = (images as Record<string, { file?: unknown } | null>)[slot];
    if (!image) continue;
    const data = await files.get(String(image.file))?.();
    const bytes = data && new Uint8Array(data);
    if (!isImage(bytes)) throw new ImageError(String(image.file).slice(0, 100));
    loaded[slot] = { ...image, bytes };
  }
  return { ...raw, images: loaded };
}

/** Corrige lo que no se entienda, venga de un archivo o de este navegador. */
export function readTheme(from: unknown): Theme {
  const raw = (typeof from === 'object' && from !== null ? from : {}) as Record<string, unknown>;
  const base: Theme = BUILTIN.plum;
  const inside = (x: unknown) => (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
  const hex = (x: unknown) => (typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x) ? x.toLowerCase() : undefined);
  const one = <T>(of: readonly T[], x: unknown, otherwise: T) => (of.includes(x as T) ? x as T : otherwise);
  const size = (x: unknown, otherwise: number) => (typeof x === 'number' && x >= 0 ? Math.min(32, x) : otherwise);
  const tints = (x: unknown, otherwise: string[]) => {
    const good = Array.isArray(x) ? x.flatMap((c) => hex(c) ?? []) : [];
    return good.length > 0 ? Array.from({ length: TINTS }, (_, i) => good[i % good.length]) : otherwise;
  };
  const colors = inside(raw.colors);
  const images = inside(raw.images);
  return {
    name: (typeof raw.name === 'string' && raw.name.trim().slice(0, 60)) || 'Tema',
    scheme: one(['dark', 'light'] as const, raw.scheme, base.scheme),
    colors: Object.fromEntries(COLORS.map((c) => [c, hex(colors[c]) ?? base.colors[c]])) as Theme['colors'],
    channels: tints(raw.channels, base.channels),
    patterns: tints(raw.patterns, base.patterns),
    steps: one(STEP_SHAPES, raw.steps, base.steps),
    radius: size(raw.radius, base.radius),
    controlRadius: size(raw.controlRadius, base.controlRadius),
    font: one(FONTS, raw.font, 'system'),
    images: Object.fromEntries(SLOTS.flatMap((slot) => {
      const { bytes, fit } = inside(images[slot]);
      return isImage(bytes) ? [[slot, { bytes, fit: one(FITS, fit, 'cover') }]] : [];
    })),
  };
}

export function encodeTheme(theme: Theme, compression: Compression): Promise<Blob> {
  const { document, files } = themeFiles(theme);
  return pack(FORMAT, [{ name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify(document, null, 2)) }, ...files],
    { compression }, THEME_TYPE);
}

/** Lee un archivo de tema. Lanza si no lo es o si le falta una imagen. */
export async function decodeTheme(file: ArrayBuffer): Promise<{ theme: Theme; app?: string; newer: boolean }> {
  const { manifest, files, newer } = await openContainer(file, FORMAT);
  const raw = migrate(await readJson(files, DOCUMENT), Math.min(manifest.version, FORMAT.version), STEPS);
  return { theme: readTheme(await withImages(raw, files)), app: manifest.app, newer };
}
