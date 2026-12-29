import { expect, test } from 'vitest';
import { formatLrc, lyricsAt, lyricsOf, lyricsOnNotes, mark, mergeText, parseLrc, readLyrics, shiftLyrics, unmark, type LyricLine } from '../../src/core/lyrics.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { describeChange } from '../../src/core/change-names.ts';

// A 150 BPM, un paso son 0,1 s.
const stepOf = (s: number) => s * 10;
const secondsOf = (step: number) => step / 10;

test('lee un .lrc: etiquetas, desfase, varias marcas por línea, y palabra a palabra', () => {
  const { lines, title, author } = parseLrc([
    '\ufeff[ti:Mi canción]', '[ar: Yo]', '[offset:+500]', '[00:02.50]Hola mundo', '[01:00.5][00:10.00]Estribillo', '',
    '[00:20]<00:20.00>Una <00:21.00>dos <00:22.00>tres', '[00:30.00]',
  ].join('\r\n'), stepOf);
  expect([title, author]).toEqual(['Mi canción', 'Yo']);
  // Un desfase positivo adelanta la letra.
  expect(lines).toEqual([
    { step: 20, text: 'Hola mundo' }, { step: 95, text: 'Estribillo' },
    { step: 195, text: 'Una dos tres', words: [195, 205, 215] }, { step: 295, text: '' }, { step: 600, text: 'Estribillo' },
  ]);
});

test('un texto sin marcas también vale: líneas por colocar', () => {
  expect(parseLrc('Una\n\n  Dos  \n', stepOf).lines).toEqual([{ text: 'Una' }, { text: '' }, { text: 'Dos' }]);
});

test('lo que se escribe en un .lrc se vuelve a leer igual', () => {
  const lines: LyricLine[] = [{ step: 20, text: 'Hola mundo' }, { step: 625, text: 'Una dos', words: [625, 630] }, { text: 'Sin colocar' }, { step: 700, text: '' }];
  const lrc = formatLrc(lines, secondsOf, { title: 'T', author: 'A' });
  expect(lrc).toContain('[01:02.50]<01:02.50>Una <01:03.00>dos');
  expect(parseLrc(lrc, stepOf)).toEqual({ lines: lines.filter((l) => l.step !== undefined), title: 'T', author: 'A' });
});

test('qué línea toca, cuánto se ha cantado y cuál viene', () => {
  const lines: LyricLine[] = [{ step: 16, text: 'aa bb' }, { step: 32, text: 'cc dd', words: [32, 40] }, { step: 48, text: '' }, { step: 64, text: 'fin' }, { text: 'suelta' }];
  expect(lyricsAt(lines, 4)).toEqual({ now: undefined, sung: 0, next: lines[0], wait: 12 });
  // Sin palabras, avanza por igual hasta la siguiente.
  expect(lyricsAt(lines, 24)).toMatchObject({ now: lines[0], sung: 0.5, next: lines[1] });
  // Con palabras: a la mitad de la primera (y su espacio), y a la mitad de la segunda.
  expect(lyricsAt(lines, 36).sung).toBeCloseTo(1.5 / 5);
  expect(lyricsAt(lines, 44).sung).toBeCloseTo(4 / 5);
  // Una línea vacía borra.
  expect(lyricsAt(lines, 50)).toEqual({ now: undefined, sung: 0, next: lines[3], wait: 14 });
  // La última no se eterniza: dos compases y se va.
  expect(lyricsAt(lines, 80)).toMatchObject({ now: lines[3], sung: 0.5, next: undefined });
  expect(lyricsAt(lines, 97).now).toBeUndefined();
});

test('al cambiar el texto, cada línea conserva su sitio', () => {
  const lines: LyricLine[] = [{ step: 0, text: 'uno' }, { step: 16, text: 'dos tres', words: [16, 20] }, { step: 32, text: 'cuatro' }];
  expect(mergeText(lines, 'uno\nnueva\ndos tres\ncuatro')).toEqual([lines[0], { text: 'nueva' }, lines[1], lines[2]]);
  expect(mergeText(lines, 'uno\ncuatro')).toEqual([lines[0], lines[2]]);
  // Corregir una palabra no pierde las marcas; añadir otra, solo las de palabras.
  expect(mergeText(lines, 'uno\ndos trez\ncuatro')[1]).toEqual({ step: 16, text: 'dos trez', words: [16, 20] });
  expect(mergeText(lines, 'uno\ndos tres más\ncuatro')[1]).toEqual({ step: 16, text: 'dos tres más' });
});

test('marcar va línea a línea o palabra a palabra, y dice por dónde sigue', () => {
  let lines: LyricLine[] = [{ text: 'uno dos' }, { text: '' }, { text: 'tres' }];
  let at = { line: 0, word: 0 };
  // Las vacías sin colocar son separaciones de estrofa: se saltan.
  ({ lines, at } = mark(lines, at, 10, false));
  expect([lines[0], at]).toEqual([{ step: 10, text: 'uno dos' }, { line: 2, word: 0 }]);
  ({ lines, at } = mark(lines, { line: 0, word: 0 }, 12, true));
  expect([lines[0], at]).toEqual([{ step: 12, text: 'uno dos' }, { line: 0, word: 1 }]);
  ({ lines, at } = mark(lines, at, 15, true));
  expect([lines[0], at]).toEqual([{ step: 12, text: 'uno dos', words: [12, 15] }, { line: 2, word: 0 }]);
  ({ lines, at } = mark(lines, at, 20, false));
  expect(at.line).toBe(3);
  expect(mark(lines, at, 30, false).lines).toEqual(lines);
  expect(unmark(lines, 0)[0]).toEqual({ text: 'uno dos' });
});

test('la letra se guarda con el proyecto, y lo raro se descarta', () => {
  expect(readLyrics([{ step: 4, text: 'a b', words: [4, 6] }, { step: -3, text: 'c' }, { text: 7 }, { step: 1, text: 'd', words: [1, 2, 3] }, null]))
    .toEqual([{ step: 4, text: 'a b', words: [4, 6] }, { text: 'c' }, { step: 1, text: 'd' }]);
  const before = defaultProject();
  const after = { ...before, lyrics: [{ step: 4, text: 'a' }] };
  expect(readProject(JSON.parse(JSON.stringify(after))).lyrics).toEqual(after.lyrics);
  expect(readProject(JSON.parse(JSON.stringify(before))).lyrics).toBeUndefined();
  expect(describeChange(before, after)).toEqual({ kind: 'lyrics' });
});

test('al meter o quitar tiempo, la letra se mueve con la canción', () => {
  const lines = [{ text: 'a', step: 0 }, { text: 'b c', step: 14, words: [14, 18] }, { text: 'd', step: 40 }, { text: 'suelta' }];
  expect(shiftLyrics(lines, 16, 16)).toEqual([{ text: 'a', step: 0 }, { text: 'b c', step: 14, words: [14, 34] }, { text: 'd', step: 56 }, { text: 'suelta' }]);
  // Lo de dentro se va; una palabra que caía ahí, a donde se corta.
  expect(shiftLyrics(lines, 16, -16)).toEqual([{ text: 'a', step: 0 }, { text: 'b c', step: 14, words: [14, 16] }, { text: 'd', step: 24 }, { text: 'suelta' }]);
  expect(shiftLyrics(lines, 0, -16).map((l) => l.text)).toEqual(['d', 'suelta']);
});

test('la letra de un canal de voz sirve de letra de la canción: cada palabra, donde se canta', () => {
  const notes = [0, 2, 4, 8, 10, 12, 14, 16].map((start) => ({ start }));
  const words = 'Hola - sol,\nque vienes ya mismo';
  // Dos veces en la canción, y la segunda empieza a medias.
  expect(lyricsOf(words, [...notes, { start: 0 }], 'es', [{ at: 32, from: 0, to: 32 }, { at: 60, from: 4, to: 14 }])).toEqual([
    { step: 32, text: 'Hola sol,', words: [32, 40] }, { step: 42, text: 'que vienes ya', words: [42, 44, 48] },
    { step: 70, text: 'que vienes ya', words: [70, 72, 76] },
  ]);
  // Sin renglones, de ocho en ocho palabras.
  const long = lyricsOf(Array(10).fill('sol').join(' '), Array.from({ length: 10 }, (_, start) => ({ start })), 'es', [{ at: 0, from: 0, to: 16 }]);
  expect(long.map((l) => [l.step, l.words!.length])).toEqual([[0, 8], [8, 2]]);
});

test('la letra, en las notas que la cantan: con sus signos, sosteniendo lo que sobra y juntando lo que no cabe', () => {
  const on = (starts: number[], lines: LyricLine[]) => lyricsOnNotes(lines, starts.map((start) => ({ start })), 'es');
  expect(on([0, 2, 4, 8, 12], [{ step: 0, text: '¡Hola, sol!' }])).toEqual(['¡Ho', '-la,', 'sol!', undefined, undefined]);
  // Marcada un poco tarde, y la siguiente línea en lo suyo.
  expect(on([0, 4, 16, 20], [{ step: 0.6, text: 'Luna' }, { step: 16.4, text: 'mira' }])).toEqual(['Lu', '-na', 'mi', '-ra']);
  // Faltan notas: la última se lleva el resto.
  expect(on([0, 4], [{ step: 0, text: 'la casa de papel' }])).toEqual(['la', 'casa de papel']);
  // Con las palabras marcadas, cada una en su sitio.
  expect(on([0, 2, 8, 10], [{ step: 0, words: [0, 8], text: 'sol luna' }])).toEqual(['sol', undefined, 'lu', '-na']);
  // Nada donde no hay letra.
  expect(on([0, 64], [{ step: 64, text: 'sí' }, { text: 'sin sitio' }])).toEqual([undefined, 'sí']);
});
