import { expect, test } from 'vitest';
import { closeness, melodyOf, SingingScore } from '../../src/core/singing.ts';
import { pack } from '../../src/core/step-sequencer.ts';
import { readVisual, VISUALS } from '../../src/core/visual.ts';

const note = (start: number, length: number, note: number) => ({ start, length, note, gain: 1, pan: 0 });
const melody = { events: pack([note(0, 4, 60), note(4, 4, 64), note(4, 4, 67), note(12, 0, 62)]), length: 16, offset: 0 };

test('la melodía de un canal: de un acorde, la más aguda, y un paso del rack dura uno', () => {
  expect(melodyOf(melody)).toEqual([{ start: 0, end: 4, note: 60 }, { start: 4, end: 8, note: 67 }, { start: 12, end: 13, note: 62 }]);
});

test('lo cerca que se canta, sin contar la octava', () => {
  expect(closeness(60, 60)).toBe(1);
  expect(closeness(72.3, 60)).toBe(1);
  expect(closeness(47.6, 60)).toBe(1);
  expect(closeness(61, 60)).toBeCloseTo(0.5);
  expect(closeness(59, 60)).toBeCloseTo(0.5);
  expect(closeness(62, 60)).toBe(0);
  expect(closeness(66, 60)).toBe(0);
});

test('la cuenta: lo cantado bien de lo que había que cantar, y vuelve a empezar al volver atrás', () => {
  const s = new SingingScore();
  const notes = melodyOf(melody);
  expect(s.percent).toBeUndefined();
  // La primera nota bien, la segunda callado.
  for (let step = 0; step < 8; step += 0.25) s.update(step, step < 4 ? 60 : undefined, notes);
  expect(s.percent).toBeGreaterThanOrEqual(48);
  expect(s.percent).toBeLessThanOrEqual(52);
  // En los silencios, cantar ni suma ni resta.
  const before = s.percent;
  for (let step = 8; step < 12; step += 0.25) s.update(step, 60, notes);
  expect(s.percent).toBe(before);
  // Otra vez desde el principio: cuenta nueva.
  s.update(0, 60, notes);
  s.update(0.5, 60, notes);
  expect(s.percent).toBe(100);
  // Un salto adelante no cuenta como cantado ni como fallado.
  s.update(6, undefined, notes);
  expect(s.percent).toBe(100);
});

test('la estela de lo cantado se dibuja en la octava de la melodía', () => {
  const s = new SingingScore();
  const notes = melodyOf(melody);
  s.update(0, 48, notes);
  s.update(0.5, 72.2, notes);
  s.update(1, undefined, notes);
  expect(s.trail.map((p) => [p.step, Number(p.note.toFixed(1))])).toEqual([[0, 60], [0.5, 60.2]]);
});

test('el karaoke recuerda qué canal lleva la melodía', () => {
  expect(VISUALS.karaoke.params.map((p) => p.id)).toEqual(['size', 'place', 'hue', 'melody']);
  expect(readVisual({ id: 'karaoke', params: { melody: 7 } })!.params.melody).toBe(7);
  expect(readVisual({ id: 'karaoke', params: {} })!.params.melody).toBe(0);
});
