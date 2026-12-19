import { expect, test } from 'vitest';
import { changesSound, defaultSampleFx, readSampleFx, SAMPLE_FX, sameSampleFx, toRender } from '../../src/core/sample-fx.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';

test('de fábrica no cambia el sonido, y los mandos que dependen de otro tampoco', () => {
  const fx = defaultSampleFx();
  expect(changesSound(fx)).toBe(false);
  expect(changesSound({ ...fx, ringFreq: 900, res: 1, room: 1 })).toBe(false);
  for (const p of SAMPLE_FX) {
    if (['ringFreq', 'res', 'room'].includes(p.id)) continue;
    expect(changesSound({ ...fx, [p.id]: p.reset === p.max ? p.min : p.max }), p.id).toBe(true);
  }
});

test('llegan al motor en orden y con sus unidades', () => {
  const sent = toRender({ ...defaultSampleFx(), dc: 1, res: 1, pogo: -0.5 });
  expect(sent).toHaveLength(20);
  expect([sent[0], sent[19]]).toEqual([1, -0.5]);
  expect(sent[15]).toBeCloseTo(12, 5);
  expect(toRender(defaultSampleFx())[15]).toBeCloseTo(0.707, 3);
});

test('lo que viene de un archivo se corrige', () => {
  expect(readSampleFx(undefined)).toEqual(defaultSampleFx());
  expect(readSampleFx({ pogo: -9, cut: 'x', reverse: 0.7, otro: 1 })).toEqual({ ...defaultSampleFx(), pogo: -1, reverse: 1 });
  expect(sameSampleFx(defaultSampleFx(), readSampleFx([]))).toBe(true);
  expect(sameSampleFx(defaultSampleFx(), readSampleFx({ pogo: 0.1 }))).toBe(false);
});

test('se guardan con el proyecto, y los de antes se abren sin efectos', () => {
  const p = defaultProject();
  p.channels[0].fx.pogo = -0.4;
  expect(readProject(JSON.parse(JSON.stringify(p))).channels[0].fx.pogo).toBe(-0.4);
  const old = JSON.parse(JSON.stringify(defaultProject()));
  for (const c of old.channels) delete c.fx;
  expect(readProject({ ...old, version: 3 })).toEqual(defaultProject());
});
