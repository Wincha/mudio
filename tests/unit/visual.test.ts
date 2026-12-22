import { expect, test } from 'vitest';
import { actionAt, playingAt, readVisual, sceneAt, sceneOf, VISUAL_ROOT, VISUALS } from '../../src/core/visual.ts';
import { pack, type NoteEvent, type Sequence } from '../../src/core/step-sequencer.ts';
import { captionsOf } from '../../src/core/visual-draw.ts';
import { INFO_FIELDS } from '../../src/core/project-state.ts';

const note = (start: number, length: number, action: number, gain = 1): NoteEvent => ({ start, length, note: VISUAL_ROOT + action, gain, pan: 0 });
const loop = (events: NoteEvent[], length = 16, offset = 0): Sequence => ({ events: pack(events), length, offset });

test('cada nota desde C5 es una acción del plugin, y fuera de su lista no hace nada', () => {
  const { actions } = VISUALS.scope;
  expect(actionAt('scope', VISUAL_ROOT)).toBe(actions[0]);
  expect(actionAt('scope', VISUAL_ROOT + actions.length - 1)).toBe(actions.at(-1));
  expect(actionAt('scope', VISUAL_ROOT - 1)).toBeUndefined();
  expect(actionAt('scope', VISUAL_ROOT + actions.length)).toBeUndefined();
});

test('suenan las notas que tapan el paso, con lo que llevan hechas, también en la vuelta siguiente', () => {
  const s = loop([note(0, 4, 3, 0.5), note(2, 0, 4), note(8, 2, 5)]);
  expect(playingAt(s, 1).map((p) => [p.action, p.progress, p.velocity])).toEqual([[3, 0.25, 0.5]]);
  // Un paso del rack dura uno.
  expect(playingAt(s, 2.5).map((p) => p.action)).toEqual([3, 4]);
  expect(playingAt(s, 7).map((p) => p.action)).toEqual([]);
  expect(playingAt(s, 16 + 9).map((p) => [p.action, p.progress])).toEqual([[5, 0.5]]);
  expect(playingAt(loop([note(0, 4, 1)], 16, 4), 5).map((p) => p.progress)).toEqual([0.25]);
});

test('la escena es la de la última nota de escena empezada, y sin ninguna, la primera', () => {
  const scenes = VISUALS.scope.actions.flatMap((a, i) => (a.scene ? [i] : []));
  expect(scenes.length).toBeGreaterThan(1);
  const [a, b] = scenes;
  const s = loop([note(0, 1, a), note(8, 1, b)]);
  expect(sceneAt('scope', s, 3)).toBe(a);
  expect(sceneAt('scope', s, 12)).toBe(b);
  // Al dar la vuelta, antes de la primera sigue la última de la vuelta anterior.
  expect(sceneAt('scope', loop([note(4, 1, a), note(8, 1, b)]), 16 + 1)).toBe(b);
  expect(sceneAt('scope', loop([]), 5)).toBe(scenes[0]);
});

test('los ajustes de un archivo se leen o se descartan', () => {
  expect(readVisual(undefined)).toBeUndefined();
  expect(readVisual({ id: 'nope' })).toBeUndefined();
  const read = readVisual({ id: 'scope', params: { hue: 9, nope: 1 } })!;
  expect(read.id).toBe('scope');
  expect(read.params.hue).toBe(1);
  expect('nope' in read.params).toBe(false);
});

test('el bailarín tiene personajes para elegir: se guardan por su lugar, y el maniquí es el de siempre', () => {
  const look = VISUALS.dancer.params.find((p) => p.id === 'look')!;
  expect(look.choices).toEqual(['mannequin', 'anime', 'flamenco', 'disco', 'hiphop', 'ballet', 'robot', 'rocker']);
  expect([look.min, look.max, look.reset]).toEqual([0, 7, 0]);
  expect(readVisual({ id: 'dancer', params: { look: 2.4 } })!.params.look).toBe(2);
  expect(readVisual({ id: 'dancer', params: { look: 99 } })!.params.look).toBe(7);
  expect(readVisual({ id: 'dancer', params: {} })!.params.look).toBe(0);
});

test('el visualizador tiene más formas de pintar el audio, añadidas al final', () => {
  const ids = VISUALS.scope.actions.map((a) => a.id);
  // Las de antes no cambian de nota.
  expect(ids.slice(0, 7)).toEqual(['wave', 'bars', 'ring', 'flash', 'title', 'fade', 'shake']);
  expect(VISUALS.scope.actions.filter((a) => 'scene' in a && a.scene).map((a) => a.id)).toEqual(['wave', 'bars', 'ring', 'mirror', 'stars', 'tunnel']);
});

test('los rótulos enseñan los campos con nota que tengan texto, con su fundido, y el movimiento que les toque', () => {
  const ids = VISUALS.text.actions.map((a) => a.id);
  const at = (id: string, progress: number, velocity = 1) => ({ action: ids.indexOf(id), progress, velocity, length: 4 });
  const info = { title: 'Canción', author: 'Yo', genre: '' };
  const shown = captionsOf([at('title', 0.5), at('genre', 0.5), at('author', 0.02), at('scroll', 0.25)], info);
  expect(shown.lines.map((l) => l.text)).toEqual(['Canción', 'Yo']);
  expect(shown.lines[0].alpha).toBe(1);
  expect(shown.lines[1].alpha).toBeLessThan(1);
  expect(shown.motion).toEqual([{ id: 'scroll', progress: 0.25, velocity: 1 }]);
  // Sin ningún campo, no hay nada que mover.
  expect(captionsOf([at('bounce', 0.5)], info)).toEqual({ lines: [], motion: [] });
  // Todos los campos del proyecto tienen su acción.
  expect(INFO_FIELDS.every((f) => ids.includes(f))).toBe(true);
});

test('el cambio de escena: de cuál viene y cuánto lleva, para pasar de una a otra deslizando', () => {
  const scenes = VISUALS.scope.actions.flatMap((a, i) => (a.scene ? [i] : []));
  const [a, b] = scenes;
  const s = loop([note(0, 4, a), note(8, 4, b)]);
  expect(sceneOf('scope', s, 2)).toEqual({ scene: a, from: b, blend: 0.5 });
  expect(sceneOf('scope', s, 6)).toEqual({ scene: a, from: b, blend: 1 });
  expect(sceneOf('scope', s, 9)).toEqual({ scene: b, from: a, blend: 0.25 });
  // Sin notas de escena, la primera, quieta.
  expect(sceneOf('scope', loop([]), 3)).toEqual({ scene: a, from: a, blend: 1 });
  // Lo que tapa una nota dice también cuánto dura, en pasos.
  expect(playingAt(loop([note(0, 8, 3)]), 2)[0].length).toBe(8);
});
