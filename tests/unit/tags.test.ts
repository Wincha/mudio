import { expect, test } from 'vitest';
import { flacTags, wavInfo } from '../../src/core/tags.ts';

const ascii = (bytes: Uint8Array, at: number, n = 4) => String.fromCharCode(...bytes.subarray(at, at + n));
const le = (bytes: Uint8Array, at: number) => new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true);
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const INFO = { title: 'Mi tema', author: 'Yo', genre: 'Techno', comments: 'Línea 1\nLínea ñ', url: 'https://ejemplo.org' };

test('el WAV lleva la información en un LIST INFO, con cada texto acabado en cero y par', () => {
  const list = wavInfo(INFO)!;
  expect([ascii(list, 0), le(list, 4), ascii(list, 8)]).toEqual(['LIST', list.length - 8, 'INFO']);
  const tags: Record<string, string> = {};
  for (let at = 12; at < list.length;) {
    const size = le(list, at + 4);
    const value = list.subarray(at + 8, at + 8 + size);
    expect(value.at(-1)).toBe(0);
    tags[ascii(list, at)] = utf8(value).replace(/\0+$/, '');
    at += 8 + size + (size % 2);
  }
  expect(tags).toMatchObject({ INAM: 'Mi tema', IART: 'Yo', IGNR: 'Techno', ICMT: 'Línea 1\nLínea ñ' });
  expect(tags.ISFT).toMatch(/^mudio /);
  expect(list.length % 2).toBe(0);
  // Sin información no hay nada que añadir.
  expect(wavInfo({})).toBeUndefined();
});

test('el FLAC lleva la información en comentarios Vorbis, después de STREAMINFO, que deja de ser el último', () => {
  // La cabecera que da el codificador: la marca y STREAMINFO, marcado como el último bloque.
  const header = new Uint8Array([...'fLaC'].map((c) => c.charCodeAt(0)).concat([0x80, 0, 0, 34], new Array(34).fill(7)));
  const tagged = flacTags(header, INFO);
  expect(ascii(tagged, 0)).toBe('fLaC');
  expect(tagged[4]).toBe(0);
  expect([...tagged.subarray(8, 42)]).toEqual(new Array(34).fill(7));
  expect(tagged[42]).toBe(0x84);
  const size = (tagged[43] << 16) | (tagged[44] << 8) | tagged[45];
  expect(tagged.length).toBe(46 + size);
  let at = 46;
  const read = () => {
    const n = le(tagged, at);
    const text = utf8(tagged.subarray(at + 4, at + 4 + n));
    at += 4 + n;
    return text;
  };
  expect(read()).toMatch(/^mudio /);
  const count = le(tagged, at);
  at += 4;
  expect(Array.from({ length: count }, read)).toEqual(['TITLE=Mi tema', 'ARTIST=Yo', 'GENRE=Techno', 'COMMENT=Línea 1\nLínea ñ', 'CONTACT=https://ejemplo.org']);
  expect(at).toBe(tagged.length);
  // Sin información, la cabecera tal cual.
  expect(flacTags(header, {})).toBe(header);
});
