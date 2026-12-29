import { expect, test } from 'vitest';
import { fingerings, TABLATURE, TUNINGS, tuningFor } from '../../src/core/tablature.ts';

const GUITAR = [64, 59, 55, 50, 45, 40];
const frets = (chords: number[][], tuning: readonly number[] = GUITAR) => fingerings(chords, tuning).map((c) => c.map((p) => (p ? `${p.string}:${p.fret}` : '-')).join(' '));

test('los acordes de siempre salen con su digitación de siempre', () => {
  // Mi menor, do mayor y sol mayor, de grave a aguda.
  expect(frets([[40, 47, 52, 55, 59, 64]])).toEqual(['6:0 5:2 4:2 3:0 2:0 1:0']);
  expect(frets([[48, 52, 55, 60, 64]])).toEqual(['5:3 4:2 3:0 2:1 1:0']);
  expect(frets([[43, 47, 50, 55, 59, 67]])).toEqual(['6:3 5:2 4:0 3:0 2:0 1:3']);
  // Fa mayor, con cejilla.
  expect(frets([[41, 48, 53, 57, 60, 65]])).toEqual(['6:1 5:3 4:3 3:2 2:1 1:1']);
});

test('cada nota suena a su altura, en una cuerda distinta, y la mano llega', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const chords = Array.from({ length: 400 }, () => [...new Set(Array.from({ length: 1 + random(5) }, () => 40 + random(45)))].sort((a, b) => a - b));
  fingerings(chords, GUITAR).forEach((shape, i) => {
    const used = shape.filter((p) => p !== undefined);
    expect(used.length).toBeGreaterThan(0);
    expect(new Set(used.map((p) => p.string)).size).toBe(used.length);
    shape.forEach((p, k) => { if (p) expect(GUITAR[p.string - 1] + p.fret).toBe(chords[i][k]); });
    const pressed = used.map((p) => p.fret).filter((f) => f > 0);
    if (pressed.length > 0) expect(Math.max(...pressed) - Math.min(...pressed)).toBeLessThanOrEqual(4);
  });
});

test('una melodía se queda en su sitio del mástil en vez de ir y volver', () => {
  // La menor pentatónica, arriba: donde no hay cuerdas al aire que valgan.
  const played = fingerings([[67], [69], [72], [74], [76], [74], [72], [69], [67]], GUITAR).map((c) => c[0]!.fret);
  expect(Math.max(...played) - Math.min(...played)).toBeLessThanOrEqual(5);
});

test('la afinación: la de siempre, con la sexta en re si hace falta, y el bajo de cuatro o de cinco cuerdas', () => {
  expect(tuningFor(25, [40, 64])).toEqual(GUITAR);
  expect(tuningFor(30, [38, 45])).toEqual([64, 59, 55, 50, 45, 38]);
  expect(tuningFor(33, [28, 40])).toEqual([43, 38, 33, 28]);
  expect(tuningFor(33, [24, 40])).toEqual([43, 38, 33, 28, 23]);
  // Ni un piano ni un bajo de sintetizador.
  expect(tuningFor(0, [60])).toBeUndefined();
  expect(tuningFor(38, [30])).toBeUndefined();
});

test('las demás afinaciones, también en el bajo, y la cejilla baja lo que se busca', () => {
  for (const tuning of TUNINGS) for (const program of [25, 33]) {
    const strings = tuningFor(program, [60], { tuning, capo: 0 })!;
    expect(strings).toHaveLength(program === 25 ? 6 : 4);
    expect(strings).toEqual([...strings].sort((a, b) => b - a));
  }
  expect(tuningFor(33, [26], { ...TABLATURE, tuning: 'dropD' })).toEqual([43, 38, 33, 26]);
  // Con la cejilla en el 2, un mi grave pide la sexta en re.
  expect(tuningFor(25, [40], { ...TABLATURE, capo: 2 })).toEqual([64, 59, 55, 50, 45, 38]);
  expect(fingerings([[40]], [64, 59, 55, 50, 45, 38], 2)).toEqual([[{ string: 6, fret: 0 }]]);
});

test('lo que no cabe en el instrumento se lleva a su octava', () => {
  expect(frets([[30]])).toEqual(frets([[42]]));
  expect(frets([[100]])).toEqual(frets([[76]]));
});
