import { expect, test } from 'vitest';
import { History } from '../../src/core/history.ts';
import { decodeProject, encodeProject } from '../../src/core/project-file.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';

test('deshacer y rehacer recorren los cambios, y un cambio nuevo olvida lo deshecho', () => {
  const h = new History('a');
  expect([h.canUndo, h.canRedo]).toEqual([false, false]);
  h.push('b', 2);
  h.push('b', 2);
  h.push('c', 3);
  // Al deshacer se enseña el patrón donde se hizo el cambio que se quita.
  expect(h.undo()).toEqual({ state: 'b', pattern: 3 });
  expect(h.undo()).toEqual({ state: 'a', pattern: 2 });
  expect(h.undo()).toBeUndefined();
  expect(h.redo()).toEqual({ state: 'b', pattern: 2 });
  h.push('d', 1);
  expect([h.canUndo, h.canRedo, h.state]).toEqual([true, false, 'd']);
});

test('el historial tiene un límite', () => {
  const h = new History('0');
  for (let i = 1; i <= 500; i++) h.push(String(i), 1);
  let steps = 0;
  while (h.undo()) steps++;
  expect(steps).toBe(200);
});

const project = () => {
  const p = defaultProject();
  p.channels[0].color = '#ff8800';
  p.channels[1].sample = 'abc';
  p.patterns[0].notes[p.channels[0].id] = [[0, 0, 60, 0, 0.78, 0], [1 / 3, 2.5, 64, -20, 0.5, 1]];
  p.clips.push({ pattern: p.patterns[0].id, track: 3, start: 16, length: 8 });
  return p;
};

test('un proyecto se guarda en un archivo con sus samples y vuelve igual', async () => {
  const bytes = new Uint8Array([1, 2, 3, 250]).buffer;
  const blob = encodeProject(project(), [{ id: 'abc', name: 'caja ñ.wav', bytes }]);
  const back = decodeProject(await blob.arrayBuffer());
  expect(back.project).toEqual(project());
  expect(back.samples).toEqual([{ id: 'abc', name: 'caja ñ.wav', bytes }]);
});

test('un archivo que no es un proyecto, o está cortado, se rechaza', async () => {
  const good = await encodeProject(project(), [{ id: 'abc', name: 'x.wav', bytes: new ArrayBuffer(50) }]).arrayBuffer();
  expect(() => decodeProject(new TextEncoder().encode('hola, no soy un proyecto').buffer)).toThrow();
  expect(() => decodeProject(new ArrayBuffer(0))).toThrow();
  expect(() => decodeProject(good.slice(0, 40))).toThrow();
  expect(() => decodeProject(good.slice(0, -10))).toThrow();
});

test('los valores de un archivo ajeno se corrigen o se rechazan', () => {
  const bad = JSON.parse(JSON.stringify(project()));
  bad.channels[0].color = 'red; background: url(http://x)';
  bad.channels[0].volume = 900;
  bad.channels[0].params.envelope.attack = 'mucho';
  bad.clips[0].track = -5;
  bad.clips.push({ pattern: 77, track: 0, start: 0 });
  bad.patterns[0].notes[99] = [[0, 0, 60, 0, 1, 0]];
  const p = readProject(bad);
  expect(p.channels[0]).toMatchObject({ color: undefined, volume: 1 });
  expect(p.channels[0].params.envelope.attack).toBe(0.02);
  // Los clips y las notas de algo que no existe se descartan.
  expect(p.clips).toEqual([{ pattern: 1, track: 0, start: 16, length: 8 }]);
  expect(Object.keys(p.patterns[0].notes)).toEqual(['1']);
  expect(() => readProject({ ...bad, patterns: [] })).toThrow();
  expect(() => readProject({ ...bad, version: 2 })).toThrow(/versión/);
  expect(() => readProject(null)).toThrow();
});
