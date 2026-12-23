import { expect, test } from 'vitest';
import { browse, matcher, walk, type FolderNode } from '../../src/core/folders.ts';

/** Un archivo como los da el selector de carpetas, con su ruta desde la elegida. */
const file = (path: string) =>
  Object.defineProperty(new File(['x'], path.split('/').at(-1)!), 'webkitRelativePath', { value: path });
const names = async (folder: FolderNode) => {
  const { folders, files } = await folder.list();
  return [folders.map((f) => f.name), files.map((f) => f.name)];
};

test('una carpeta se recorre por niveles, en orden, y solo enseña sonidos y canciones', async () => {
  const root = browse({
    name: 'Sonidos',
    files: ['Sonidos/Loop 10.wav', 'Sonidos/Loop 2.WAV', 'Sonidos/leeme.txt', 'Sonidos/tema.wstudio', 'Sonidos/Voces/a/b.mp3', 'Sonidos/Bajos/x.flac', 'Sonidos/.oculta/y.wav'].map(file),
  });
  expect(root.name).toBe('Sonidos');
  expect(await names(root)).toEqual([['Bajos', 'Voces'], ['Loop 2.WAV', 'Loop 10.wav', 'tema.wstudio']]);
  const voices = (await root.list()).folders[1];
  expect(await names(voices)).toEqual([['a'], []]);
  const [b] = (await (await voices.list()).folders[0].list()).files;
  expect((await b.open()).name).toBe('b.mp3');
});

test('los archivos sueltos, sin ruta, salen en la propia carpeta', async () => {
  expect(await names(browse({ name: 'Sueltos', files: [new File(['x'], 'b.wav'), new File(['x'], 'a.ogg')] }))).toEqual([[], ['a.ogg', 'b.wav']]);
});

test('una carpeta con permiso se lee de su sitio', async () => {
  const f = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['x'], name) });
  const d = (name: string, ...inside: object[]) => ({ kind: 'directory', name, async* values() { yield* inside; } });
  const handle = d('Canciones', f('una.mudio'), d('Viejas', f('otra.wstudio')), f('portada.png')) as unknown as FileSystemDirectoryHandle;
  const root = browse({ name: 'Canciones', handle });
  expect(await names(root)).toEqual([['Viejas'], ['una.mudio']]);
  // Con su permiso, para poder guardar encima.
  expect((await root.list()).files[0].handle).toBeDefined();
});

test('se busca en todos los niveles, por palabras sueltas y sin mirar acentos', async () => {
  const root = browse({ name: 'Sonidos', files: ['Sonidos/Batería/Bombo grave.wav', 'Sonidos/Batería/Caja.wav', 'Sonidos/bombo.wav'].map(file) });
  const all: string[] = [];
  for await (const { path } of walk(root)) all.push(path);
  expect(all).toEqual(['Sonidos/bombo.wav', 'Sonidos/Batería/Bombo grave.wav', 'Sonidos/Batería/Caja.wav']);
  expect(all.filter(matcher('BOMBO'))).toHaveLength(2);
  // También por la carpeta, en cualquier orden.
  expect(all.filter(matcher('grave bateria'))).toEqual(['Sonidos/Batería/Bombo grave.wav']);
  expect(all.filter(matcher('  '))).toHaveLength(3);
  const broken: FolderNode = { name: 'x', list: () => Promise.reject(new Error('sin permiso')) };
  for await (const _ of walk(broken)) throw new Error('no debería haber nada');
});

test('un SFZ encuentra los archivos que nombra, subiendo y bajando, sin salir de lo elegido', async () => {
  const f = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['x'], name) });
  const d = (name: string, ...inside: { kind: string; name: string }[]) => {
    const get = (kind: string) => async (wanted: string) => inside.find((x) => x.kind === kind && x.name === wanted) ?? Promise.reject(new Error('no está'));
    return { kind: 'directory', name, async* values() { yield* inside; }, getDirectoryHandle: get('directory'), getFileHandle: get('file') };
  };
  const handle = d('Piano', d('sfz', f('uno.sfz')), d('Samples', d('do', f('c4.wav')))) as unknown as FileSystemDirectoryHandle;
  const files = ['Piano/sfz/uno.sfz', 'Piano/Samples/do/c4.wav'].map(file);
  for (const folder of [{ name: 'Piano', handle }, { name: 'Piano', files }]) {
    const found = [];
    for await (const x of walk(browse(folder))) if (x.path.endsWith('.sfz')) found.push(x.file);
    expect(found).toHaveLength(1);
    expect((await found[0].near!('../Samples/./do/c4.wav'))?.name).toBe('c4.wav');
    for (const path of ['../../fuera.wav', '../Samples/no.wav', '../../../x/y.wav']) expect(await found[0].near!(path).catch(() => undefined), path).toBeUndefined();
  }
});
