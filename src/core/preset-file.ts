import type { Compression } from './codecs.ts';
import { openContainer, pack, readJson, type Format } from './container.ts';
import { EFFECT_IDS, number, type EffectId } from './effects.ts';
import { DEFAULTS } from './instrument.ts';
import { idsIn, keepTables, packTables } from './own-tables.ts';
import { readPresets, type UserPreset } from './presets.ts';
import { infoOf, type StoredSample } from './project-file.ts';
import { packCut, readCut, type PackedCut } from './sample-loop.ts';
import { SAMPLER } from './sampler-preset.ts';
import { SYNTHS, type SynthId } from './synth.ts';

/** El sonido de un preset de sample, y lo que depende de cuál sea. */
export interface PresetSample extends PackedCut {
  /** Su clave en la biblioteca. */
  id: string;
  name: string;
  size: number;
  /** Faltan en los de fábrica y en los que no se han encontrado. */
  bytes?: ArrayBuffer;
  root: number;
  fineTune: number;
}

/** Un preset de cualquier cosa. Dice de qué es, para poder abrirlo desde cualquier sitio. */
export interface PresetFile extends UserPreset {
  kind: string;
  sample?: PresetSample;
}

export const PRESET_EXTENSION = '.mdpreset';
export const PRESET_TYPE = 'application/x-mudio-preset';
export const isPreset = (name: string) => name.toLowerCase().endsWith(PRESET_EXTENSION);
const DOCUMENT = 'preset.json';
/** Con las mismas reglas que las versiones del proyecto: ver `project-state.ts`. La 2 añade las tablas de ondas propias; la 3, el filtro y los LFO del sampler; la 4, su bucle; la 5, la tensión de sus envolventes y los tiempos al compás; la 6, el repetidor; la 7, el compresor; la 8, chorus, flanger, phaser y filtro con LFO; la 9, puerta, de-esser y limitador; la 10, el vocoder; la 11, el corte; la 12, el analizador; la 13, el afinador; la 14, los trozos del sample; la 15, el corrector de tono; la 16, la reverb por convolución; la 17, lo mismo que la 13 del mixer y el idioma de la Voz; la 18, el instrumento de muchos samples; la 19, el sintetizador FM; la 20, el de percusión; la 21, el compresor multibanda; la 22, el granular; la 23, el modulador; la 24, la sonoridad en el analizador; la 25, los efectos de masterizar; la 26, tensión, brillo y nariz de la Voz; la 27, caída de tono y salida del de tres osciladores; la 28, el amplificador. */
const FORMAT: Format = { name: 'mudio-preset', version: 28, compatible: 1 };

export type PresetTarget = { type: 'sampler' } | { type: 'synth'; id: SynthId } | { type: 'effect'; id: EffectId };

/** Qué es lo que toca ese preset. Nada si aquí no se conoce. */
export function presetTarget(kind: string): PresetTarget | undefined {
  if (kind === SAMPLER) return { type: 'sampler' };
  const [type, id, ...rest] = kind.split('.');
  // De un plugin no hay presets: el suyo es el estado que guarda la canción.
  if (rest.length > 0 || id === 'plugin') return undefined;
  if (type === 'synth' && Object.hasOwn(SYNTHS, id)) return { type, id: id as SynthId };
  const effect = EFFECT_IDS.find((e) => e === id);
  return type === 'effect' && effect ? { type, id: effect } : undefined;
}

export function encodePreset({ sample, ...preset }: PresetFile, compression: Compression): Promise<Blob> {
  const { bytes, ...ref } = sample ?? {};
  // Hay caracteres que Windows no admite en un nombre.
  const path = bytes && `samples/${sample!.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}`;
  const tables = packTables(idsIn([preset.values]));
  const document = { ...preset, ...(Object.keys(tables).length > 0 && { tables }), ...(sample && { sample: { ...ref, path } }) };
  return pack(FORMAT, [
    { name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify(document, null, 2)) },
    ...(path ? [{ name: path, bytes: new Uint8Array(bytes!) }] : []),
  ], { compression, info: { kind: preset.kind } }, PRESET_TYPE);
}

/** Hasta cuánto se abre uno de antes, que no lo dice delante, solo para saber de qué es. */
const SMALL = 1 << 20;
/** De qué es un archivo de preset, para enseñarlo sin ponerlo. */
export async function presetKind(file: Blob): Promise<string | undefined> {
  const { kind } = await infoOf(FORMAT, file);
  if (typeof kind === 'string') return kind;
  if (file.size > SMALL) return undefined;
  const { files } = await openContainer(await file.arrayBuffer(), FORMAT);
  const document = await readJson(files, DOCUMENT);
  return typeof document.kind === 'string' ? document.kind : undefined;
}

/** Lee un archivo de preset. Lanza si no lo es. Que los valores quepan es cosa de quien los use. */
export async function decodePreset(file: ArrayBuffer): Promise<{ preset: PresetFile; app?: string; newer: boolean }> {
  const { manifest, files, newer } = await openContainer(file, FORMAT);
  const { kind, name, values, tables, sample: raw } = await readJson(files, DOCUMENT);
  const read = typeof kind === 'string' ? readPresets({ [kind]: [{ name, values }] })[kind]?.[0] : undefined;
  if (typeof kind !== 'string' || !read) throw new Error('El preset está dañado');
  keepTables(tables);
  const preset: PresetFile = { kind, ...read };
  if (typeof raw === 'object' && raw !== null) {
    const s = raw as Record<string, unknown>;
    const data = typeof s.path === 'string' ? await files.get(s.path)?.() : undefined;
    preset.sample = {
      id: String(s.id).slice(0, 200), name: String(s.name).slice(0, 500), size: number(s.size, 0, 1e12, 0), bytes: data,
      root: Math.round(number(s.root, 0, 127, DEFAULTS.root)), fineTune: number(s.fineTune, -100, 100, 0),
      ...packCut(readCut(s)),
    };
  }
  return { preset, app: manifest.app, newer };
}

/** Lo que se guarda en la biblioteca, si trae el audio. */
export const storedOf = ({ id, name, bytes }: PresetSample): StoredSample | undefined => bytes && { id, name, bytes };
