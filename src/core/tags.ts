import type { ProjectInfo } from './project-state.ts';
import { VERSION } from './version.ts';

// La información del proyecto dentro de lo exportado, donde la buscan los reproductores y las bibliotecas de música.

const SOFTWARE = `mudio ${VERSION}`;
const utf8 = (text: string) => new TextEncoder().encode(text);
const ascii = (out: Uint8Array, at: number, text: string) => { for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i); };
const le32 = (out: Uint8Array, at: number, value: number) => new DataView(out.buffer, out.byteOffset).setUint32(at, value, true);

/** Bloque `LIST` de tipo `INFO` para el final de un WAV. Nada si no hay información. */
export function wavInfo(info: ProjectInfo = {}): Uint8Array<ArrayBuffer> | undefined {
  const tags = ([['INAM', info.title], ['IART', info.author], ['IGNR', info.genre], ['ICMT', info.comments]] as [string, string | undefined][])
    .filter((tag): tag is [string, string] => Boolean(tag[1]));
  if (tags.length === 0) return undefined;
  // Cada texto acaba en cero y, si queda impar, lleva un byte más que no cuenta en su tamaño.
  const pieces = [...tags, ['ISFT', SOFTWARE]].map(([id, value]) => {
    const text = utf8(`${value}\0`);
    const piece = new Uint8Array(8 + text.length + (text.length % 2));
    ascii(piece, 0, id);
    le32(piece, 4, text.length);
    piece.set(text, 8);
    return piece;
  });
  const size = 4 + pieces.reduce((sum, p) => sum + p.length, 0);
  const list = new Uint8Array(8 + size);
  ascii(list, 0, 'LIST');
  le32(list, 4, size);
  ascii(list, 8, 'INFO');
  let at = 12;
  for (const piece of pieces) {
    list.set(piece, at);
    at += piece.length;
  }
  return list;
}

/**
 * Añade a la cabecera de un FLAC (la marca y STREAMINFO, que viene marcado como el último bloque) un bloque de
 * comentarios Vorbis con la información. Sin información, la devuelve tal cual.
 */
export function flacTags(header: Uint8Array<ArrayBuffer>, info: ProjectInfo = {}): Uint8Array<ArrayBuffer> {
  const fields = ([['TITLE', info.title], ['ARTIST', info.author], ['GENRE', info.genre], ['COMMENT', info.comments], ['CONTACT', info.url]] as const)
    .filter(([, value]) => value).map(([name, value]) => utf8(`${name}=${value}`));
  if (fields.length === 0) return header;
  const vendor = utf8(SOFTWARE);
  const size = 4 + vendor.length + 4 + fields.reduce((sum, f) => sum + 4 + f.length, 0);
  const out = new Uint8Array(header.length + 4 + size);
  out.set(header);
  // STREAMINFO deja de ser el último: lo es el nuevo, de tipo 4. Su tamaño, en 24 bits y al revés que lo de dentro.
  out[4] &= 0x7f;
  let at = header.length;
  out.set([0x80 | 4, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff], at);
  at += 4;
  const put = (bytes: Uint8Array) => {
    le32(out, at, bytes.length);
    out.set(bytes, at + 4);
    at += 4 + bytes.length;
  };
  put(vendor);
  le32(out, at, fields.length);
  at += 4;
  fields.forEach(put);
  return out;
}
