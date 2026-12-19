import { expect, test } from 'vitest';
import { Song, type Player } from '../../src/core/song.ts';
import { stepNote } from '../../src/core/notes.ts';
import { eventsIn, STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';

function player(): Player & { sequence: Sequence; on(...steps: number[]): void } {
  return {
    notes: [],
    length: 16,
    sequence: { events: new Float64Array(), length: 0, offset: 0 },
    onNotesChange: () => {},
    showNotes(notes) { this.notes = notes; },
    setSequence(sequence) { this.sequence = sequence; },
    on(...steps) {
      this.notes.push(...steps.map(stepNote));
      this.onNotesChange();
    },
  };
}

/** Pasos que tocará el canal, y lo que dura la vuelta. */
const heard = (p: { sequence: Sequence }) =>
  [[...p.sequence.events].filter((_, i) => i % STRIDE === 0), p.sequence.length];

function song() {
  const s = new Song();
  const [kick, hat] = [player(), player()];
  s.addChannel(kick);
  s.addChannel(hat);
  return { s, kick, hat };
}

test('cada patrón tiene sus pasos, y suena el elegido', () => {
  const { s, kick, hat } = song();
  kick.on(0, 4);
  hat.on(20);
  expect([heard(kick), heard(hat)]).toEqual([[[0, 4], 32], [[20], 32]]);
  const [first] = s.patterns;
  s.select(s.addPattern());
  expect([heard(kick), heard(hat)]).toEqual([[[], 16], [[], 16]]);
  kick.on(8);
  s.select(first);
  expect(heard(kick)).toEqual([[0, 4], 32]);
  expect(kick.notes.map((n) => n.start)).toEqual([0, 4]);
  expect(s.patterns.map((p) => p.id)).toEqual([1, 2]);
});

test('el modo canción junta los clips de cada patrón en su sitio', () => {
  const { s, kick, hat } = song();
  kick.on(0);
  const [a] = s.patterns;
  const b = s.addPattern();
  s.select(b);
  hat.on(2);
  s.place(a, 0, 0);
  s.place(b, 1, 16);
  s.place(a, 0, 36);
  s.mode = 'song';
  // La canción acaba en el compás donde termina el último clip.
  expect([heard(kick), heard(hat)]).toEqual([[[0, 36], 64], [[18], 64]]);
  // Editar un patrón se oye en todos sus clips.
  s.select(a);
  kick.on(8);
  expect(heard(kick)).toEqual([[0, 8, 36, 44], 64]);
  s.mode = 'pattern';
  expect(heard(kick)).toEqual([[0, 8], 16]);
});

test('clips recortados, encima uno de otro y en pistas apagadas', () => {
  const { s, kick } = song();
  kick.on(0, 8);
  const [a] = s.patterns;
  const clip = s.place(a, 0, 0);
  s.mode = 'song';
  s.change(clip, { length: 4 });
  expect(heard(kick)).toEqual([[0], 16]);
  const other = s.place(a, 1, 0);
  // Dos clips a la vez son dos golpes.
  expect(heard(kick)).toEqual([[0, 0, 8], 16]);
  s.toggleTrack(1);
  expect(heard(kick)).toEqual([[0], 16]);
  s.toggleTrack(1);
  s.removeClip(clip);
  s.change(other, { start: 20, track: 3 });
  expect(heard(kick)).toEqual([[20, 28], 48]);
});

test('clonar y eliminar patrones; siempre queda uno', () => {
  const { s, kick } = song();
  kick.on(3);
  const [a] = s.patterns;
  const copy = s.clonePattern(a);
  s.select(copy);
  kick.on(5);
  expect(heard(kick)).toEqual([[3, 5], 16]);
  s.place(copy, 0, 0);
  s.removePattern(copy);
  expect(s.clips).toEqual([]);
  expect([s.current, heard(kick)]).toEqual([a, [[3], 16]]);
  s.removePattern(a);
  expect(s.patterns).toEqual([a]);
});

test('si la duración cambia mientras suena, no salta a otro compás', () => {
  const { s, kick } = song();
  kick.on(0);
  // Segunda vuelta de un compás: paso 4 del patrón.
  s.position = () => 20;
  expect(s.indexAt(20)).toBe(4);
  kick.on(40);
  expect(kick.sequence).toMatchObject({ offset: 16 });
  expect([s.length, s.indexAt(20), s.indexAt(56)]).toEqual([48, 4, 40]);
  s.rewind();
  expect(kick.sequence.offset).toBe(0);
});

test('un canal eliminado deja de contar en la duración', () => {
  const { s, kick, hat } = song();
  kick.on(0);
  hat.on(100);
  expect(s.length).toBe(112);
  s.removeChannel(hat);
  expect(heard(kick)).toEqual([[0], 16]);
});

test('un clip recortado corta la nota que lo cruza, y cada nota lleva sus valores', () => {
  const { s, kick } = song();
  kick.notes.push({ start: 2, length: 8, note: 64, fine: 50, velocity: 0.39, pan: 0.5 });
  kick.onNotesChange();
  s.place(s.current, 0, 16);
  s.change(s.clips[0], { length: 6 });
  s.mode = 'song';
  expect([...kick.sequence.events]).toEqual([18, 4, 64.5, 0.5, 0.5]);
  // El clon tiene sus propias notas.
  const copy = s.clonePattern(s.current);
  copy.notes.get(kick)![0].note = 40;
  expect(kick.notes[0].note).toBe(64);
});

test('sin repetir, lo que suena es una sola vuelta', () => {
  const { s, kick } = song();
  kick.on(0, 4);
  s.loops = false;
  s.rewind();
  const seen: number[] = [];
  eventsIn(kick.sequence, 0, 5000, (step) => seen.push(step));
  expect(seen).toEqual([0, 4]);
  expect(s.length).toBe(16);
});
