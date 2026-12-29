import type { ProjectInfo } from './project-state.ts';
import { VERSION } from './version.ts';
import type { LoopPoints } from './wav.ts';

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
export function flacTags(header: Uint8Array<ArrayBuffer>, info: ProjectInfo = {}, loop?: LoopPoints): Uint8Array<ArrayBuffer> {
  // El bucle, con los nombres que buscan los motores de juegos.
  const points = loop && [`LOOPSTART=${loop.start}`, `LOOPLENGTH=${loop.end - loop.start}`].map(utf8);
  const fields = ([['TITLE', info.title], ['ARTIST', info.author], ['GENRE', info.genre], ['COMMENT', info.comments], ['CONTACT', info.url]] as const)
    .filter(([, value]) => value).map(([name, value]) => utf8(`${name}=${value}`)).concat(points ?? []);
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

/** Etiqueta ID3 (versión 2.3, la que lee todo) para el principio de un MP3. Nada si no hay información. */
export function id3(info: ProjectInfo = {}): Uint8Array<ArrayBuffer> | undefined {
  // Los textos, en UTF-16 con su marca.
  const wide = (text: string) => [0xff, 0xfe, ...text.split('').flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])];
  const plain = (text: string) => [1, ...wide(text)];
  const frames = ([
    ['TIT2', info.title && plain(info.title)],
    ['TPE1', info.author && plain(info.author)],
    ['TCON', info.genre && plain(info.genre)],
    // Sin idioma y sin nombre: es el comentario.
    ['COMM', info.comments && [1, 0x58, 0x58, 0x58, ...wide(''), 0, 0, ...wide(info.comments)]],
    ['WOAR', info.url && [...utf8(encodeURI(info.url))]],
  ] as const).filter((frame): frame is [typeof frame[0], number[]] => Boolean(frame[1]));
  if (frames.length === 0) return undefined;
  const all = [...frames, ['TSSE', plain(SOFTWARE)] as const];
  const size = all.reduce((sum, [, bytes]) => sum + 10 + bytes.length, 0);
  const out = new Uint8Array(10 + size);
  ascii(out, 0, 'ID3');
  // El tamaño de todo va de siete en siete bits, para que no se confunda con el audio; el de cada texto, no.
  out.set([3, 0, 0, (size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f], 3);
  let at = 10;
  for (const [id, bytes] of all) {
    ascii(out, at, id);
    new DataView(out.buffer).setUint32(at + 4, bytes.length);
    out.set(bytes, at + 10);
    at += 10 + bytes.length;
  }
  return out;
}
