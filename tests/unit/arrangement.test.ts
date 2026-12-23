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

test('un grupo de pistas: se pliega, se calla entero, y sacar una saca las de debajo', () => {
  const song = new Song();
  song.groupTrack(0, true);
  expect(song.tracks.size).toBe(0);
  for (const track of [2, 3, 4]) song.groupTrack(track, true);
  expect([song.group(1), song.group(2), song.group(0)]).toEqual([[2, 3, 4], [], []]);
  song.foldTrack(1, true);
  song.foldTrack(0, true);
  expect(song.shownTracks(7)).toEqual([0, 1, 5, 6]);
  // Lo que se coloca solo no cae donde no se ve.
  song.place(song.current, 0, 0);
  song.place(song.current, 1, 0);
  expect(song.freeTrack(0, 16)).toBe(5);
  song.toggleTrack(1);
  expect([...song.mutedTracks].sort()).toEqual([1, 2, 3, 4]);
  song.toggleTrack(3);
  song.toggleTrack(1);
  expect(song.mutedTracks.size).toBe(0);
  // Una más: el grupo se abre, para que se vea.
  song.groupTrack(5, true);
  expect(song.shownTracks(7)).toHaveLength(7);
  song.nameTrack(3, { name: 'Coros', child: true });
  song.groupTrack(3, false);
  expect(song.group(1)).toEqual([2]);
  expect(song.tracks.get(3)).toEqual({ name: 'Coros' });
  expect(song.tracks.has(4)).toBe(false);
});
