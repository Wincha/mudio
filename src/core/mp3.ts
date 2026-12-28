import type { ProjectInfo } from './project-state.ts';
import { id3 } from './tags.ts';
import type { SampleData } from './types.ts';
import { encodeWith, type EncodeOptions } from './wasm-encoder.ts';

const RATES = [44100, 48000, 32000];

/** Un MP3 no pasa de 48 kHz: la frecuencia a la que hay que calcular lo que se va a guardar en uno. */
export const mp3Rate = (rate: number) => (RATES.includes(rate) ? rate : rate % 44100 === 0 ? 44100 : 48000);

/**
 * MP3 de caudal fijo, a `kbps` (64 o más). El codificador está en `crates/mp3` y se descarga al usarlo. El sample tiene que
 * venir a `mp3Rate`. Con `info`, la información del proyecto va delante, en una etiqueta ID3.
 */
export async function encodeMp3(sample: SampleData, kbps: number, info?: ProjectInfo, options?: EncodeOptions): Promise<Blob> {
  const { default: url } = await import('../wasm/mp3.wasm?url');
  const { header, parts } = await encodeWith(url, sample, kbps, options);
  return new Blob([id3(info) ?? '', header, ...parts], { type: 'audio/mpeg' });
}
