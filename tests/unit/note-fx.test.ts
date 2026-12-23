import { describe, expect, it } from 'vitest';
import { burnNotes, NO_NOTE_FX, noteFxEvents, noteFxUsed, readNoteFx, type NoteFx } from '../../src/core/note-fx.ts';
import type { PatternNote } from '../../src/core/notes.ts';
import type { NoteEvent } from '../../src/core/step-sequencer.ts';

const note = (start: number, length: number, n: number, gain = 1, pan = 0): NoteEvent => ({ start, length, note: n, gain, pan });
const fx = (change: { arp?: Partial<NoteFx['arp']>; echo?: Partial<NoteFx['echo']>; tracking?: Partial<NoteFx['tracking']> }): NoteFx => ({
  arp: { ...NO_NOTE_FX.arp, ...change.arp },
  echo: { ...NO_NOTE_FX.echo, ...change.echo },
  tracking: { ...NO_NOTE_FX.tracking, ...change.tracking },
});
const chord = (start: number, length: number, ...notes: number[]) => notes.map((n) => note(start, length, n));
const run = (events: NoteEvent[], f: NoteFx) => noteFxEvents(events, f, 1000);
const starts = (events: NoteEvent[]) => events.map((e) => e.start);
const pitches = (events: NoteEvent[]) => events.map((e) => e.note);

describe('arpegiador', () => {
  it('apagado, todo sale igual', () => {
    const events = chord(0, 4, 60, 64, 67);
    expect(run(events, NO_NOTE_FX)).toBe(events);
  });

  it('toca las notas del acorde una tras otra, al ritmo y con la duración que se pida', () => {
    const out = run(chord(0, 4, 67, 60, 64), fx({ arp: { mode: 'up', time: 1, gate: 0.5 } }));
    expect(starts(out)).toEqual([0, 1, 2, 3]);
    expect(pitches(out)).toEqual([60, 64, 67, 60]);
    expect(out.every((e) => e.length === 0.5)).toBe(true);
    expect(pitches(run(chord(0, 4, 60, 64, 67), fx({ arp: { mode: 'down', time: 1 } })))).toEqual([67, 64, 60, 67]);
  });

  it('sube y baja, con o sin repetir los extremos', () => {
    expect(pitches(run(chord(0, 8, 60, 64, 67), fx({ arp: { mode: 'upDown', time: 1 } })))).toEqual([60, 64, 67, 64, 60, 64, 67, 64]);
    expect(pitches(run(chord(0, 6, 60, 64, 67), fx({ arp: { mode: 'upDownBoth', time: 1 } })))).toEqual([60, 64, 67, 67, 64, 60]);
  });

  it('el rango añade octavas, y repetir toca cada nota varias veces', () => {
    expect(pitches(run(chord(0, 6, 60, 64, 67), fx({ arp: { mode: 'up', time: 1, range: 2 } })))).toEqual([60, 64, 67, 72, 76, 79]);
    expect(pitches(run(chord(0, 4, 60, 64), fx({ arp: { mode: 'up', time: 1, repeat: 2 } })))).toEqual([60, 60, 64, 64]);
  });

  it('un acorde nuevo empieza otra vez desde el principio', () => {
    const out = run([...chord(0, 2, 60, 64), ...chord(2, 2, 62, 65)], fx({ arp: { mode: 'up', time: 1 } }));
    expect(pitches(out)).toEqual([60, 64, 62, 65]);
  });

  it('al azar, solo notas del acorde, y siempre igual', () => {
    const f = fx({ arp: { mode: 'random', time: 0.5 } });
    const out = run(chord(0, 8, 60, 64, 67), f);
    expect(out).toHaveLength(16);
    for (const n of pitches(out)) expect([60, 64, 67]).toContain(n);
    expect(run(chord(0, 8, 60, 64, 67), f)).toEqual(out);
    expect(new Set(pitches(out)).size).toBeGreaterThan(1);
  });

  it('un paso del rack se arpegia como si durara un paso, y lo que pasa de la vuelta entra por el principio', () => {
    expect(starts(run([note(0, 0, 60)], fx({ arp: { mode: 'up', time: 0.5 } })))).toEqual([0, 0.5]);
    expect(starts(noteFxEvents(chord(14, 4, 60), fx({ arp: { mode: 'up', time: 1 } }), 16))).toEqual([0, 1, 14, 15]);
  });
});

describe('eco de notas', () => {
  it('cada eco es una nota nueva, más tarde, más flojo, más allá y más arriba', () => {
    const out = run([note(0, 1, 60, 1, 0)], fx({ echo: { count: 2, feed: 0.5, time: 3, pitch: 12, pan: 0.5 } }));
    expect(out).toEqual([note(0, 1, 60, 1, 0), note(3, 1, 72, 0.5, 0.5), note(6, 1, 84, 0.25, 1)]);
  });

  it('en ping pong, de un lado al otro; y lo que pasa de la vuelta entra por el principio', () => {
    const out = run([note(0, 1, 60)], fx({ echo: { count: 3, feed: 1, time: 2, pan: 0.5, pingPong: true } }));
    expect(out.map((e) => e.pan)).toEqual([0, 0.5, -0.5, 0.5]);
    const wrapped = noteFxEvents([note(14, 1, 60)], fx({ echo: { count: 1, time: 4 } }), 16);
    expect(starts(wrapped)).toEqual([2, 14]);
  });

  it('se puede arpegiar y además hacer eco', () => {
    const out = run(chord(0, 2, 60, 64), fx({ arp: { mode: 'up', time: 1 }, echo: { count: 1, time: 4, feed: 0.5 } }));
    expect(starts(out)).toEqual([0, 1, 4, 5]);
    expect(pitches(out)).toEqual([60, 64, 60, 64]);
  });
});

describe('seguimiento', () => {
  it('la altura y la fuerza de la nota mueven el balance, a partir de su punto medio', () => {
    const keys = run([note(0, 1, 72), note(1, 1, 48), note(2, 1, 60)], fx({ tracking: { keyPan: 1, keyMid: 60 } }));
    expect(keys.map((e) => e.pan)).toEqual([0.5, -0.5, 0]);
    const strong = run([note(0, 1, 60, 1 / 0.78), note(1, 1, 60, 0)], fx({ tracking: { velocityPan: -1, velocityMid: 0.5 } }));
    expect(strong.map((e) => Math.round(e.pan * 100) / 100)).toEqual([-1, 1]);
  });
});

describe('lectura', () => {
  it('lo que no se entiende queda como sin efectos, y los valores raros se corrigen', () => {
    expect(readNoteFx(undefined)).toEqual(NO_NOTE_FX);
    expect(readNoteFx('x')).toEqual(NO_NOTE_FX);
    const read = readNoteFx({ arp: { mode: 'up', time: 100, gate: -1, range: 9, repeat: 0 }, echo: { count: 99, feed: 2 }, tracking: { keyPan: 5 } });
    expect(read.arp).toEqual({ mode: 'up', time: 4, gate: 0.05, range: 4, repeat: 1 });
    expect(read.echo).toMatchObject({ count: 10, feed: 1 });
    expect(read.tracking.keyPan).toBe(1);
    expect(readNoteFx({ arp: { mode: 'sideways' } }).arp.mode).toBe('off');
  });
});

describe('fijar en las notas', () => {
  const pn = (start: number, length: number, n: number, fine = 0, velocity = 0.78, pan = 0): PatternNote => ({ start, length, note: n, fine, velocity, pan });

  it('escribe lo que tocan el arpegio y el eco, y los apaga', () => {
    const f = fx({ arp: { mode: 'up', time: 1, gate: 0.5 }, echo: { count: 1, time: 8, feed: 0.5, pitch: 12 } });
    const { notes, fx: after } = burnNotes([pn(0, 2, 60), pn(0, 2, 64)], f, 16);
    expect(notes.map((n) => [n.start, n.length, n.note])).toEqual([[0, 0.5, 60], [1, 0.5, 64], [8, 0.5, 72], [9, 0.5, 76]]);
    expect(notes[2].velocity).toBeCloseTo(0.39);
    expect(noteFxUsed(after)).toBe(false);
    // Lo demás del arpegio se queda como estaba, por si se vuelve a encender.
    expect(after.arp).toEqual({ ...f.arp, mode: 'off' });
  });

  it('conserva las centésimas, y el seguimiento queda en el balance', () => {
    const f = fx({ tracking: { keyPan: 1, keyMid: 60 } });
    const { notes, fx: after } = burnNotes([pn(0, 1, 72, -30)], f, 16);
    expect(notes[0].note * 100 + notes[0].fine).toBe(7170);
    expect(notes[0].pan).toBeCloseTo(0.4875);
    expect(after.tracking.keyPan).toBe(0);
  });

  it('sin efectos, las notas quedan igual', () => {
    const notes = [pn(0, 0, 60), pn(3, 1, 62, 10, 0.5, -0.25)];
    expect(burnNotes(notes, NO_NOTE_FX, 16).notes).toEqual(notes);
  });
});

it('las notas que deslizan ni se arpegian ni tienen eco: pasan tal cual, en su sitio', () => {
  const slide: NoteEvent = { ...note(2, 2, 67), slide: true };
  const events = run([...chord(0, 4, 60, 64), slide], fx({ arp: { mode: 'up', time: 1 }, echo: { count: 1, time: 8 } }));
  expect(events.filter((e) => e.slide)).toEqual([slide]);
  expect(events.filter((e) => !e.slide).map((e) => e.note)).not.toContain(67);
  expect(starts(events)).toEqual([...starts(events)].sort((a, b) => a - b));
  expect(burnNotes([{ start: 0, length: 4, note: 60, fine: 0, velocity: 0.78, pan: 0 }, { start: 2, length: 2, note: 67, fine: 0, velocity: 0.78, pan: 0, slide: true }], fx({ arp: { mode: 'up' } }), 16).notes.filter((n) => n.slide)).toHaveLength(1);
});
