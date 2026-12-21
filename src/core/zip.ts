import { CODECS, codecOf, type Compression } from './codecs.ts';

export interface ZipFile {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
  /** Si no, la de todo el archivo. */
  compression?: Compression;
}

// Firmas y tamaños de las tres partes de un ZIP: cada archivo, el índice y el final.
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;

/** Una pieza usa una compresión que esta versión no conoce. */
export class CompressionError extends Error {
  readonly method: number;
  constructor(method: number) {
    super(`Compresión desconocida: ${method}`);
    this.method = method;
  }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1;
  return n;
});
function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  return ~crc >>> 0;
}

async function compress(bytes: Uint8Array<ArrayBuffer>, compression: Compression) {
  const { method, pack } = CODECS[compression];
  const data = await pack(bytes);
  // Lo que ya viene comprimido, como un mp3, no encoge más: se deja como está.
  return data.length < bytes.length ? { data, method } : { data: bytes, method: CODECS.store.method };
}

/** Un ZIP normal, que abre cualquier programa. */
export async function zip(files: ZipFile[], compression: Compression = 'deflate', type = 'application/zip'): Promise<Blob> {
  const packed = await Promise.all(files.map((f) => compress(f.bytes, f.compression ?? compression)));
  const now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  let at = 0;
  let indexSize = 0;
  files.forEach(({ name, bytes }, i) => {
    const { data, method } = packed[i];
    const crc = crc32(bytes);
    /** Versión del formato ZIP que hace falta para leerlo. */
    const needs = method === CODECS.zstd.method ? 63 : 20;
    const path = new TextEncoder().encode(name);
    /** Lo que se repite en el archivo y en el índice. */
    const common = (view: DataView, from: number) => {
      view.setUint16(from, needs, true);
      view.setUint16(from + 2, 0x0800, true); // Nombres en UTF-8.
      view.setUint16(from + 4, method, true);
      view.setUint16(from + 6, time, true);
      view.setUint16(from + 8, date, true);
      view.setUint32(from + 10, crc, true);
      view.setUint32(from + 14, data.length, true);
      view.setUint32(from + 18, bytes.length, true);
      view.setUint16(from + 22, path.length, true);
    };
    const local = new DataView(new ArrayBuffer(LOCAL_SIZE));
    local.setUint32(0, LOCAL, true);
    common(local, 4);
    const central = new DataView(new ArrayBuffer(CENTRAL_SIZE));
    central.setUint32(0, CENTRAL, true);
    central.setUint16(4, needs, true);
    common(central, 6);
    central.setUint32(42, at, true);
    parts.push(local, path, data);
    index.push(central, path);
    at += LOCAL_SIZE + path.length + data.length;
    indexSize += CENTRAL_SIZE + path.length;
  });
  // Más grande pediría otra variante del formato, y el navegador tampoco podría con él.
  if (at + indexSize > 0xffffffff || files.length > 0xffff) throw new Error('Demasiado grande para un ZIP');
  const end = new DataView(new ArrayBuffer(END_SIZE));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, indexSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end], { type });
}

/**
 * Lo que hay dentro de un ZIP, por su nombre y en orden. Cada pieza se descomprime al pedirla.
 * Lanza si está cortado o dañado.
 */
export function openZip(file: Uint8Array<ArrayBuffer>): Map<string, () => Promise<ArrayBuffer>> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  // El final puede llevar detrás un comentario de hasta 64 kB.
  let end = file.length - END_SIZE;
  while (end >= 0 && !(view.getUint32(end, true) === END && end + END_SIZE + view.getUint16(end + 20, true) === file.length)) {
    if (--end < file.length - END_SIZE - 0xffff) end = -1;
  }
  if (end < 0) throw new Error('No es un ZIP o está cortado');
  const entries = new Map<string, () => Promise<ArrayBuffer>>();
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('El ZIP está dañado');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameSize = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(file.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameSize));
    at += CENTRAL_SIZE + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    if (view.getUint32(local, true) !== LOCAL) throw new Error('El ZIP está dañado');
    const from = local + LOCAL_SIZE + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (from + packed > file.length) throw new Error('El ZIP está cortado');
    entries.set(name, () => extract(file.slice(from, from + packed), method, crc, size));
  }
  return entries;
}

async function extract(data: Uint8Array<ArrayBuffer>, method: number, crc: number, size: number): Promise<ArrayBuffer> {
  const codec = codecOf(method);
  if (!codec) throw new CompressionError(method);
  const bytes = await codec.unpack(data, size);
  if (bytes.length !== size || crc32(bytes) !== crc) throw new Error('El ZIP está dañado');
  return bytes.buffer;
}

/**
 * La primera pieza, leyendo solo el principio del archivo: sirve si se guardó sin comprimir y cabe en lo leído.
 * Si no, nada.
 */
export function firstEntry(head: Uint8Array<ArrayBuffer>): { name: string; bytes: Uint8Array<ArrayBuffer> } | undefined {
  if (head.length < LOCAL_SIZE) return undefined;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  if (view.getUint32(0, true) !== LOCAL || view.getUint16(8, true) !== 0) return undefined;
  const size = view.getUint32(18, true);
  const nameSize = view.getUint16(26, true);
  const from = LOCAL_SIZE + nameSize + view.getUint16(28, true);
  if (from + size > head.length) return undefined;
  const bytes = head.slice(from, from + size);
  if (crc32(bytes) !== view.getUint32(14, true)) return undefined;
  return { name: new TextDecoder().decode(head.subarray(LOCAL_SIZE, LOCAL_SIZE + nameSize)), bytes };
}
