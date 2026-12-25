import { describe, expect, it } from 'vitest';
import type { Channel } from '../../src/core/channel.ts';
import { firstBank, isPlain, jamPads, layer, modeOfPad, newJam, placeHit, readJam, trackOfPad, unroll } from '../../src/core/jam.ts';
import { stepNote } from '../../src/core/notes.ts';
import type { Pattern } from '../../src/core/song.ts';

const channel = (id: number, visual = false) => ({ id, ...(visual && { visual: {} }) }) as Channel;
const pattern = (id: number): Pattern => ({ id, name: '', notes: new Map(), words: new Map(), lanes: new Map() });
const note = (start: number, length = 0, n = 60) => ({ ...stepNote(start), length, note: n });

describe('modo JAM', () => {
  it('de fábrica, los patrones en el banco A y los canales que suenan en el B; lo que se elija, donde se ponga', () => {
    const pads = Array.from({ length: 18 }, (_, i) => ({ pattern: pattern(i + 1) }));
    const channels = [channel(1), channel(2, true), channel(3)];
    const jam = readJam({ pads: { 0: { plays: 'c3' }, 1: { plays: '' }, 2: { plays: 'p99' } } });
    const all = jamPads(jam, pads, channels);
    expect([all[0]?.channel?.id, all[1], all[2], all[3]?.pad?.pattern?.id]).toEqual([3, undefined, undefined, 4]);
    expect([all[16]?.channel?.id, all[17]?.channel?.id, all[18]]).toEqual([1, 3, undefined]);
    // Los que no caben, en el C.
    expect(all.slice(32, 35).map((p) => p?.pad?.pattern?.id)).toEqual([17, 18, undefined]);
  });

  it('cada botón, como el general o a su manera; y los de un grupo, en la misma pista', () => {
    const jam = readJam({ mode: 'hold', pads: { 4: { mode: 'once', group: 2 }, 5: { group: 2 } } });
    expect([modeOfPad(jam, 0, false), modeOfPad(jam, 0, true), modeOfPad(jam, 4, false)]).toEqual(['hold', 'once', 'once']);
    expect([trackOfPad(jam, 3), trackOfPad(jam, 4), trackOfPad(jam, 5)]).toEqual([3, 65, 65]);
  });

  it('se lee sin fiarse: lo raro, fuera', () => {
    expect(isPlain(readJam(undefined))).toBe(true);
    expect(readJam({ mode: 'x', every: 7, bars: 3, pads: { 70: { mode: 'hold' }, 1: { group: 9, plays: '<b>' }, 2: { note: 300, every: 0 } } }))
      .toEqual({ ...newJam(), pads: { 2: { note: 127, every: 0 } } });
  });

  it('un golpe va a su sitio de la vuelta: lo de justo antes del final, al principio', () => {
    expect(placeHit(21.2, undefined, 16, 32, 1)).toEqual({ start: 5, length: 0, at: 21 });
    expect(placeHit(47.8, undefined, 16, 32, 1)).toEqual({ start: 0, length: 0, at: 48 });
    // Pulsado un poco antes de que empiece.
    expect(placeHit(15.8, 18.1, 16, 32, 1)).toEqual({ start: 0, length: 2, at: 16 });
    expect(placeHit(20, 120, 16, 32, 1).length).toBe(32);
    expect(placeHit(20.3, 20.35, 16, 32, 1).length).toBe(1);
  });

  it('un patrón mantenido compás y medio queda como sus notas de ese rato', () => {
    const c = channel(1);
    const notes = new Map([[c, [note(0), note(12, 8)]]]);
    const got = unroll(notes, { lap: 16, phase: 32, start: 32, end: 56 }, 16, 32).get(c)!;
    // De 32 a 56, en una vuelta que empezó en el 16: del 16 al 8 de la siguiente.
    expect(got.map((n) => [n.start, n.length])).toEqual([[16, 0], [28, 8], [0, 0]]);
    // Lo que se corta, acaba con él; y si dura más que la vuelta, queda la última.
    expect(unroll(notes, { lap: 16, phase: 0, start: 0, end: 14 }, 0, 32).get(c)!.map((n) => [n.start, n.length])).toEqual([[0, 0], [12, 2]]);
    expect(unroll(notes, { lap: 16, phase: 0, start: 0, end: 160 }, 0, 32).get(c)).toHaveLength(4);
  });

  it('grabar encima suma, y lo mismo en el mismo sitio no se repite', () => {
    const [p, c] = [pattern(1), channel(1)];
    layer(p, c, [note(0), note(4)]);
    layer(p, c, [{ ...note(4), velocity: 0.3 }, note(2)]);
    expect(p.notes.get(c)!.map((n) => [n.start, n.velocity])).toEqual([[0, stepNote(0).velocity], [2, stepNote(0).velocity], [4, 0.3]]);
  });
});

it('se abre por donde hay más que tocar: los patrones si hay varios y, si no, los sonidos', () => {
  const plays = (patterns: number, sounds: number) => Array.from({ length: 64 }, (_, i) => (i < patterns || (i >= 16 && i < 16 + sounds) ? { pad: {} as never } : undefined));
  expect([firstBank(plays(1, 4)), firstBank(plays(3, 6)), firstBank(plays(1, 0)), firstBank(plays(0, 0))]).toEqual([1, 0, 0, 0]);
});
