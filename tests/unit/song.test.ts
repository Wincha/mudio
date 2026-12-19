import { expect, test } from 'vitest';
import { Song, type Player } from '../../src/core/song.ts';
import { MAX_STEPS, type Sequence } from '../../src/core/step-sequencer.ts';

function player(): Player & { sequence: Sequence; on(...steps: number[]): void } {
  return {
    steps: Array<boolean>(MAX_STEPS).fill(false),
    length: 16,
    sequence: { steps: new Uint8Array(), offset: 0 },
    onStepsChange: () => {},
    showSteps(steps) { this.steps = steps; },
    setSequence(sequence) { this.sequence = sequence; },
    on(...steps) {
      for (const s of steps) this.steps[s] = true;
      this.onStepsChange();
    },
  };
}

/** Pasos que tocará el canal, y lo que dura la vuelta. */
const heard = (p: { sequence: Sequence }) =>
  [[...p.sequence.steps].flatMap((n, i) => Array<number>(n).fill(i)), p.sequence.steps.length];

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
  expect(kick.steps[8]).toBe(false);
  expect(s.patterns.map((p) => p.name)).toEqual(['Patrón 1', 'Patrón 2']);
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
