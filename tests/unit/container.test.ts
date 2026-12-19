import { expect, test } from 'vitest';
import { migrate, NewerFileError, openContainer, pack } from '../../src/core/container.ts';
import { openZip, zip } from '../../src/core/zip.ts';

const format = { name: 'mudio-prueba', version: 3, compatible: 2 };
const doc = { name: 'doc.json', bytes: new TextEncoder().encode('{}') };
const file = (over: Partial<typeof format> = {}) => pack({ ...format, ...over }, [doc], { compression: 'deflate' }).then((b) => b.arrayBuffer());

test('el archivo dice en claro qué es, su versión, quién lo lee, qué mudio lo guardó y con qué compresión', async () => {
  const bytes = await file();
  const expected = { format: 'mudio-prueba', version: 3, compatible: 2, app: expect.stringMatching(/^\d+\.\d+\.\d+/), compression: 'deflate' };
  expect(JSON.parse(new TextDecoder().decode(await openZip(new Uint8Array(bytes)).get('manifest.json')!()))).toEqual(expected);
  // Sin comprimir y al principio: se lee hasta con un editor de texto.
  expect(new TextDecoder().decode(bytes.slice(0, 200))).toContain('"version": 3');
});

test('un archivo más nuevo se abre si dice que es compatible; si no, pide actualizar', async () => {
  expect(await openContainer(await file(), format)).toMatchObject({ newer: false, manifest: { version: 3 } });
  expect(await openContainer(await file({ version: 9, compatible: 3 }), format)).toMatchObject({ newer: true });
  await expect(openContainer(await file({ version: 9, compatible: 4 }), format)).rejects.toThrow(NewerFileError);
});

test('otro formato, o un manifiesto mal escrito, se rechaza', async () => {
  await expect(openContainer(await file({ name: 'otro' }), format)).rejects.toThrow();
  for (const bad of ['null', 'x', '{"format":"mudio-prueba"}', '{"format":"mudio-prueba","version":"3","compatible":1}', '{"format":"mudio-prueba","version":0,"compatible":0}']) {
    const bytes = await (await zip([{ name: 'manifest.json', bytes: new TextEncoder().encode(bad) }])).arrayBuffer();
    await expect(openContainer(bytes, format), bad).rejects.toThrow();
  }
});

test('lo antiguo pasa por todos los cambios desde su versión, en orden', () => {
  const steps = [(d: object) => ({ ...d, a: 1 }), (d: object) => ({ ...d, b: 'a' in d })];
  expect(migrate({}, 1, steps)).toEqual({ a: 1, b: true });
  expect(migrate({}, 2, steps)).toEqual({ b: false });
  expect(migrate({}, 3, steps)).toEqual({});
});
