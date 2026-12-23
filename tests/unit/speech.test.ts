import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { joinText, MAX_WORDS, phonemesOf, PHONEMES, SLOT, splitText, spread, syllablesOf, wordTable } from '../../src/core/speech.ts';

test('separa en sílabas como en castellano', () => {
  const cases = {
    casa: 'ca-sa', canción: 'can-ción', estrella: 'es-tre-lla', corazón: 'co-ra-zón', transporte: 'trans-por-te', perro: 'pe-rro', poeta: 'po-e-ta',
    día: 'dí-a', aire: 'ai-re', cuando: 'cuan-do', queso: 'que-so', guitarra: 'gui-ta-rra', construir: 'cons-truir', obra: 'o-bra', atleta: 'at-le-ta',
    ahora: 'a-ho-ra', rey: 'rey', muy: 'muy', leyes: 'le-yes', baúl: 'ba-úl', noche: 'no-che', agua: 'a-gua', y: 'y', sol: 'sol', instante: 'ins-tan-te',
  };
  expect(Object.fromEntries(Object.keys(cases).map((w) => [w, syllablesOf(w).join('-')]))).toEqual(cases);
});

test('cada sílaba suena como se lee', () => {
  const cases = {
    ca: 'k a', ce: 'z e', que: 'k e', gui: 'g i', ge: 'x e', güe: 'g w e', cho: 'ch o', lla: 'y a', ho: 'o', '-ra': 'r a', ra: 'rr a', '-rra': 'rr a',
    tie: 't j e', hue: 'w e', ai: 'a j', rey: 'rr e j', muy: 'm w i', y: 'i', ya: 'y a', cons: 'k o n s', trans: 't r a n s', '-ción': 'z j o n', '-xi': 'k s i', va: 'b a', ñu: 'ñ u',
    sol: 's o l', '-dí': 'd i', '-a': 'a', ciu: 'z j u', cui: 'k w i',
  };
  expect(Object.fromEntries(Object.keys(cases).map((s) => [s, phonemesOf(s).join(' ')]))).toEqual(cases);
});

test('un texto se reparte en las notas, y vuelve a leerse', () => {
  expect(splitText('¡Hola, cara mía!')).toEqual(['ho', '-la', 'ca', '-ra', 'mí', '-a']);
  // El acorde canta lo mismo; la nota que sobra sigue con la vocal.
  expect(spread([0, 4, 4, 8, 12], 'hola sol')).toEqual(['ho', '-la', '-la', 'sol', '-o']);
  expect(spread([8, 0], 'uno dos tres')).toEqual(['-no', 'u']);
  expect(spread([0], '  ')).toEqual([undefined]);
  expect(joinText([{ start: 4, text: '-la' }, { start: 0, text: 'ho' }, { start: 0, text: 'ho' }, { start: 8, text: 'sol' }, { start: 9 }])).toBe('hola sol');
});

test('la tabla lleva cada sílaba en su hueco, y lo ilegible canta como una nota sin letra', () => {
  const table = wordTable(['', 'sol', '¿?']);
  const at = (i: number) => [...table.subarray(i * SLOT + 1, i * SLOT + 1 + table[i * SLOT])].map((p) => PHONEMES[p]).join(' ');
  expect([at(0), at(1), at(2)]).toEqual(['l a', 's o l', 'l a']);
  expect(table.length).toBe(MAX_WORDS * SLOT);
  // Más de las que caben no se sale.
  expect(() => wordTable(Array.from({ length: MAX_WORDS + 50 }, () => 'constreñimientos'))).not.toThrow();
});

test('los fonemas son los mismos que en el motor, y en su orden', () => {
  const rust = readFileSync('crates/dsp/src/voice.rs', 'utf8');
  const rows = /const PHONEMES: \[Phoneme; (\d+)\] = \[\n([\s\S]*?)\n\];/.exec(rust)!;
  expect(Number(rows[1])).toBe(PHONEMES.length);
  const names = rows[2].split('\n').map((r) => r.split('// ')[1].split(':')[0]);
  const said: Record<string, string> = { silencio: '', 'y, ll': 'y', j: 'j', 's con voz': 'zz', 'vocal neutra': 'ə', 'e abierta': 'ɛ', 'o abierta': 'ɔ' };
  expect(names.map((n) => said[n] ?? n)).toEqual(PHONEMES.map((p, i) => (i === 25 ? 'j' : p)));
});
