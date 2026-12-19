import { expect, test } from 'vitest';
import { accept } from '../../src/core/agreement.ts';
import { decodeEnvironment, encodeEnvironment, findSamples } from '../../src/core/environment.ts';
import { decodeProject, encodeProject } from '../../src/core/project-file.ts';
import { defaultProject } from '../../src/core/project-state.ts';

test('el entorno se guarda y vuelve, con las carpetas pendientes de autorizar', () => {
  const env = { language: 'gl' as const, embedSamples: false, folders: [{ name: 'Baterías', files: [] }], agreement: accept('gl') };
  expect(decodeEnvironment(encodeEnvironment(env))).toEqual({ ...env, folders: [{ name: 'Baterías' }] });
});

test('un entorno ajeno se corrige o se rechaza', () => {
  const read = (x: object) => decodeEnvironment(JSON.stringify({ kind: 'web-studio-environment', version: 1, ...x }));
  expect(read({ language: 'klingon', folders: [null, {}, { name: 3 }, { name: 'ok' }] }))
    .toEqual({ language: undefined, embedSamples: true, folders: [{ name: 'ok' }] });
  expect(read({ folders: 'no' }).folders).toEqual([]);
  expect(() => read({ kind: 'otro' })).toThrow();
  expect(() => decodeEnvironment('null')).toThrow();
  expect(() => decodeEnvironment('nada')).toThrow();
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
  const back = await decodeProject(await (await encodeProject(defaultProject(), [{ id: 'y', name: 'y.wav', bytes }], external, accept('es'))).arrayBuffer());
  expect(back.external).toEqual(external);
  expect(back.samples).toEqual([{ id: 'y', name: 'y.wav', bytes }]);
});
