import { expect, test } from 'vitest';
import { stepNote, type PatternNote } from '../../src/core/notes.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';

function player(): Player & { sequence: Sequence } {
  return {
    notes: [], length: 16, sequence: { events: new Float64Array(), length: 0, offset: 0 },
    onNotesChange: () => {}, showNotes(notes) { this.notes = notes; }, setSequence(sequence) { this.sequence = sequence; },
  };
}
/** Lo que toca un canal en la canción, nota a nota, sin importar en qué orden estén escritas. */
const heard = (p: { sequence: Sequence }) => {
  const { events } = p.sequence;
  return Array.from({ length: events.length / STRIDE }, (_, i) => [...events.slice(i * STRIDE, (i + 1) * STRIDE)].map((x) => Math.round(x * 1000) / 1000)).sort((a, b) => a[0] - b[0] || a[2] - b[2]);
};
const long = (start: number, length: number, note = 60): PatternNote => ({ ...stepNote(start), length, note });

function song() {
  const s = new Song();
  const [kick, bass] = [player(), player()];
  s.addChannel(kick);
  s.addChannel(bass);
  const a = s.current;
  a.notes.set(kick, [0, 4, 8, 12].map(stepNote));
  const b = s.addPattern();
  b.notes.set(bass, [long(2, 4), long(14, 10, 67)]);
  s.mode = 'song';
  return { s, kick, bass, a, b };
}

test('los patrones cambian de sitio en la lista, y en los extremos se quedan', () => {
  const { s, a, b } = song();
  const c = s.addPattern();
  s.movePattern(c, -1);
  expect(s.patterns).toEqual([a, c, b]);
  s.movePattern(a, -1);
  expect(s.patterns).toEqual([a, c, b]);
  s.movePattern(a, 1);
  expect(s.patterns).toEqual([c, a, b]);
});

test('sin usar están los que no se tocan en ninguna disposición', () => {
  const { s, a, b } = song();
  // Con el playlist vacío se trabaja solo con patrones: no sobra ninguno.
  expect(s.unusedPatterns()).toEqual([]);
  s.place(a, 0, 0);
  expect(s.unusedPatterns()).toEqual([b]);
  s.addArrangement();
  s.place(b, 0, 0);
  expect(s.unusedPatterns()).toEqual([]);
});

test('unir clips en un patrón deja sonando lo mismo: con vueltas, cortados, a medias y callados', () => {
  const { s, kick, bass, a, b } = song();
  const first = s.place(a, 0, 16);
  Object.assign(first, { length: 40, repeats: true });
  // Cortado: empieza dentro del patrón y se acaba antes.
  const second = s.place(b, 1, 24);
  Object.assign(second, { offset: 1, length: 15 });
  const quiet = s.place(a, 2, 16);
  quiet.muted = true;
  const other = s.place(a, 0, 64);
  s.edited();
  const before = [heard(kick), heard(bass)];
  expect(before[0].length).toBe(14);
  const made = s.joinClips([first, second, quiet])!;
  expect([heard(kick), heard(bass)]).toEqual(before);
  expect(s.clips).toContain(other);
  // El callado no se pierde: se queda como estaba.
  expect(s.clips).toContain(quiet);
  expect(s.clips.length).toBe(3);
  expect([made.start, made.track, s.clipLength(made)]).toEqual([16, 0, 40]);
  expect(s.current).toBe(made.pattern);
  // Los originales siguen siendo como eran.
  expect(a.notes.get(kick)!.length).toBe(4);
});

test('se llevan los mandos que se movían, y lo que no se puede unir se deja como está', () => {
  const { s, a, b } = song();
  a.lanes.set('1.volume', [[0, 0.2], [8, 0.7]]);
  const clips = [s.place(a, 0, 0), s.place(b, 0, 16)];
  const made = s.joinClips(clips)!;
  expect(made.pattern.lanes.get('1.volume')).toEqual([[0, 0.2], [8, 0.7]]);
  // Uno solo, sin vueltas, ya es un patrón. Y uno no puede durar más de 512 pasos.
  expect(s.joinClips([made])).toBeUndefined();
  const far = [s.place(a, 0, 100), s.place(a, 0, 100 + 512)];
  expect(s.joinClips(far)).toBeUndefined();
  expect(s.clips.length).toBe(3);
});
