import { expect, test } from 'vitest';
import { Song, type Player } from '../../src/core/song.ts';
import { stepNote } from '../../src/core/notes.ts';
import { STRIDE } from '../../src/core/step-sequencer.ts';

/** Una canción que cuenta cuántas veces se recalculan las notas y los movimientos. */
function counted() {
  const s = new Song();
  const count = { notes: 0, moves: 0 };
  const channel: Player = { id: 1, notes: [], length: 16, onNotesChange() {}, showNotes(n) { this.notes = n; }, setSequence() { count.notes++; } };
  s.addChannel(channel);
  s.mode = 'song';
  s.place(s.current, 0, 0);
  s.onAutomation = () => { count.moves++; };
  const cost = (work: () => void) => {
    Object.assign(count, { notes: 0, moves: 0 });
    work();
    return [count.notes, count.moves];
  };
  return { s, channel, cost };
}

test('dibujar una curva o coger un mando no recalcula las notas', () => {
  const { s, cost } = counted();
  const { pattern } = s.addCurve('c1.volume', 0.5, '', 0);
  expect(cost(() => s.setCurve(pattern, [[0, 0], [1, 1]]))).toEqual([0, 1]);
  expect(cost(() => s.suspend('c1.volume', true))).toEqual([0, 1]);
  expect(cost(() => s.suspend('c1.volume', false))).toEqual([0, 1]);
});

test('lo que cambia cuándo suenan, sí', () => {
  const { s, cost } = counted();
  for (const id of ['main.swing', 'main.tempo', 'c1.time.shift', 'c1.arp.gate']) {
    const { pattern } = s.addCurve(id, 0.5, '', 0);
    expect(cost(() => s.setCurve(pattern, [[0, 0], [1, 1]])), id).toEqual([1, 1]);
    expect(cost(() => s.suspend(id, true)), id).toEqual([1, 1]);
    s.suspend(id, false);
  }
});

test('compilar rápido da lo mismo: orden, cortes y probabilidad', () => {
  const { s, channel } = counted();
  let events: number[] = [];
  channel.setSequence = (q) => { events = [...q.events]; };
  channel.notes.push({ ...stepNote(8), chance: 0.5 }, { ...stepNote(2), length: 20, fine: 50, pan: 0.5 });
  s.clips[0].length = 12;
  s.place(s.current, 1, 16);
  // Paso, duración, nota, fuerza, panorama y probabilidad.
  expect(events.length).toBe(4 * STRIDE);
  expect([0, 1, 2, 3].map((i) => events.slice(i * STRIDE, i * STRIDE + 6))).toEqual([
    // Cortada por el clip; en el segundo, que dura lo que el patrón, entera.
    [2, 10, 60.5, 1, 0.5, 1], [8, 0, 60, 1, 0, 0.5], [18, 20, 60.5, 1, 0.5, 1], [24, 0, 60, 1, 0, 0.5],
  ]);
});
