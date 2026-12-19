import { expect, test } from 'vitest';
import { CompressionError, openZip, zip } from '../../src/core/zip.ts';

const unzip = async (file: Uint8Array<ArrayBuffer>) => new Map(await Promise.all(
  [...openZip(file)].map(async ([name, read]) => [name, await read()] as const)));

const bytes = (s: string) => new TextEncoder().encode(s);
const files = [
  { name: 'project.json', bytes: bytes('{"a":1}'.repeat(500)) },
  { name: 'samples/1 caja ñ.wav', bytes: new Uint8Array([1, 2, 3, 250]) },
  { name: 'vacío', bytes: new Uint8Array() },
];
const pack = async () => new Uint8Array(await (await zip(files)).arrayBuffer());

test('un ZIP vuelve igual, y ocupa menos', async () => {
  const packed = await pack();
  expect(packed.length).toBeLessThan(1000);
  const back = await unzip(packed);
  expect([...back.keys()]).toEqual(files.map((f) => f.name));
  for (const f of files) expect(new Uint8Array(back.get(f.name)!)).toEqual(f.bytes);
});

test('lee un ZIP sin comprimir, como los que hacen otros programas', async () => {
  // «hola» en a.txt, con el método 0.
  const name = bytes('a.txt');
  const data = bytes('hola');
  const common = [0, 0, 0, 0, 0, 0, 0, 0, 0x88, 0xf9, 0xa0, 0x6f, 4, 0, 0, 0, 4, 0, 0, 0, 5, 0, 0, 0];
  const local = [0x50, 0x4b, 3, 4, 20, 0, ...common, ...name, ...data];
  const central = [0x50, 0x4b, 1, 2, 20, 0, 20, 0, ...common, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...name];
  const size = central.length;
  const file = new Uint8Array([...local, ...central, 0x50, 0x4b, 5, 6, 0, 0, 0, 0, 1, 0, 1, 0, size, 0, 0, 0, local.length, 0, 0, 0, 0, 0]);
  expect(new TextDecoder().decode((await unzip(file)).get('a.txt'))).toBe('hola');
  file[local.length - 1] ^= 1;
  await expect(unzip(file)).rejects.toThrow();
});

test('un ZIP cortado o con un byte cambiado se rechaza', async () => {
  const good = await pack();
  for (const cut of [0, 10, good.length - 1, good.length - 30]) await expect(unzip(good.slice(0, cut))).rejects.toThrow();
  const bad = good.slice();
  bad[50] ^= 0xff;
  await expect(unzip(bad)).rejects.toThrow();
});

test('se puede guardar sin comprimir, y lo que no encoge se guarda tal cual', async () => {
  const method = async (bytes: Uint8Array<ArrayBuffer>, compression: 'store' | 'deflate') =>
    new DataView(await (await zip([{ name: 'a', bytes }], compression)).arrayBuffer()).getUint16(8, true);
  expect(await method(new Uint8Array(500), 'deflate')).toBe(8);
  expect(await method(new Uint8Array(500), 'store')).toBe(0);
  expect(await method(crypto.getRandomValues(new Uint8Array(500)), 'deflate')).toBe(0);
});

test('si no se conoce una compresión lo dice, y lo demás se puede leer', async () => {
  const packed = await pack();
  const at = packed.findIndex((_, i) => packed[i] === 0x50 && packed[i + 1] === 0x4b && packed[i + 2] === 1);
  packed[at + 10] = 97;
  const inside = openZip(packed);
  await expect(inside.get('project.json')!()).rejects.toThrow(CompressionError);
  expect(new Uint8Array(await inside.get('samples/1 caja ñ.wav')!())).toEqual(files[1].bytes);
});
