import { expect, test } from 'vitest';
import { chordNotes, chordsIn, fitToChords, inChord, parseChord, progression, transposeChord } from '../../src/core/chords.ts';
import { loopRegion, nextMarker, readMarkers, type Marker } from '../../src/core/markers.ts';

const chord = (step: number, name: string): Marker => ({ step, kind: 'chord', name });

test('lee los acordes como se escriben', () => {
  expect(parseChord('Am7')).toEqual({ root: 9, intervals: [0, 3, 7, 10] });
  expect(parseChord('F#')).toEqual({ root: 6, intervals: [0, 4, 7] });
  expect(parseChord('Bbmaj7')).toEqual({ root: 10, intervals: [0, 4, 7, 11] });
  expect(parseChord(' dmin ')).toEqual({ root: 2, intervals: [0, 3, 7] });
  expect(parseChord('E#')?.root).toBe(5);
  expect(['H', '', 'Cwhat', '7'].map(parseChord)).toEqual([undefined, undefined, undefined, undefined]);
});

test('las progresiones salen en su tónica', () => {
  expect(progression('pop', 0)).toEqual(['C', 'G', 'Am', 'F']);
  expect(progression('pop', 9)).toEqual(['A', 'E', 'F#m', 'D']);
  expect(progression('andalusian', 9)).toEqual(['Am', 'G', 'F', 'E']);
});

test('cada acorde manda hasta el siguiente, también si empezó antes', () => {
  const markers = [chord(0, 'C'), { step: 8, kind: 'jump', name: 'A' } as Marker, chord(16, 'Am'), chord(24, '¿?'), chord(32, 'F')];
  expect(chordsIn(markers, 8, 40).map((c) => [c.name, c.start, c.end])).toEqual([['C', 0, 8], ['Am', 8, 24], ['F', 24, 32]]);
  expect(chordsIn(markers, 8, 8)).toEqual([]);
});

test('escritos como notas, se mueven lo menos posible de uno a otro', () => {
  const notes = chordNotes(chordsIn([chord(0, 'C'), chord(16, 'Am'), chord(32, 'F'), chord(48, 'G')], 0, 64));
  const by = [0, 16, 32, 48].map((s) => notes.filter((n) => n.start === s).map((n) => n.note));
  expect(by.map((c) => c.length)).toEqual([3, 3, 3, 3]);
  const middles = by.map((c) => c.reduce((a, b) => a + b, 0) / 3);
  for (let i = 1; i < 4; i++) expect(Math.abs(middles[i] - middles[i - 1])).toBeLessThanOrEqual(3);
  expect(notes.every((n) => n.length === 16 && n.note >= 48 && n.note <= 79)).toBe(true);
});

test('una melodía se ajusta a los acordes en los tiempos, y lo de paso se queda', () => {
  const spans = chordsIn([chord(0, 'C'), chord(16, 'Am')], 0, 32);
  const note = (start: number, note: number, length = 1) => ({ start, length, note, fine: 0, velocity: 0.78, pan: 0 });
  const out = fitToChords([note(0, 62), note(1, 62), note(4, 64), note(16, 67), note(18, 71, 4), note(40, 61)], spans).map((n) => n.note);
  // El Re, al Do; de paso, se queda; el Sol, al Mi o al La; el Si, que es largo, al Do; y donde no hay acorde, nada.
  expect([out[0], out[1], out[2], out[4], out[5]]).toEqual([60, 62, 64, 72, 61]);
  expect(inChord(spans[1], out[3])).toBe(true);
});

test('un acorde no corta un bucle ni es un sitio al que saltar, y se guarda con su nombre', () => {
  const markers: Marker[] = [{ step: 0, kind: 'loop', name: '' }, chord(16, 'Am'), { step: 32, kind: 'jump', name: '' }];
  expect(loopRegion(markers, 0, 64)).toEqual([0, 32]);
  expect(nextMarker(markers, 0, 1)?.step).toBe(32);
  expect(readMarkers(JSON.parse(JSON.stringify(markers)))).toEqual(markers);
});

test('un acorde subido de tono conserva su clase', () => {
  expect(['Am7', 'Bb', 'F#m', 'raro'].map((c) => transposeChord(c, 3))).toEqual(['Cm7', 'C#', 'Am', 'raro']);
  expect(transposeChord('C', -1)).toBe('B');
});
