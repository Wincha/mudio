import { expect, test } from 'vitest';
import type { LyricLine } from '../../src/core/lyrics.ts';
import type { Marker } from '../../src/core/markers.ts';
import { chordPro, sheetText, songSheet, transposeSheet } from '../../src/core/song-sheet.ts';

const chord = (step: number, name: string): Marker => ({ step, kind: 'chord', name });
const jump = (step: number, name: string): Marker => ({ step, kind: 'jump', name });
const same = (name: string) => name;

test('cada acorde, encima de la palabra que se canta cuando entra', () => {
  const lines: LyricLine[] = [
    // Con sus palabras marcadas: «cae» en el 24.
    { step: 16, text: 'La lluvia cae despacio', words: [16, 18, 24, 28] },
    { step: 32, text: 'y yo sin ti' },
  ];
  const parts = songSheet(lines, [chord(16, 'Am'), chord(24, 'F'), chord(32, 'C')], 64);
  expect(sheetText(parts, [], same)).toBe([
    'Am        F',
    'La lluvia cae despacio',
    'C',
    'y yo sin ti',
    ''].join('\n'));
  expect(chordPro(parts)).toBe(['[Am]La lluvia [F]cae despacio', '[C]y yo sin ti', ''].join('\n'));
});

test('si el acorde entra justo antes de cantar, es de esa línea; dos seguidos en la misma palabra no se pisan', () => {
  const parts = songSheet([{ step: 18, text: 'Eh oh' }], [chord(16, 'Am'), chord(18, 'Dm7')], 32);
  expect(sheetText(parts, [], same)).toBe('Am Dm7\nEh oh\n');
  // Al acabarse la palabra, detrás de ella.
  expect(chordPro(songSheet([{ step: 0, text: 'Oooh' }], [chord(0, 'C'), chord(28, 'G')], 32))).toBe('[C]Oooh [G]\n');
  // La palabra se corre si hace falta sitio, nunca el acorde.
  const tight = songSheet([{ step: 0, text: 'a b c', words: [0, 4, 8] }], [chord(0, 'C#m7'), chord(4, 'F#'), chord(8, 'B')], 16);
  expect(sheetText(tight, [], same)).toBe('C#m7 F# B\na    b  c\n');
});

test('donde no se canta, los compases, de cuatro en cuatro; lo que sobra tras una línea, detrás de ella', () => {
  const chords = [chord(0, 'Am'), chord(16, 'F'), chord(24, 'G'), chord(48, 'C'), chord(64, 'Am'), chord(100, 'E7')];
  const parts = songSheet([{ step: 64, text: 'Hola' }, { step: 112, text: 'Adiós' }], chords, 128);
  expect(sheetText(parts, [], same)).toBe([
    '| Am | F G | % | C |',
    'Am    E7',
    'Hola',
    'Adiós',
    ''].join('\n'));
  // Sin letra, la canción entera; pasado el último acorde, solo se acaba el renglón.
  const chart = songSheet([], [...[0, 1, 2, 3, 4].map((i) => chord(i * 16, 'CDEFG'[i])), { step: 32, kind: 'meter', name: '', beats: 3, unit: 4 }], 1600);
  expect(sheetText(chart, [], same)).toBe(['| C | D | E | F |', '| G | % | % | % |', ''].join('\n'));
});

test('las partes son los marcadores con nombre, y las estrofas se separan como en la letra', () => {
  const lines: LyricLine[] = [{ step: 32, text: 'Uno' }, { text: '' }, { step: 64, text: 'Dos' }, { step: 96, text: 'Tres' }];
  const markers = [jump(0, 'Intro'), chord(0, 'C'), jump(32, 'Estrofa'), jump(48, ''), jump(98, 'Estribillo'), chord(96, 'G')];
  const parts = songSheet(lines, markers, 128);
  expect(sheetText(parts, ['Mi canción', '120 BPM'], same)).toBe([
    'Mi canción', '120 BPM', '',
    '[Intro]', '| C | % |', '',
    '[Estrofa]', 'Uno', '', 'Dos', '',
    '[Estribillo]', 'G', 'Tres', ''].join('\n'));
  expect(chordPro(parts, { title: 'Mi canción', author: 'Yo', bpm: 120, capo: 2 })).toBe([
    '{title: Mi canción}', '{artist: Yo}', '{tempo: 120}', '{capo: 2}', '',
    '{comment: Intro}', '[C]', '', '{comment: Estrofa}', 'Uno', '', 'Dos', '', '{comment: Estribillo}', '[G]Tres', ''].join('\n'));
});

test('la letra sin colocar va después, y transportar mueve todos los acordes', () => {
  const parts = songSheet([{ text: 'Sin sitio' }, { text: '' }, { text: 'todavía' }], [chord(0, 'Am'), chord(16, 'Bbmaj7')], 32);
  expect(sheetText(parts, [], same)).toBe(['| Am | Bbmaj7 |', '', 'Sin sitio', '', 'todavía', ''].join('\n'));
  expect(sheetText(transposeSheet(parts, 2), [], same)).toMatch(/^\| Bm \| Cmaj7 \|/);
  expect(sheetText(transposeSheet(parts, 0), [], same)).toMatch(/Bbmaj7/);
  expect(songSheet([], [], 64)).toEqual([]);
  // El nombre de cada uno lo pone quien lo enseña.
  expect(sheetText(parts, [], (n) => n.replace('Am', 'Lam'))).toMatch(/^\| Lam/);
});
