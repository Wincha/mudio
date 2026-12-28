import { afterEach, expect, it } from 'vitest';
import { parseChord } from '../../src/core/chords.ts';
import { chordLabel, exactNote, hertzOf, labelled, letterName, noteName, pitchOf, readChordName, rootNames, showNotes } from '../../src/core/note-name.ts';
import { KICK_PRESETS } from '../../src/core/kick-presets.ts';

it('dice la nota de una frecuencia y lo que se aparta', () => {
  expect([noteName(60), noteName(61), noteName(0)]).toEqual(['C5', 'C#5', 'C0']);
  expect(exactNote(pitchOf(440))).toBe('A5');
  expect(exactNote(pitchOf(41))).toBe('E2 −9');
  expect(exactNote(pitchOf(hertzOf(24)))).toBe('C2');
});

it('los 808 que hacen de bajo están afinados a Do: C5 suena a Do', () => {
  for (const id of ['k808Long', 'k808Trap'] as const) expect(exactNote(pitchOf(KICK_PRESETS.machines[id].freq)), id).toMatch(/^C\d$/);
});

const FACTORY = { names: 'letters', middle: 5, all: false } as const;
afterEach(() => showNotes(FACTORY));

it('con el Do central en otra octava, todas las notas se cuentan desde ahí', () => {
  showNotes({ ...FACTORY, middle: 4 });
  expect([noteName(60), noteName(69), noteName(0)]).toEqual(['C4', 'A4', 'C-1']);
  expect(exactNote(pitchOf(440))).toBe('A4');
  // Lo que lee el asistente no cambia.
  expect(letterName(60)).toBe('C5');
});

it('las notas y los acordes se dicen en Do Re Mi', () => {
  showNotes({ ...FACTORY, names: 'solfege', middle: 4 });
  expect([60, 61, 67, 71].map(noteName)).toEqual(['Do4', 'Do#4', 'Sol4', 'Si4']);
  expect(rootNames()).toHaveLength(12);
  expect(['Am7', 'F#', 'Bbmaj7', 'G'].map(chordLabel)).toEqual(['Lam7', 'Fa#', 'Sibmaj7', 'Sol']);
});

it('un acorde se puede escribir de las dos maneras, y se guarda siempre igual', () => {
  expect(['Lam7', 'do', 'SOL#m', 'Sibmaj7', 'Dom7', 'Am7', 'Dm', 'Fadd9', 'Faug', 'Faadd9', 'Resus4'].map(readChordName)).toEqual(['Am7', 'C', 'G#m', 'Bbmaj7', 'Cm7', 'Am7', 'Dm', 'Fadd9', 'Faug', 'Fadd9', 'Dsus4']);
  for (const name of ['Lam7', 'Sibmaj7', 'Resus4']) expect(parseChord(readChordName(name))).toBeDefined();
});

it('dice qué teclas llevan su nombre', () => {
  expect([60, 61, 62].map(labelled)).toEqual([true, false, false]);
  showNotes({ ...FACTORY, all: true });
  expect([60, 61, 62].map(labelled)).toEqual([true, false, true]);
});
