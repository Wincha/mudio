import { describe, expect, it } from 'vitest';
import { arpeggiate, chop, chord, CHORDS, duplicate, flam, flip, glue, legato, quantize, strum, unoverlap } from '../../src/core/note-tools.ts';
import type { PatternNote } from '../../src/core/notes.ts';

const n = (start: number, note = 60, length = 1): PatternNote => ({ start, length, note, fine: 0, velocity: 0.5, pan: 0.2 });
const starts = (all: PatternNote[]) => all.map((x) => x.start);

describe('herramientas del piano roll', () => {
  it('cuantizar lleva cada inicio a la rejilla, sin tocar la duración', () => {
    const notes = [n(0.3), n(1.6, 62, 2), n(3.49)];
    quantize(notes, 1);
    expect(starts(notes)).toEqual([0, 2, 3]);
    expect(notes[1].length).toBe(2);
    const quarter = [n(0.3)];
    quantize(quarter, 0.25);
    expect(quarter[0].start).toBe(0.25);
  });

  it('legato alarga cada nota hasta la siguiente; las de un acorde, juntas; la última se queda', () => {
    const notes = [n(0, 60), n(0, 64), n(2, 62), n(6, 65, 1)];
    legato(notes);
    expect(notes.map((x) => x.length)).toEqual([2, 2, 4, 1]);
  });

  it('trocear parte cada nota en trozos de ese tamaño, con lo que sobra más corto; un paso del rack se queda', () => {
    // Un paso del rack cuenta como uno: más fino que eso, se parte.
    expect(chop([n(4, 62, 0)], 0.5).map((x) => [x.start, x.length])).toEqual([[4, 0.5], [4.5, 0.5]]);
    const out = chop([n(0, 60, 2.5), n(4, 62, 0)], 1);
    expect(out.map((x) => [x.start, x.length, x.note])).toEqual([[0, 1, 60], [1, 1, 60], [2, 0.5, 60], [4, 0, 62]]);
    expect(out[1]).toMatchObject({ velocity: 0.5, pan: 0.2 });
  });

  it('rasguear retrasa cada nota de un acorde un poco más, hacia arriba o hacia abajo', () => {
    const up = [n(0, 64), n(0, 60), n(0, 67), n(4, 60)];
    strum(up, 0.25, 'up');
    expect(starts(up)).toEqual([0.25, 0, 0.5, 4]);
    const down = [n(0, 64), n(0, 60), n(0, 67)];
    strum(down, 0.25, 'down');
    expect(starts(down)).toEqual([0.25, 0.5, 0]);
  });

  it('voltear invierte el orden en el tiempo o las alturas, dentro de lo elegido', () => {
    const time = [n(0, 60, 1), n(2, 62, 2)];
    flip(time, 'time');
    expect(time.map((x) => [x.start, x.note])).toEqual([[3, 60], [0, 62]]);
    const pitch = [n(0, 60), n(1, 64), n(2, 67)];
    flip(pitch, 'pitch');
    expect(pitch.map((x) => x.note)).toEqual([67, 63, 60]);
  });

  it('un acorde añade sus notas encima de cada una, con su duración y su fuerza; fuera del teclado, no', () => {
    const added = chord([n(0, 60, 2)], CHORDS.major);
    expect(added.map((x) => [x.start, x.note, x.length, x.velocity])).toEqual([[0, 64, 2, 0.5], [0, 67, 2, 0.5]]);
    expect(chord([n(0, 125)], CHORDS.major).map((x) => x.note)).toEqual([]);
    expect(chord([n(0, 120)], CHORDS.major).map((x) => x.note)).toEqual([124, 127]);
  });

  it('quitar solapes acorta cada nota hasta la siguiente de su tecla, y quita las repetidas', () => {
    const [a, b, c, twin, step] = [n(0, 60, 4), n(2, 60, 4), n(1, 62, 8), n(2, 60, 1), n(5, 60, 0)];
    const notes = [a, b, c, twin, step];
    expect(unoverlap(notes)).toEqual([twin]);
    expect([a, b, c, step].map((x) => x.length)).toEqual([2, 3, 8, 0]);
  });

  it('pegar junta en una las notas de la misma tecla que se tocan', () => {
    const [a, b, c, d, e] = [n(0, 60, 2), n(2, 60, 1), n(3, 60, 1), n(5, 60, 1), n(2, 64, 1)];
    expect(glue([d, c, a, e, b])).toEqual([b, c]);
    expect([a.length, d.length, e.length]).toEqual([4, 1, 1]);
    // Un paso del rack no se pega.
    expect(glue([n(0, 60, 0), n(0, 60, 1)])).toEqual([]);
  });

  it('duplicar pone una copia justo detrás, a la rejilla', () => {
    // De 1 a 5: cuatro pasos.
    expect(duplicate([n(1, 60, 2), n(4, 62, 1)], 4).map((x) => [x.start, x.note])).toEqual([[5, 60], [8, 62]]);
    expect(duplicate([n(0, 60, 1.5)], 1).map((x) => x.start)).toEqual([2]);
    expect(duplicate([n(0, 60, 1.5)], 0).map((x) => x.start)).toEqual([1.5]);
    // Un paso del rack ocupa uno.
    expect(duplicate([n(3, 60, 0)], 1).map((x) => x.start)).toEqual([4]);
    expect(duplicate([], 4)).toEqual([]);
  });

  it('flam pone delante de cada nota otra más floja, un poco antes', () => {
    expect(flam([n(1, 60, 2), n(0, 62, 1)], 0.25).map((x) => [x.start, x.note, x.length, x.velocity])).toEqual([[0.75, 60, 0.25, 0.25]]);
  });

  it('arpegiar toca cada acorde nota a nota, a la rejilla, mientras dura', () => {
    const chordNotes = [n(0, 60, 2), n(0, 64, 2), n(0, 67, 2)];
    expect(arpeggiate(chordNotes, 0.5, 'up').map((x) => [x.start, x.note, x.length, x.velocity])).toEqual([[0, 60, 0.5, 0.5], [0.5, 64, 0.5, 0.5], [1, 67, 0.5, 0.5], [1.5, 60, 0.5, 0.5]]);
    expect(arpeggiate(chordNotes, 1, 'down').map((x) => x.note)).toEqual([67, 64]);
  });
});

it('las que deslizan caen dentro de otras: ni las acortan, ni se juntan con ellas', () => {
  const own = (start: number, length: number, note: number, slide = false): PatternNote => ({ start, length, note, fine: 0, velocity: 0.78, pan: 0, ...(slide && { slide }) });
  const notes = [own(0, 2, 60), own(1, 1, 60, true), own(4, 2, 62)];
  legato(notes);
  expect(notes.map((n) => n.length)).toEqual([4, 1, 2]);
  expect(unoverlap(notes)).toEqual([]);
  expect(notes[0].length).toBe(4);
  expect(glue([own(0, 1, 60), own(1, 1, 60, true)])).toEqual([]);
});
