import { expect, test } from 'vitest';
import { stepNote } from '../../src/core/notes.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { fitToKey, inKey, readKey, toKey, type SongKey } from '../../src/core/song-key.ts';

const minor: SongKey = { root: 9, scale: 'minor' };

test('qué notas son de la escala, y a cuál se lleva la que no', () => {
  // La menor: las teclas blancas.
  expect(Array.from({ length: 12 }, (_, i) => i + 60).filter((n) => inKey(minor, n))).toEqual([60, 62, 64, 65, 67, 69, 71]);
  expect([60, 61, 63, 66, 70].map((n) => toKey(minor, n))).toEqual([60, 60, 62, 65, 69]);
  // En los extremos no se sale del teclado.
  expect(toKey({ root: 1, scale: 'majorPentatonic' }, 0)).toBe(1);
  expect(toKey({ root: 0, scale: 'majorPentatonic' }, 127)).toBe(127);
  const notes = [61, 64].map((note) => ({ ...stepNote(0), note }));
  fitToKey(notes, minor);
  expect(notes.map((n) => n.note)).toEqual([60, 64]);
});

test('va en el proyecto, y lo que no vale se descarta', () => {
  const saved = JSON.parse(JSON.stringify({ ...defaultProject(), key: { ...minor, lock: true } }));
  expect(readProject(saved).key).toEqual({ root: 9, scale: 'minor', lock: true });
  expect(readProject(JSON.parse(JSON.stringify(defaultProject()))).key).toBeUndefined();
  for (const bad of [undefined, 3, { root: 12, scale: 'minor' }, { root: 0, scale: 'toString' }, { root: 0.5, scale: 'major' }]) expect(readKey(bad)).toBeUndefined();
});
