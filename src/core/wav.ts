import type { ProjectInfo } from './project-state.ts';
import { wavInfo } from './tags.ts';
import type { SampleData } from './types.ts';

/** Lo que se repite de un archivo, en frames: desde `start` hasta justo antes de `end`. */
export interface LoopPoints { start: number; end: number }

/** Bloque `smpl`: la nota a la que suena y el bucle, hacia delante y sin fin, como los leen los samplers y los motores de juegos. */
function samplerChunk(sampleRate: number, root = 60, loop?: LoopPoints): Uint8Array<ArrayBuffer> {
  const v = new DataView(new ArrayBuffer(loop ? 68 : 44));
  [...'smpl'].forEach((c, i) => v.setUint8(i, c.charCodeAt(0)));
  // El tamaño, el fabricante, el producto, los nanosegundos de cada frame, la nota y, tras cuatro ceros, cuántos bucles.
  [loop ? 60 : 36, 0, 0, Math.round(1e9 / sampleRate), root, 0, 0, 0, loop ? 1 : 0, 0, ...(loop ? [0, 0, loop.start, loop.end - 1, 0, 0] : [])].forEach((n, i) => v.setUint32(4 + i * 4, n, true));
  return new Uint8Array(v.buffer);
}

/** Enteros de 16 o 24 bits, o coma flotante de 32. */
export const WAV_FORMATS = ['16', '24', 'float'] as const;
export type WavFormat = (typeof WAV_FORMATS)[number];

const BYTES: Record<WavFormat, number> = { 16: 2, 24: 3, float: 4 };
/** Frames que se convierten de una vez. Entre trozo y trozo, la página sigue respondiendo. */
const CHUNK = 1 << 18;

const headerSize = (format: WavFormat) => (format === 'float' ? 56 : 44);
export const wavSize = (frames: number, channels: number, format: WavFormat) => {
  const data = frames * channels * BYTES[format];
  return headerSize(format) + data + (data % 2);
};

function header(frames: number, channels: number, sampleRate: number, format: WavFormat, extra = 0): DataView<ArrayBuffer> {
  const v = new DataView(new ArrayBuffer(headerSize(format)));
  const bytes = BYTES[format];
  let at = 0;
  const text = (s: string) => { for (const c of s) v.setUint8(at++, c.charCodeAt(0)); };
  const u32 = (x: number) => { v.setUint32(at, x, true); at += 4; };
  const u16 = (x: number) => { v.setUint16(at, x, true); at += 2; };
  text('RIFF');
  u32(wavSize(frames, channels, format) + extra - 8);
  text('WAVEfmt ');
  u32(16);
  u16(format === 'float' ? 3 : 1);
  u16(channels);
  u32(sampleRate);
  u32(sampleRate * channels * bytes);
  u16(channels * bytes);
  u16(bytes * 8);
  if (format === 'float') {
    // Obligatorio cuando no son enteros.
    text('fact');
    u32(4);
    u32(frames);
  }
  text('data');
  u32(frames * channels * bytes);
  return v;
}

const clamp = (x: number) => Math.max(-1, Math.min(1, x));
const WRITE: Record<WavFormat, (v: DataView, at: number, x: number) => void> = {
  // El ruido, de menos de una unidad a cada lado, cambia la distorsión de lo muy flojo por un soplo inaudible.
  16: (v, at, x) => v.setInt16(at, Math.max(-32767, Math.min(32767, Math.round(clamp(x) * 32767 + Math.random() - Math.random()))), true),
  24: (v, at, x) => {
    const n = Math.round(clamp(x) * 8388607);
    v.setInt16(at, n & 0xffff, true);
    v.setInt8(at + 2, n >> 16);
  },
  float: (v, at, x) => v.setFloat32(at, x, true),
};

/** Un wav de 24 bits que se va llenando mientras suena. Lo ya escrito va en trozos que el navegador puede sacar de la memoria. */
export class WavTape {
  private parts: Blob[] = [];
  private pending: ArrayBuffer[] = [];
  frames = 0;

  push(sides: readonly Float32Array[]): void {
    const count = sides[0].length;
    const v = new DataView(new ArrayBuffer(count * sides.length * 3));
    sides.forEach((pcm, c) => { for (let i = 0; i < count; i++) WRITE['24'](v, (i * sides.length + c) * 3, pcm[i]); });
    this.pending.push(v.buffer);
    this.frames += count;
    if (this.pending.length < 64) return;
    this.parts.push(new Blob(this.pending));
    this.pending = [];
  }

  /** Siempre en estéreo. */
  finish(sampleRate: number, info?: ProjectInfo): Blob {
    const tags = wavInfo(info);
    return new Blob([header(this.frames, 2, sampleRate, '24', tags?.length ?? 0), ...this.parts, ...this.pending, ...(tags ? [tags] : [])], { type: 'audio/wav' });
  }
}

/** Con `info`, la información del proyecto va al final, donde la leen los reproductores. */
export async function encodeWav({ channels, sampleRate }: SampleData, format: WavFormat, info?: ProjectInfo, loop?: LoopPoints, root?: number): Promise<Blob> {
  const frames = channels[0].length;
  const bytes = BYTES[format];
  const write = WRITE[format];
  const extra = [...(loop || root !== undefined ? [samplerChunk(sampleRate, root, loop)] : []), wavInfo(info) ?? []].flatMap((x) => (x.length > 0 ? [x as Uint8Array<ArrayBuffer>] : []));
  const parts: BlobPart[] = [header(frames, channels.length, sampleRate, format, extra.reduce((sum, x) => sum + x.length, 0))];
  for (let from = 0; from < frames; from += CHUNK) {
    const count = Math.min(CHUNK, frames - from);
    const v = new DataView(new ArrayBuffer(count * channels.length * bytes));
    channels.forEach((pcm, c) => {
      for (let i = 0; i < count; i++) write(v, (i * channels.length + c) * bytes, pcm[from + i]);
    });
    parts.push(v);
    await new Promise((done) => setTimeout(done));
  }
  if ((frames * channels.length * bytes) % 2) parts.push(new Uint8Array(1));
  parts.push(...extra);
  return new Blob(parts, { type: 'audio/wav' });
}
