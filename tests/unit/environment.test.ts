import { expect, test } from 'vitest';
import { accept } from '../../src/core/agreement.ts';
import { decodeEnvironment, encodeEnvironment, findSamples } from '../../src/core/environment.ts';
import { decodeProject, encodeProject } from '../../src/core/project-file.ts';
import { defaultProject } from '../../src/core/project-state.ts';
import { openZip } from '../../src/core/zip.ts';

const json = (x: object | string) => new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x)).buffer;

test('el entorno se guarda y vuelve, con las carpetas pendientes de autorizar', async () => {
  const env = { language: 'gl' as const, embedSamples: false, folders: [{ name: 'Baterías', files: [] }], songFolders: [{ name: 'Temas', files: [] }], pluginFolders: [], browser: false, favorites: [], ghosts: false, follow: 'page' as const, waves: false, overflow: true, rackSteps: 32, notes: { names: 'solfege' as const, middle: 4 as const, all: true }, performance: { cores: 'one' as const, smooth: 'low' as const }, audio: { rate: 96000, buffer: 40, output: { id: 'abc', name: 'Interfaz' }, input: { id: 'def', name: 'Micro USB' } }, midi: { cable: true, clock: true, touch: 'soft' as const, transpose: -12, links: [{ channel: 0, note: 36, target: 'do.play' }] }, launcher: { every: 32 as const, pads: true }, voice: { low: 50, high: 70 }, record: { what: 'knobs' as const, metronome: true, beside: true, countIn: false, snap: 0.5 as const, bars: 4 as const, back: 'click' as const }, console: { clock: 'remaining' as const, visualizer: 'wave' as const }, assistant: { enabled: true, port: 9000 }, theme: 'print', knobs: 'bar' as const, themes: [], presets: { 'effect.reverb': [{ name: 'Mía', values: { size: 0.2 } }] }, agreement: accept('gl') };
  const file = await (await encodeEnvironment({ ...env, compression: 'store' })).arrayBuffer();
  expect(await decodeEnvironment(file)).toEqual({ environment: { ...env, compression: 'store', folders: [{ name: 'Baterías' }], songFolders: [{ name: 'Temas' }], audio: { rate: 96000, buffer: 40 } }, app: expect.any(String), newer: false });
  expect([...openZip(new Uint8Array(file)).keys()]).toEqual(['manifest.json', 'environment.json']);
});

test('un entorno ajeno se corrige o se rechaza, también los de antes, que eran solo texto', async () => {
  const read = async (x: object) => (await decodeEnvironment(json({ kind: 'web-studio-environment', version: 1, ...x }))).environment;
  expect(await read({ language: 'klingon', folders: [null, {}, { name: 3 }, { name: 'ok' }] }))
    .toEqual({ language: undefined, embedSamples: true, compression: 'deflate', folders: [{ name: 'ok' }], songFolders: [], pluginFolders: [], browser: true, favorites: [], ghosts: true, follow: 'smooth', overflow: false, rackSteps: 16, notes: { names: 'letters', middle: 5, all: false }, audio: {}, performance: { cores: 'auto', smooth: 'auto' }, midi: { cable: false, clock: false, touch: 'normal', transpose: 0, links: [] }, launcher: { every: 16, pads: false }, record: { what: 'all', metronome: false, beside: false, countIn: true, snap: 0, bars: 0, back: 'both' }, console: { clock: 'elapsed', visualizer: 'spectrum' }, assistant: { enabled: false, port: 7377 }, theme: 'plum', knobs: 'dial', themes: [], presets: {} });
  expect((await read({ compression: 'mágica' })).compression).toBe('deflate');
  expect((await read({ folders: 'no' })).folders).toEqual([]);
  expect((await read({ console: { clock: 'x', visualizer: 'wave' } })).console).toEqual({ clock: 'elapsed', visualizer: 'wave' });
  expect((await read({ assistant: { enabled: 'sí', port: 80 } })).assistant).toEqual({ enabled: false, port: 7377 });
  expect((await read({ follow: false })).follow).toBe('off');
  expect((await read({ launcher: { every: 5, pads: 'sí' } })).launcher).toEqual({ every: 16, pads: false });
  // Una frecuencia que no existe impediría arrancar.
  expect((await read({ audio: { rate: 5, buffer: 'x', output: 3 } })).audio).toEqual({});
  // Los equipos de entrada y salida solo valen en este navegador: no van en el archivo, pero se leen de la sesión.
  expect((await read({ audio: { input: { id: 'def', name: 'Micro USB' }, output: { id: '', name: 'x' } } })).audio).toEqual({ input: { id: 'def', name: 'Micro USB' } });
  expect((await read({ audio: { input: { id: 7, name: 'x' } } })).audio).toEqual({});
  await expect(read({ kind: 'otro' })).rejects.toThrow();
  for (const bad of ['null', 'nada', '{}', '']) await expect(decodeEnvironment(json(bad))).rejects.toThrow();
});

test('busca por nombre, sin mayúsculas, y prefiere el del mismo tamaño', async () => {
  const file = (name: string, size: number) => new File([new Uint8Array(size)], name);
  const folders = [{ name: 'a', files: [file('Kick.WAV', 5), file('otro.wav', 9)] }, { name: 'b', files: [file('kick.wav', 7)] }];
  const found = await findSamples(folders, [
    { id: '1', name: 'kick.wav', size: 7 }, { id: '2', name: 'kick.wav', size: 100 }, { id: '3', name: 'no está.wav', size: 1 },
  ]);
  expect(found.get('1')).toMatchObject({ exact: true, file: { size: 7 } });
  expect(found.get('2')).toMatchObject({ exact: false, file: { size: 5 } });
  expect(found.has('3')).toBe(false);
});

test('un proyecto puede llevar solo el nombre de sus samples', async () => {
  const external = [{ id: 'x', name: 'caja.wav', size: 1234 }];
  const bytes = new Uint8Array([1, 2]).buffer;
  const back = await decodeProject(await (await encodeProject(defaultProject(), [{ id: 'y', name: 'y.wav', bytes }], external, { agreement: accept('es'), compression: 'deflate' })).arrayBuffer());
  expect(back.external).toEqual(external);
  expect(back.samples).toEqual([{ id: 'y', name: 'y.wav', bytes }]);
});
