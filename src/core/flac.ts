import type { ProjectInfo } from './project-state.ts';
import { flacTags } from './tags.ts';
import type { SampleData } from './types.ts';
import type { LoopPoints } from './wav.ts';
import { encodeWith, type EncodeOptions } from './wasm-encoder.ts';

/**
 * FLAC: sin pérdida, y bastante más pequeño que un WAV. El codificador está en `crates/flac` y se descarga al usarlo. Con
 * `info`, la información del proyecto va en comentarios Vorbis.
 */
export async function encodeFlac(sample: SampleData, bits: 16 | 24, info?: ProjectInfo, options?: EncodeOptions, loop?: LoopPoints): Promise<Blob> {
  const { default: url } = await import('../wasm/flac.wasm?url');
  const { header, parts } = await encodeWith(url, sample, bits, options);
  return new Blob([flacTags(header, info, loop), ...parts], { type: 'audio/flac' });
}
