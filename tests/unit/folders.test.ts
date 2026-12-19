import { expect, test } from 'vitest';
import { browse, type FolderNode } from '../../src/core/folders.ts';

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
  const handle = d('Canciones', f('una.wstudio'), d('Viejas', f('otra.wstudio')), f('portada.png')) as unknown as FileSystemDirectoryHandle;
  const root = browse({ name: 'Canciones', handle });
  expect(await names(root)).toEqual([['Viejas'], ['una.wstudio']]);
  // Con su permiso, para poder guardar encima.
  expect((await root.list()).files[0].handle).toBeDefined();
});
