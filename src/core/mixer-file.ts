import type { Compression } from './codecs.ts';
import { openContainer, pack, readJson, type Format } from './container.ts';
import { readTrack, type TrackState } from './mixer.ts';

export interface MixerFile {
  /** El mezclador entero, con los envíos entre pistas. Si no, una sola. */
  whole: boolean;
  /** Del entero, las que no están de fábrica. */
  tracks: TrackState[];
}

export const MIXER_EXTENSION = '.mdmixer';
export const MIXER_TYPE = 'application/x-mudio-mixer';
const DOCUMENT = 'mixer.json';
/** Con las reglas de `project-state.ts`. Las pistas son las del proyecto: lo que cambie en ellas allí, también aquí. La 2 añade el repetidor; la 3, el compresor; la 4, chorus, flanger, phaser y filtro con LFO; la 5, puerta, de-esser y limitador; la 6, el vocoder; la 7, el corte; la 8, el analizador; la 9, el afinador; la 10, la entrada de audio de cada pista; la 11, el corrector de tono; la 12, la reverb por convolución; la 13, el ecualizador paramétrico, el modelador de golpes, el reductor de bits, la imagen estéreo, y más ajustes en el delay, el compresor, la puerta, el filtro con LFO y el limitador; la 14, el compresor multibanda; la 15, el modulador; la 16, la sonoridad en el analizador; la 17, excitador, recortador, cinta, ecualizador dinámico y el centro y los lados del paramétrico. */
const FORMAT: Format = { name: 'mudio-mixer', version: 19, compatible: 1 };

export const encodeMixer = ({ whole, tracks }: MixerFile, compression: Compression): Promise<Blob> => pack(
  FORMAT, [{ name: DOCUMENT, bytes: new TextEncoder().encode(JSON.stringify({ whole, tracks }, null, 2)) }], { compression }, MIXER_TYPE);

/** Lee un archivo de mezclador o de pista. Lanza si no lo es. */
export async function decodeMixer(file: ArrayBuffer): Promise<MixerFile & { app?: string; newer: boolean }> {
  const { manifest, files, newer } = await openContainer(file, FORMAT);
  const { whole, tracks } = await readJson(files, DOCUMENT);
  const valid = Array.isArray(tracks) && tracks.every((x) => typeof x === 'object' && x !== null) && (whole === true || tracks.length === 1);
  if (!valid) throw new Error('El archivo de mixer está dañado');
  return { whole: whole === true, tracks: tracks.map(readTrack), app: manifest.app, newer };
}
