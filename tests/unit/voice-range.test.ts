import { expect, test } from 'vitest';
import { defaultProject, type PackedNote } from '../../src/core/project-state.ts';
import { fitVoice, guessMelody, RangeFinder, readVoice, songMelody } from '../../src/core/voice-range.ts';

const line = (...notes: number[]) => notes.map((note) => ({ note, length: 4 }));
const n = (start: number, note: number, length = 4): PackedNote => [start, length, note, 0, 0.8, 0];

test('la canción alta baja lo justo para que quepa', () => {
  const voice = { low: 53, high: 72 };
  expect(fitVoice(line(60, 67, 72), voice)).toEqual({ by: 0, octave: 0, outside: 0 });
  expect(fitVoice(line(60, 67, 75), voice)).toEqual({ by: -3, octave: 0, outside: 0 });
  expect(fitVoice(line(50, 60, 65), voice)).toEqual({ by: 3, octave: 0, outside: 0 });
  expect(fitVoice([], voice)).toBeUndefined();
});

test('una voz grave canta la melodía de una aguda una octava más abajo, sin cambiar el tono si cabe', () => {
  expect(fitVoice(line(60, 69, 75), { low: 45, high: 64 })).toEqual({ by: 0, octave: -1, outside: 0 });
  expect(fitVoice(line(60, 69, 79), { low: 45, high: 64 })).toEqual({ by: -3, octave: -1, outside: 0 });
});

test('si no cabe entera, se sale lo menos posible, y dice cuánto', () => {
  // Dos octavas en una voz de una: casi todo el tiempo está en el medio.
  const fit = fitVoice([{ note: 60, length: 1 }, { note: 72, length: 14 }, { note: 84, length: 1 }], { low: 66, high: 78 })!;
  expect(fit).toEqual({ by: 0, octave: 0, outside: 2 / 16 });
});

test('la melodía es la del playlist, la nota de arriba de cada acorde, y se adivina qué canal la canta', () => {
  const state = defaultProject();
  const [a, b, c] = state.channels;
  a.name = 'Bajo';
  b.name = 'Piano';
  c.name = 'Kick';
  state.patterns = [{ ...state.patterns[0], notes: { [a.id]: [n(0, 40)], [b.id]: [n(0, 60), n(0, 64), n(4, 62, 0)], [c.id]: [n(0, 90)] } },
    { ...state.patterns[0], id: 2, notes: { [b.id]: [n(0, 80)] } }];
  state.clips = [];
  expect(songMelody(state, b.id).map((x) => [x.note, x.length])).toEqual([[64, 4], [62, 1], [80, 4]]);
  // El segundo no está en la canción.
  state.clips = [{ pattern: state.patterns[0].id, track: 0, start: 0, length: 16 } as never];
  expect(songMelody(state, b.id).map((x) => x.note)).toEqual([64, 62]);
  // La batería no canta.
  expect(guessMelody(state)).toBe(b.id);
  a.name = 'Voz grave';
  expect(guessMelody(state)).toBe(a.id);
  expect(guessMelody({ ...state, patterns: [] })).toBeUndefined();
});

test('midiendo la voz cuentan las notas mantenidas, y no lo que se oye de paso', () => {
  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
  const finder = new RangeFinder();
  let time = 0;
  const sing = (note: number | undefined, seconds: number) => {
    for (const end = time + seconds; time < end - 1e-9; time += 0.02) finder.hear(note === undefined ? undefined : hz(note + 0.2 * Math.sin(time * 30)), time);
  };
  expect(finder.range).toBeUndefined();
  sing(55, 1);
  sing(undefined, 0.5);
  sing(40, 0.1);
  for (let note = 55; note < 74; note++) sing(note, 0.05);
  sing(74, 1);
  sing(90, 0.1);
  expect(finder.range).toEqual({ low: 55, high: 74 });
});

test('lo que alcanza una voz se lee con cuidado', () => {
  expect(readVoice({ low: 50, high: 70 })).toEqual({ low: 50, high: 70 });
  for (const bad of [undefined, null, 3, {}, { low: 70, high: 50 }, { low: 1, high: 60 }, { low: 50.5, high: 60 }]) expect(readVoice(bad)).toBeUndefined();
});
