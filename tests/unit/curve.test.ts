import { expect, test } from 'vitest';
import { curveAt, sampleCurve } from '../../src/core/curve.ts';
import { valueAt, type Lanes } from '../../src/core/automation.ts';
import { Song } from '../../src/core/song.ts';
import { defaultProject, readProject, restoreSong } from '../../src/core/project-state.ts';

test('la curva va de punto a punto, con saltos y con tensión', () => {
  expect([0, 0.25, 0.5, 1].map((x) => curveAt([[0, 0], [1, 1]], x))).toEqual([0, 0.25, 0.5, 1]);
  expect([0.49, 0.5].map((x) => curveAt([[0, 0], [0.5, 0], [0.5, 1], [1, 1]], x))).toEqual([0, 1]);
  // En positivo se retrasa, como en los LFO.
  expect(curveAt([[0, 0, 0.5], [1, 1]], 0.5)).toBeLessThan(0.4);
});

test('se convierte en eventos cada cuarto de paso, sin repetir lo que no cambia', () => {
  const points = sampleCurve([[0, 0], [0.5, 1], [1, 1]], 8);
  expect(points.slice(0, 3)).toEqual([[0, 0], [0.25, 0.0625], [0.5, 0.125]]);
  expect(points.at(-1)).toEqual([4, 1]);
});

function song() {
  const s = new Song();
  let lanes: Lanes = new Map();
  s.onAutomation = (all) => { lanes = all; };
  s.mode = 'song';
  // Algo más allá, para que la canción siga cuando acaben los clips.
  s.place(s.current, 9, 144);
  return { s, at: (id: string, step: number) => valueAt(lanes.get(id) ?? [], step) };
}
const VOLUME = 'main.volume';

test('un clip de automatización mueve su mando donde está, y al acabar se queda donde terminó', () => {
  const { s, at } = song();
  const clip = s.addCurve(VOLUME, 0.2, 'Volumen', 16);
  s.setCurve(clip.pattern, [[0, 0], [1, 1]]);
  expect(clip.start).toBe(16);
  expect(s.clipLength(clip)).toBe(64);
  expect(at(VOLUME, 8)).toBeUndefined();
  expect(at(VOLUME, 16)).toBe(0);
  expect(at(VOLUME, 48)).toBeCloseTo(0.5);
  expect(at(VOLUME, 90)).toBe(1);
  // Cortado y movido, sigue su trozo.
  const rest = s.split(clip, 48)!;
  s.change(rest, { start: 100 });
  expect(at(VOLUME, 60)).toBeCloseTo(0.5);
  expect(at(VOLUME, 100)).toBeCloseTo(0.5);
  s.change(rest, { muted: true });
  expect(at(VOLUME, 110)).toBeCloseTo(0.5);
});

test('manda sobre los eventos de la canción mientras dura, y después vuelven ellos', () => {
  const { s, at } = song();
  s.lanes.set(VOLUME, [[0, 0.9], [40, 0.7]]);
  const clip = s.addCurve(VOLUME, 0.5, 'Volumen', 16);
  s.setLength(clip.pattern, 32);
  expect([10, 20, 44, 48, 60].map((step) => at(VOLUME, step))).toEqual([0.9, 0.5, 0.5, 0.7, 0.7]);
  // Uno detrás de otro, sin que el primero estropee el final del segundo.
  s.place(clip.pattern, 0, 48);
  expect([50, 79, 80].map((step) => at(VOLUME, step))).toEqual([0.5, 0.5, 0.7]);
});

test('si el mando se va, su clip también; si cambia de sitio, lo sigue', () => {
  const { s } = song();
  const clip = s.addCurve('t1.fx0.mix', 0.5, 'Mezcla', 0);
  s.renameLanes((id) => (id === 't1.fx0.mix' ? 't1.fx3.mix' : id));
  expect(clip.pattern.curve!.target).toBe('t1.fx3.mix');
  s.renameLanes(() => undefined);
  expect(s.clips.map((c) => c.pattern)).toEqual([s.current]);
  expect(s.patterns).toHaveLength(1);
});

test('un punto movido sin tensión se guarda y vuelve', () => {
  const { s } = song();
  const { pattern } = s.addCurve(VOLUME, 0.5, 'Volumen', 0);
  s.setCurve(pattern, [[0, 0.5, undefined], [1, 0, undefined]]);
  const state = defaultProject();
  state.patterns.push({ id: 2, name: '', notes: {}, curve: pattern.curve });
  expect(readProject(JSON.parse(JSON.stringify(state))).patterns[1].curve).toEqual({ target: VOLUME, points: [[0, 0.5], [1, 0]] });
  // También los de un archivo escrito antes de limpiarlos.
  const raw = JSON.parse(JSON.stringify(state));
  raw.patterns[1].curve.points = [[0, 0.5, null], [1, 0, null]];
  expect(readProject(raw).patterns[1].curve!.points).toEqual([[0, 0.5], [1, 0]]);
});

test('se guarda, y lo raro se descarta', () => {
  const state = defaultProject();
  state.patterns.push({ id: 2, name: 'V', notes: {}, length: 64, curve: { target: VOLUME, points: [[0, 0.5], [1, 1, 0.3]] } });
  state.patterns.push({ id: 3, name: 'W', notes: {}, curve: { target: 'nada', points: [[0, 0], [1, 1]] } });
  state.patterns.push({ id: 4, name: 'X', notes: {}, curve: { target: VOLUME, points: [[0.5, 7]] } });
  const read = readProject(JSON.parse(JSON.stringify(state)));
  expect(read.patterns.map((p) => p.curve)).toEqual([undefined, { target: VOLUME, points: [[0, 0.5], [1, 1, 0.3]] }, undefined, undefined]);
  const s = new Song();
  restoreSong(s, read, [], 1);
  expect(s.patterns[1].curve).toEqual(read.patterns[1].curve);
  expect(s.clonePattern(s.patterns[1]).curve).toEqual(read.patterns[1].curve);
});
