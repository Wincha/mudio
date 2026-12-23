import { expect, test } from 'vitest';
import { Song, type Player } from '../../src/core/song.ts';
import { defaultProject, packArrangement, readProject, restoreSong } from '../../src/core/project-state.ts';
import { describeChange } from '../../src/core/change-names.ts';

const player = (id: number): Player => ({ id, notes: [], length: 16, clipSeconds: 2, onNotesChange() {}, showNotes(n) { this.notes = n; }, setSequence() {}, setClips() {} });

test('cada disposición tiene sus clips, marcadores, pistas y mandos, y los patrones son los mismos', () => {
  const s = new Song();
  s.mode = 'song';
  s.place(s.current, 0, 0);
  s.markers = [{ step: 8, kind: 'jump', name: 'A' }];
  const [first] = s.arrangements;
  const second = s.addArrangement();
  expect(s.arrangement).toBe(second);
  expect([s.clips, s.markers]).toEqual([[], []]);
  s.place(s.current, 3, 32);
  s.toggleTrack(2);
  s.nameTrack(1, { name: 'Coros' });
  s.lanes.set('main.volume', [[0, 1]]);
  expect(s.end).toBe(48);
  s.selectArrangement(first);
  expect([s.clips.map((c) => c.start), s.markers.length, s.mutedTracks.size, s.tracks.size, s.lanes.size, s.end]).toEqual([[0], 1, 0, 0, 0, 16]);
});

test('duplicarla da una copia aparte, y la última no se puede quitar', () => {
  const s = new Song();
  const [first] = s.arrangements;
  s.place(s.current, 0, 0);
  const copy = s.addArrangement(first);
  s.change(s.clips[0], { start: 64 });
  expect([first.clips[0].start, copy.clips[0].start]).toEqual([0, 64]);
  s.removeArrangement(copy);
  expect(s.arrangement).toBe(first);
  s.removeArrangement(first);
  expect(s.arrangements).toEqual([first]);
});

test('lo que se quita de la canción, se quita de todas', () => {
  const s = new Song();
  const channel = player(1);
  s.addChannel(channel);
  const extra = s.addPattern();
  s.place(extra, 0, 0);
  s.placeAudio(channel, 1, 0);
  s.lanes.set('c1.volume', [[0, 1]]);
  const [first] = s.arrangements;
  s.addArrangement();
  s.removePattern(extra);
  s.removeChannel(channel);
  s.renameLanes(() => undefined);
  expect([first.clips, first.lanes.size]).toEqual([[], 0]);
});

test('se guardan todas en su orden, y las versiones anteriores ven la elegida', () => {
  const s = new Song();
  s.place(s.current, 0, 0);
  const second = s.addArrangement();
  s.nameArrangement(second, 'Corta');
  s.place(s.current, 2, 16);
  const third = s.addArrangement();
  s.selectArrangement(second);
  const before = defaultProject();
  const state = { ...before, ...packArrangement(second), arrangements: { at: 1, name: 'Corta', others: [s.arrangements[0], third].map((a) => ({ name: a.name, ...packArrangement(a) })) } };
  const read = readProject(JSON.parse(JSON.stringify(state)));
  expect(read.clips).toEqual([{ pattern: 1, track: 2, start: 16 }]);
  const back = new Song();
  restoreSong(back, read, [], 1);
  expect(back.arrangements.map((a) => [a.name, a.clips.map((c) => c.start)])).toEqual([['', [0]], ['Corta', [16]], ['', []]]);
  expect(back.arrangements.indexOf(back.arrangement)).toBe(1);
  expect(describeChange(before, read).kind).toBe('playlist');
  // Con una sola y sin nombre, no se guarda nada de más.
  expect(readProject(JSON.parse(JSON.stringify(before))).arrangements).toBeUndefined();
  expect(readProject(JSON.parse(JSON.stringify({ ...before, arrangements: { at: 9, name: 3, others: [{ clips: 4 }] } }))).arrangements).toMatchObject({ at: 1, others: [{ clips: [] }] });
});
