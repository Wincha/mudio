import { expect, test } from 'vitest';
import { presetsOf } from '../../src/core/effect-presets.ts';
import { EFFECT_IDS, paramsOf, readParams } from '../../src/core/effects.ts';
import { mergePresets, readMark, readPresets, sameValues, withoutPreset, withPreset } from '../../src/core/presets.ts';

test('los de fábrica caben en los mandos de su efecto, y no hay dos iguales', () => {
  // Los de un plugin están en su ventana.
  for (const id of EFFECT_IDS.filter((id) => id !== 'plugin')) {
    const all = presetsOf(id).flatMap((g) => g.presets);
    expect(all.length).toBeGreaterThan(4);
    const known = new Set<string>(paramsOf(id).map((p) => p.id));
    for (const { name, params } of all) {
      for (const [key, value] of Object.entries(params)) {
        expect(known, `${id} ${name}`).toContain(key);
        expect(readParams(id, params)[key], `${id} ${name} ${key}`).toBe(value);
      }
    }
    const values = [readParams(id, {}), ...all.map((p) => readParams(id, p.params))];
    values.forEach((a, i) => values.slice(i + 1).forEach((b) => expect(sameValues(a, b)).toBe(false)));
  }
});

test('guardar con un nombre que ya está lo cambia, y quitar el último no deja rastro', () => {
  let all = withPreset(withPreset({}, 'a', { name: 'z', values: { x: 1 } }), 'a', { name: 'b', values: {} });
  expect(all.a.map((p) => p.name)).toEqual(['b', 'z']);
  all = withPreset(all, 'a', { name: 'z', values: { x: 2 } });
  expect(all.a).toEqual([{ name: 'b', values: {} }, { name: 'z', values: { x: 2 } }]);
  expect(mergePresets(all, { a: [{ name: 'b', values: { y: 1 } }], c: [{ name: 'c', values: {} }] })).toEqual({
    a: [{ name: 'b', values: { y: 1 } }, { name: 'z', values: { x: 2 } }], c: [{ name: 'c', values: {} }],
  });
  expect(withoutPreset(withoutPreset(all, 'a', 'b'), 'a', 'z')).toEqual({});
});

test('los de un archivo ajeno se corrigen o se descartan', () => {
  for (const bad of [undefined, null, 3, [], { a: 'no' }, { a: [null, {}, { name: ' ', values: {} }, { name: 'x' }] }]) expect(readPresets(bad)).toEqual({});
  expect(readPresets({ a: [{ name: ' ok ', values: { x: 1, y: 'z', w: null } }] })).toEqual({ a: [{ name: 'ok', values: { x: 1 } }] });
});

test('el preset elegido se lee de un proyecto, y lo que no lo sea se descarta', () => {
  expect(readMark({ kind: 'synth.trio', id: 'preset.trio.acid' })).toEqual({ kind: 'synth.trio', id: 'preset.trio.acid' });
  expect(readMark({ kind: 'sampler', id: 'own:mío', values: { x: 1, y: 'no', z: Infinity } })).toEqual({ kind: 'sampler', id: 'own:mío', values: { x: 1 } });
  for (const bad of [undefined, 3, {}, { kind: 'a' }, { id: 'a' }, { kind: 1, id: 2 }]) expect(readMark(bad)).toBeUndefined();
});
