import { readFileSync } from 'node:fs';
import { SCALES } from '../../src/core/melody.ts';
import { expect, test } from 'vitest';
import { EFFECTS, EFFECT_IDS, positionOf, positionsOf, readEffects, SLOTS, toDsp, valueAt } from '../../src/core/effects.ts';
import { Mixer } from '../../src/core/mixer.ts';

const create = () => {
  const sent: { type: string }[] = [];
  const port = { onmessage: null, postMessage: (m: { type: string }) => sent.push(m) };
  return { mixer: new Mixer({ port } as unknown as AudioWorkletNode), sent };
};

test('cada mando pasa por sus extremos y por su valor de fábrica, siempre hacia arriba', () => {
  for (const id of EFFECT_IDS) {
    for (const p of EFFECTS[id].params) {
      const last = positionsOf(p);
      expect([valueAt(p, 0), valueAt(p, last), valueAt(p, positionOf(p, p.reset))]).toEqual([p.min, p.max, p.reset]);
      for (let i = 1; i <= last; i++) expect(valueAt(p, i)).toBeGreaterThanOrEqual(valueAt(p, i - 1));
    }
  }
});

test('un efecto nuevo se manda entero y se guarda con su ranura', () => {
  const { mixer, sent } = create();
  mixer.setEffect(3, 4, 'distortion');
  mixer.changeEffect(3, 4, { params: { drive: 30 } });
  mixer.changeEffect(3, 4, { on: false });
  expect(sent.at(-1)).toEqual({ type: 'effect', track: 3, slot: 4, kind: 2, wet: 0, params: [30, 0, 12000, -6] });
  expect(mixer.state).toHaveLength(1);
  expect(mixer.state[0].effects).toEqual([
    { slot: 4, id: 'distortion', on: false, mix: 1, params: { drive: 30, shape: 0, tone: 12000, output: -6 } },
  ]);
  mixer.setEffect(3, 4, undefined);
  expect(sent.at(-1)).toMatchObject({ kind: 0 });
  expect(mixer.state).toEqual([]);
});

test('el delay va en pasos y sigue al tempo, sin pasar de lo que cabe', () => {
  const { mixer, sent } = create();
  mixer.bpm = 120;
  expect(sent).toEqual([]);
  mixer.setEffect(1, 0, 'delay');
  mixer.setEffect(1, 1, 'distortion');
  expect(sent[0]).toMatchObject({ params: [0.375, 0.4, 6000, 0, 20, 0, 0.25] });
  sent.length = 0;
  mixer.bpm = 60;
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ slot: 0, params: [0.75, 0.4, 6000, 0, 20, 0, 0.25] });
  mixer.changeEffect(1, 0, { params: { time: 16 } });
  mixer.bpm = 10;
  expect(toDsp(mixer.tracks[1].effects[0]!, 10)[0]).toBe(4);
});

test('mover un efecto lo lleva con sus ajustes, y al deshacer se aprovecha el que ya estaba', () => {
  const { mixer, sent } = create();
  mixer.setEffect(2, 0, 'reverb');
  const before = mixer.state;
  const reverb = mixer.tracks[2].effects[0];
  mixer.changeEffect(2, 0, { mix: 0.9 });
  sent.length = 0;
  mixer.restore(before);
  expect(mixer.tracks[2].effects[0]).toBe(reverb);
  expect(reverb!.mix).toBe(0.3);
  expect(sent).toHaveLength(1);
  mixer.moveEffect(2, 0, 1);
  expect(sent.at(-1)).toEqual({ type: 'swap', track: 2, a: 0, b: 1 });
  expect(mixer.tracks[2].effects.slice(0, 2)).toEqual([undefined, reverb]);
  // Lo guardado no cambia con lo que se toque después.
  expect(before[0].effects[0]).toMatchObject({ slot: 0, mix: 0.3 });
  sent.length = 0;
  mixer.restore(mixer.state);
  expect(sent).toEqual([]);
});

test('lo que venga de un archivo se corrige, y lo que no se conoce se descarta', () => {
  expect(readEffects(undefined)).toEqual([]);
  expect(readEffects([
    { slot: 1, id: 'reverb', on: true, mix: 7, params: { size: -3, seconds: 'x', nada: 1 } },
    { slot: 1, id: 'eq', on: true, mix: 1, params: {} },
    { slot: SLOTS, id: 'eq', on: true, mix: 1, params: {} },
    { slot: 2, id: 'constructor', on: true, mix: 1, params: {} },
    { slot: 3, id: 'distortion', params: { shape: 1.4 } },
    null,
  ])).toEqual([
    { slot: 1, id: 'reverb', on: true, mix: 1, params: { size: 0, seconds: 2, predelay: 0.02, lowCut: 120, highCut: 8000, return: 0, gate: 0 } },
    { slot: 3, id: 'distortion', on: false, mix: 1, params: { drive: 18, shape: 1, tone: 12000, output: -6 } },
  ]);
});

test('al llevar un efecto a otra ranura, los de en medio le hacen sitio sin perder su orden', () => {
  const { mixer, sent } = create();
  (['reverb', 'distortion', 'delay', 'eq'] as const).forEach((id, i) => mixer.setEffect(1, i, id));
  const order = () => mixer.tracks[1].effects.slice(0, 4).map((e) => e?.id);
  sent.length = 0;
  let changes = 0;
  mixer.onChange(() => changes++);
  mixer.moveEffect(1, 3, 0);
  expect(order()).toEqual(['eq', 'reverb', 'distortion', 'delay']);
  // El motor recorre el mismo camino, ranura a ranura, y sus efectos siguen sonando.
  expect(sent).toEqual([[3, 2], [2, 1], [1, 0]].map(([a, b]) => ({ type: 'swap', track: 1, a, b })));
  expect(changes).toBe(1);
  mixer.moveEffect(1, 0, 3);
  expect(order()).toEqual(['reverb', 'distortion', 'delay', 'eq']);
});

test('las escalas del corrector de tono son las de siempre, en su orden y con sus notas', () => {
  const rust = readFileSync('crates/dsp/src/fx/pitcher.rs', 'utf8');
  const bits = [.../const SCALES: \[u16; \d+\] = \[([\s\S]*?)\];/.exec(rust)![1].matchAll(/0b([01_]+)/g)].map(([, b]) => [...b.replaceAll('_', '')].reverse().flatMap((x, i) => (x === '1' ? [i] : [])));
  expect(bits).toEqual(Object.values(SCALES));
  expect(EFFECTS.pitcher.params[1].choices).toEqual(Object.keys(SCALES));
});
