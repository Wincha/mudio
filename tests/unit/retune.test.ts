import { describe, expect, test } from 'vitest';
import { changesTune, correctAll, joinNotes, moveNotes, MOST_MOVE, nearestIn, notesOf, readTuned, splitNote, type TunedNote } from '../../src/core/retune.ts';
import { trackVoice } from '../../src/core/transcribe.ts';
import { engine } from './engine.ts';

const RATE = 48000;
/** Una voz de prueba: cada nota, con sus armónicos, de un segundo a otro. */
function sung(notes: [pitch: number, start: number, end: number][], seconds: number, vibrato = 0): Float32Array {
  const x = new Float32Array(seconds * RATE);
  for (const [pitch, start, end] of notes) {
    let phase = 0;
    for (let i = Math.round(start * RATE); i < end * RATE; i++) {
      const t = i / RATE - start;
      phase += (2 * Math.PI * 440 * 2 ** ((pitch + vibrato * Math.sin(2 * Math.PI * 5 * t) - 69) / 12)) / RATE;
      const env = Math.min(1, t / 0.01, (end - start - t) / 0.02);
      x[i] = env * (0.3 * Math.sin(phase) + 0.15 * Math.sin(2 * phase) + 0.08 * Math.sin(3 * phase));
    }
  }
  return x;
}
const note = (start: number, end: number, pitch: number, to = pitch, keep = 1): TunedNote => ({ start, end, pitch, to, keep });

const dsp = engine();
const listenNotes = (x: Float32Array, rate: number) => {
  const track = trackVoice(dsp, x, rate);
  return { notes: notesOf(track), contour: track.contour };
};

describe('oír las notas de una voz', () => {
  test('con el tono que tienen de verdad, sin redondear, y dónde suena cada una', () => {
    const { notes, contour } = listenNotes(sung([[57.3, 0.1, 0.6], [59.8, 0.8, 1.4]], 1.6), RATE);
    expect(notes).toHaveLength(2);
    expect(notes[0].pitch).toBeCloseTo(57.3, 1);
    expect(notes[1].pitch).toBeCloseTo(59.8, 1);
    expect(notes[0].start).toBeCloseTo(0.1, 1);
    expect(notes[1].end).toBeCloseTo(1.4, 1);
    // De entrada, cada una se queda donde está.
    for (const n of notes) expect(n).toMatchObject({ to: n.pitch, keep: 1 });
    expect(changesTune(notes)).toBe(false);
    // La curva, una mirada cada centésima: nada en el silencio.
    expect(contour[Math.round(0.35 * 100)]).toBeCloseTo(57.3, 1);
    expect(contour[70]).toBeUndefined();
  });
  test('un vibrato es la misma nota, y el silencio, ninguna', () => {
    const { notes } = listenNotes(sung([[60, 0, 1]], 1, 0.4), RATE);
    expect(notes).toHaveLength(1);
    expect(notes[0].pitch).toBeCloseTo(60, 0);
    expect(listenNotes(new Float32Array(RATE), RATE).notes).toEqual([]);
  });
});

describe('corregir', () => {
  test('la nota más cercana de una escala', () => {
    expect(nearestIn(60.4, 0, 'chromatic')).toBe(60);
    expect(nearestIn(61.2, 0, 'major')).toBe(62);
    expect(nearestIn(60.9, 0, 'major')).toBe(60);
    expect(nearestIn(61.2, 2, 'major')).toBe(61);
    expect(nearestIn(127, 0, 'major')).toBe(127);
    expect(nearestIn(0.2, 1, 'major')).toBe(0);
  });
  test('todas a la escala, del todo o en parte', () => {
    const notes = [note(0, 1, 60.4), note(1, 2, 61.3)];
    expect(correctAll(notes, 0, 'major', 1).map((n) => n.to)).toEqual([60, 62]);
    const half = correctAll(notes, 0, 'major', 0.5);
    expect(half[0].to).toBeCloseTo(60.2);
    expect(half[1].to).toBeCloseTo(61.65);
    expect(correctAll(notes, 0, 'major', 0).map((n) => n.to)).toEqual([60.4, 61.3]);
    // Las que se le digan, y las demás como estaban.
    expect(correctAll(notes, 0, 'major', 1, new Set([1])).map((n) => n.to)).toEqual([60.4, 62]);
  });
  test('moverlas: van a notas enteras y no se alejan de más', () => {
    const notes = [note(0, 1, 60.4), note(1, 2, 64.8, 65)];
    expect(moveNotes(notes, new Set([0]), 2).map((n) => n.to)).toEqual([62, 65]);
    expect(moveNotes(notes, new Set([0, 1]), -1).map((n) => n.to)).toEqual([59, 64]);
    // Con ajuste fino, tal cual.
    expect(moveNotes(notes, new Set([0]), 0.25, true)[0].to).toBeCloseTo(60.65);
    expect(moveNotes(notes, new Set([0]), 99)[0].to).toBeCloseTo(60.4 + MOST_MOVE);
  });
  test('cortar una y juntar dos, con el tono de cada parte', () => {
    const contour = Array.from({ length: 100 }, (_, i) => (i < 50 ? 60 : 62));
    const two = splitNote([note(0, 1, 61, 63, 0.5)], 0, 0.5, contour);
    expect(two).toEqual([note(0, 0.5, 60, 62, 0.5), note(0.5, 1, 62, 64, 0.5)]);
    expect(joinNotes(two, 0, contour)).toEqual([note(0, 1, 61, 63, 0.5)]);
    // Ni trozos de nada ni una que no tiene detrás.
    expect(splitNote(two, 0, 0.01, contour)).toEqual(two);
    expect(joinNotes(two, 1, contour)).toEqual(two);
  });
});

test('lo que venga de un archivo se queda en orden, sin pisarse y dentro de lo que se puede', () => {
  expect(readTuned(undefined)).toBeUndefined();
  expect(readTuned([])).toBeUndefined();
  expect(readTuned('x')).toBeUndefined();
  expect(readTuned([note(1, 2, 60, 62, 0.5), note(0, 1.5, 200, -9, 7), note(3, 3, 60), { start: 'a' }, null, note(5, NaN, 60)])).toEqual([
    note(0, 1, 127, 127 - MOST_MOVE, 1), note(1, 2, 60, 62, 0.5),
  ]);
});
