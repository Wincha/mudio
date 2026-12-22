import { expect, test } from 'vitest';
import { NoteRecorder } from '../../src/core/recorder.ts';
import { DEFAULT_VELOCITY, stepNote, type PatternNote } from '../../src/core/notes.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';
import { Transport } from '../../src/core/transport.ts';
import { audibleTime } from '../../src/core/live-clock.ts';

/** Graba en una vuelta de `length` pasos, que empezó en el 0. */
function take(length: number, snap = 0, from = 0) {
  const added: PatternNote[] = [];
  const recorder = new NoteRecorder<string>({ from, snap, index: (step) => ((step % length) + length) % length, length: () => length, add: (_, note) => added.push(note) });
  const brief = () => added.map((n) => [n.note, Math.round(n.start * 100) / 100, Math.round(n.length * 100) / 100]);
  return { recorder, added, brief };
}

test('lo tocado queda en su sitio, con su duración y su fuerza', () => {
  const { recorder, added, brief } = take(16);
  recorder.on('a', 60, 0.5, 2.25);
  recorder.on('a', 64, undefined, 3);
  recorder.off('a', 60, 4);
  recorder.off('a', 64, 3.001);
  // Suelta sin pulsar: nada.
  recorder.off('a', 99, 5);
  recorder.tick(6);
  expect(brief()).toEqual([[60, 2.25, 1.75], [64, 3, 0.04]]);
  expect(added.map((n) => n.velocity)).toEqual([0.5, DEFAULT_VELOCITY]);
});

test('una nota no se apunta hasta que ha pasado su sitio, para que no suene dos veces', () => {
  const { recorder, brief } = take(16, 4);
  recorder.on('a', 60, 1, 3.2);
  recorder.off('a', 60, 3.6);
  recorder.tick(3.7);
  expect(brief()).toEqual([]);
  recorder.tick(4.1);
  expect(brief()).toEqual([[60, 4, 0.4]]);
});

test('con ajuste a la rejilla, y en el final de la vuelta', () => {
  const { recorder, brief } = take(16, 1);
  recorder.on('a', 60, 1, 5.4);
  recorder.off('a', 60, 6.9);
  // Casi al acabar: es el primer paso de la siguiente.
  recorder.on('a', 62, 1, 15.8);
  recorder.off('a', 62, 17);
  recorder.tick(15.9);
  expect(brief()).toEqual([[60, 5, 1.5]]);
  recorder.tick(16.1);
  expect(brief()[1]).toEqual([62, 0, 1.2]);
  // Lo que se aguanta más allá del final se corta en él: si no, alargaría el patrón.
  recorder.on('a', 64, 1, 30);
  recorder.off('a', 64, 40);
  recorder.tick(41);
  expect(brief()[2]).toEqual([64, 14, 2]);
});

test('al empezar se perdona adelantarse un poco, y al parar no se pierde lo que está pulsado', () => {
  const { recorder, brief } = take(16, 0, 32);
  recorder.on('a', 50, 1, 29);
  recorder.off('a', 50, 29.5);
  recorder.on('a', 60, 1, 31.6);
  recorder.off('a', 60, 33);
  recorder.on('b', 62, 1, 34);
  recorder.on('b', 62, 1, 35);
  recorder.finish(36);
  // Repetir sin soltar cierra la anterior.
  expect(brief()).toEqual([[60, 0, 1], [62, 2, 1], [62, 3, 1]]);
});

function player(): Player & { sequence: Sequence } {
  return {
    notes: [], length: 16, sequence: { events: new Float64Array(), length: 0, offset: 0 }, onNotesChange: () => {},
    showNotes(notes) { this.notes = notes; },
    setSequence(sequence) { this.sequence = sequence; },
  };
}
const heard = (p: { sequence: Sequence }) => [[...p.sequence.events].filter((_, i) => i % STRIDE === 0), p.sequence.length];

test('al grabar se puede alargar la vuelta, y dejar solo un canal', () => {
  const s = new Song();
  const [a, b] = [player(), player()];
  s.addChannel(a);
  s.addChannel(b);
  for (const c of [a, b]) {
    c.notes.push(stepNote(0));
    c.onNotesChange();
  }
  s.least = 64;
  expect([heard(a), heard(b)]).toEqual([[[0], 64], [[0], 64]]);
  s.alone = a;
  expect([heard(a), heard(b)]).toEqual([[[0], 64], [[], 64]]);
  s.least = 0;
  s.alone = undefined;
  expect([heard(a), heard(b)]).toEqual([[[0], 16], [[0], 16]]);
});

test('en la canción, lo grabado va a un patrón nuevo, en una pista libre y en su compás', () => {
  const s = new Song();
  const a = player();
  s.addChannel(a);
  a.notes.push(stepNote(0));
  a.onNotesChange();
  s.place(s.current, 0, 0);
  s.place(s.current, 1, 600);
  s.mode = 'song';
  const record = s.recordClips();
  const note = { ...stepNote(0), length: 2 };
  record(a, { ...note, start: 37 });
  record(a, { ...note, start: 50 });
  // Antes de donde empezó, en otra pista porque ahí no hay sitio, o a más de lo que cabe en un patrón: otro clip.
  record(a, { ...note, start: 3 });
  record(a, { ...note, start: 580 });
  expect(s.clips.slice(2).map((c) => [c.track, c.start, c.pattern!.notes.get(a)!.map((n) => n.start)]))
    .toEqual([[0, 32, [5, 18]], [1, 0, [3]], [0, 576, [4]]]);
  expect(s.patterns).toHaveLength(4);
  // El que se estaba editando sigue elegido.
  expect(s.current).toBe(s.patterns[0]);
});

test('el transporte puede empezar más tarde, para la cuenta atrás', () => {
  const clock = { currentTime: 10 };
  const t = new Transport(clock, 120);
  t.play(8, 2);
  expect(t.segment!.time).toBeCloseTo(12.03);
  expect(t.positionAt(12.03)).toBeCloseTo(8);
});

test('lo que se oye ahora salió hace un rato: la hora de una tecla se pasa a la del sonido', () => {
  const ctx = { currentTime: 5, outputLatency: 0.05, getOutputTimestamp: () => ({ contextTime: 4.9, performanceTime: 1000 }) };
  expect(audibleTime(ctx, 1020, 1030)).toBeCloseTo(4.92);
  // Recién arrancado, o si el navegador no lo sabe, se calcula con el retardo.
  expect(audibleTime({ ...ctx, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }, 1020, 1030)).toBeCloseTo(4.94);
  expect(audibleTime({ currentTime: 5 }, 1030, 1030)).toBeCloseTo(5);
});
