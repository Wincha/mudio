import { expect, test } from 'vitest';
import { between, blockMove, shiftAll, soloOf } from '../../src/core/marks.ts';

test('los de un tramo, se elija en el orden que se elija', () => {
  expect(between(['a', 'b', 'c', 'd'], 'b', 'd')).toEqual(['b', 'c', 'd']);
  expect(between(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['b', 'c', 'd']);
  // Si el otro ya no se ve, solo este.
  expect(between(['a', 'b'], 'x', 'b')).toEqual(['b']);
});

test('varios suben o bajan juntos, sin adelantarse entre ellos, y en el extremo se quedan', () => {
  const list = ['a', 'b', 'c', 'd', 'e'];
  const all = () => true;
  expect(blockMove(list, new Set(['b', 'c']), -1, all)).toEqual(['b', 'c', 'a', 'd', 'e']);
  expect(blockMove(list, new Set(['b', 'c']), 1, all)).toEqual(['a', 'd', 'b', 'c', 'e']);
  expect(blockMove(list, new Set(['a', 'b', 'd']), -1, all)).toEqual(['a', 'b', 'd', 'c', 'e']);
  expect(blockMove(list, new Set(['d', 'e']), 1, all)).toEqual(list);
  // Los que no se ven no cuentan: se saltan.
  expect(blockMove(list, new Set(['c']), -1, (x) => x !== 'b')).toEqual(['c', 'a', 'b', 'd', 'e']);
});

test('los volúmenes de varios cambian en la misma proporción, y vuelven a donde estaban', () => {
  const before = new Map([['a', 0.5], ['b', 0.8], ['c', 0]]);
  expect(shiftAll(before, 'a', 0.25, 1)).toEqual(new Map([['a', 0.25], ['b', 0.4], ['c', 0]]));
  expect(shiftAll(before, 'a', 1, 1).get('b')).toBe(1);
  // Desde el silencio no hay de dónde medir.
  expect(shiftAll(before, 'c', 0.5, 1)).toEqual(new Map([['a', 0.5], ['b', 0.8], ['c', 0.5]]));
});

test('escuchar solo unos calla los demás, y repetirlo los deja como estaban', () => {
  const muted = new Map([['a', false], ['b', true], ['c', false]]);
  const one = soloOf(muted, ['a']);
  expect(one.muted).toEqual(new Map([['a', false], ['b', true], ['c', true]]));
  // Pasar a otro no olvida cómo estaban al principio.
  const other = soloOf(one.muted, ['c'], one.kept);
  expect(other.muted).toEqual(new Map([['a', true], ['b', true], ['c', false]]));
  const back = soloOf(other.muted, ['c'], other.kept);
  expect(back.muted).toEqual(muted);
  expect(back.kept).toBeUndefined();
  // Si entre medias se han tocado a mano, ya no es escuchar solo esos: se empieza otra vez.
  const touched = new Map(one.muted).set('b', false);
  expect(soloOf(touched, ['a'], one.kept).muted).toEqual(new Map([['a', false], ['b', true], ['c', true]]));
});
