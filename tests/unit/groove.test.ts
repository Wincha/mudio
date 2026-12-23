import { expect, test } from 'vitest';
import { FEEL, feel, GROOVES, grooveOf, type FeelOptions } from '../../src/core/groove.ts';
import type { PatternNote } from '../../src/core/notes.ts';

const note = (start: number, more: Partial<PatternNote> = {}): PatternNote => ({ start, length: 1, note: 60, fine: 0, velocity: 0.8, pan: 0, ...more });
const still: FeelOptions = { ...FEEL, amount: 0, timing: 0, force: 0 };

test('sin nada puesto, las notas quedan igual', () => {
  const notes = [note(0.3), note(5, { length: 0 })];
  expect(feel(notes, still)).toEqual(notes);
  expect(feel(notes, still)[0]).not.toBe(notes[0]);
});

test('cuantizar a medias acerca lo que se diga, y los finales solo si se pide', () => {
  const at = (strength: number, more = {}) => feel([note(3.4, { length: 1.2 })], { ...still, strength, ...more })[0];
  expect(at(1).start).toBe(3);
  expect(at(0.5).start).toBeCloseTo(3.2);
  expect(at(1).length).toBe(1.2);
  expect(at(1, { ends: true }).length).toBe(2);
  expect(at(1, { snap: 4 }).start).toBe(4);
  // Una muy corta no se queda en nada.
  expect(feel([note(3.1, { length: 0.1 })], { ...still, strength: 1, ends: true })[0].length).toBeGreaterThan(0);
});

test('el groove corre cada paso según su sitio, y su fuerza', () => {
  const steps = [0, 1, 4, 17].map((s) => note(s));
  const out = feel(steps, { ...still, amount: 1 }, GROOVES.swing);
  expect(out.map((n) => n.start)).toEqual([0, 1.3333, 4, 17.3333]);
  expect(out[1].velocity).toBeCloseTo(0.8 * 0.88);
  expect(feel(steps, { ...still, amount: 0.5 }, GROOVES.swing)[1].start).toBeCloseTo(1.1667, 3);
  // Nunca antes del principio, ni más fuerte que lo que cabe.
  expect(feel([note(0)], { ...still, amount: 1 }, { shift: Array(16).fill(-0.5), level: Array(16).fill(9) })[0]).toMatchObject({ start: 0, velocity: 1 });
  for (const g of Object.values(GROOVES)) expect([g.shift.length, g.level.length]).toEqual([16, 16]);
});

test('al azar, poco, siempre igual con la misma semilla, y un acorde casi junto', () => {
  const chord = [60, 64, 67].map((n) => note(8, { note: n }));
  const many = [...chord, ...Array.from({ length: 200 }, (_, i) => note(i + 16))];
  const o = { ...still, timing: 0.2, force: 0.3 };
  const out = feel(many, o);
  expect(out).toEqual(feel(many, o));
  expect(out).not.toEqual(feel(many, { ...o, seed: 2 }));
  const moved = out.map((n, i) => n.start - many[i].start);
  expect(Math.max(...moved.map(Math.abs))).toBeLessThanOrEqual(0.2);
  expect(new Set(moved.map((m) => m.toFixed(3))).size).toBeGreaterThan(50);
  const [low, high] = [Math.min(...moved.slice(0, 3)), Math.max(...moved.slice(0, 3))];
  expect(high - low).toBeLessThanOrEqual(0.1);
  expect(Math.abs(moved.reduce((a, b) => a + b) / moved.length)).toBeLessThan(0.03);
});

test('el groove de otro canal se copia', () => {
  expect(grooveOf([])).toBeUndefined();
  const g = grooveOf([note(0), note(1.2, { velocity: 0.4 }), note(17.4, { velocity: 0.4 })])!;
  expect(g.shift[1]).toBeCloseTo(0.3);
  expect(g.shift[0]).toBe(0);
  expect(g.level[1]).toBeCloseTo(0.75);
  expect(g.level[7]).toBe(1);
  expect(feel([note(33)], { ...still, amount: 1 }, g)[0].start).toBeCloseTo(33.3);
});
