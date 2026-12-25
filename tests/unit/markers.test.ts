import { expect, test } from 'vitest';
import { barAround, barsUntil, loopRegion, meterZones, nextMarker, patternBars, readMarkers, type Marker } from '../../src/core/markers.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { stepNote } from '../../src/core/notes.ts';
import { STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';

const jump = (step: number, name = ''): Marker => ({ step, kind: 'jump', name });
const loop = (step: number): Marker => ({ step, kind: 'loop', name: '' });
const meter = (step: number, beats: number, unit: number): Marker => ({ step, kind: 'meter', name: '', beats, unit });

test('el bucle va de su marcador al siguiente de saltar o de bucle, o al final, y vale el de donde se empieza', () => {
  expect(loopRegion([], 0, 64)).toBeUndefined();
  expect(loopRegion([jump(16)], 0, 64)).toBeUndefined();
  expect(loopRegion([loop(16), meter(20, 3, 4), jump(32)], 0, 64)).toEqual([16, 32]);
  expect(loopRegion([loop(16)], 0, 64)).toEqual([16, 64]);
  // Con dos, el que tiene detrás el inicio; si no hay ninguno antes, el primero.
  expect(loopRegion([loop(16), loop(40)], 44, 64)).toEqual([40, 64]);
  expect(loopRegion([loop(16), loop(40)], 20, 64)).toEqual([16, 40]);
  expect(loopRegion([loop(16), loop(40)], 0, 64)).toEqual([16, 40]);
  // Un bucle al final o más allá no suena.
  expect(loopRegion([loop(64)], 0, 64)).toBeUndefined();
});

test('el marcador siguiente y el anterior, para saltar', () => {
  const all = [jump(16), meter(24, 3, 4), loop(32)];
  expect(nextMarker(all, 0, 1)?.step).toBe(16);
  expect(nextMarker(all, 16, 1)?.step).toBe(32);
  expect(nextMarker(all, 32, 1)).toBeUndefined();
  expect(nextMarker(all, 20, -1)?.step).toBe(16);
  expect(nextMarker(all, 16, -1)).toBeUndefined();
});

test('los marcadores de un archivo se ordenan y se corrigen', () => {
  expect(readMarkers(undefined)).toEqual([]);
  expect(readMarkers([{ step: 32, kind: 'loop', name: 'Coro' }, { step: -4, kind: 'jump', name: 7 }, { step: 8, kind: 'nope' },
    { step: 16, kind: 'meter', beats: 99, unit: 5 }])).toEqual([
    { step: 0, kind: 'jump', name: '' }, { step: 16, kind: 'meter', name: '', beats: 32, unit: 4 }, { step: 32, kind: 'loop', name: 'Coro' },
  ]);
});

function player(): Player & { sequence: Sequence } {
  return {
    notes: [], length: 16, sequence: { events: new Float64Array(), length: 0, offset: 0 },
    onNotesChange: () => {}, showNotes(notes) { this.notes = notes; }, setSequence(sequence) { this.sequence = sequence; },
  };
}

test('con un bucle, la canción solo toca lo de dentro y vuelve a su principio', () => {
  const s = new Song();
  const kick = player();
  s.addChannel(kick);
  kick.notes.push(stepNote(0), stepNote(4));
  kick.onNotesChange();
  for (const start of [0, 16, 32, 48]) s.place(s.current, 0, start);
  s.mode = 'song';
  expect(s.length).toBe(64);
  s.markers = [loop(16), jump(48)];
  expect([s.length, s.loopStart]).toEqual([32, 16]);
  const starts = [...kick.sequence.events].filter((_, i) => i % STRIDE === 0);
  expect([starts, kick.sequence.length, kick.sequence.offset]).toEqual([[0, 4, 16, 20], 32, 16]);
  // El paso del transporte 16 es el principio del bucle, y el 48 vuelve a él.
  expect([s.indexAt(16), s.indexAt(20), s.indexAt(48), s.indexAt(47)]).toEqual([16, 20, 16, 47]);
  // Sin repetir (al exportar), se toca todo.
  s.loops = false;
  s.rewind();
  expect([s.length, s.loopStart]).toEqual([64, 0]);
  s.loops = true;
  s.rewind();
  // En el patrón no hay bucle de canción.
  s.mode = 'pattern';
  expect([s.length, s.loopStart]).toEqual([16, 0]);
});

test('cada compás empieza donde acaba el anterior, y un cambio de compás empieza uno nuevo', () => {
  const at = (all: Marker[], until: number) => barsUntil(all, until).map((b) => [b.step, b.bar, `${b.beats}/${b.unit}`]);
  expect(at([], 40)).toEqual([[0, 1, '4/4'], [16, 2, '4/4'], [32, 3, '4/4']]);
  expect(at([meter(16, 3, 4)], 40)).toEqual([[0, 1, '4/4'], [16, 2, '3/4'], [28, 3, '3/4']]);
  // En mitad de un compás: ese se queda corto.
  expect(at([meter(20, 6, 8), jump(24)], 50)).toEqual([[0, 1, '4/4'], [16, 2, '4/4'], [20, 3, '6/8'], [32, 4, '6/8'], [44, 5, '6/8']]);
  expect(at([meter(0, 7, 8)], 30)).toEqual([[0, 1, '7/8'], [14, 2, '7/8'], [28, 3, '7/8']]);
});

test('con cambios de compás, el metrónomo acentúa el primer tiempo de cada compás de la canción', () => {
  const s = new Song();
  const kick = player();
  s.addChannel(kick);
  kick.notes.push(stepNote(0));
  kick.onNotesChange();
  s.place(s.current, 0, 0);
  s.place(s.current, 0, 16);
  s.mode = 'song';
  expect(s.clicks()).toBeUndefined();
  s.markers = [meter(16, 3, 4)];
  const all = s.clicks()!;
  expect(all.filter((c) => c.accent).map((c) => c.start)).toEqual([0, 16, 28]);
  expect(all.map((c) => c.start)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
  // En un bucle, contados desde su principio.
  s.markers = [meter(16, 3, 4), loop(16)];
  expect(s.clicks()!.map((c) => [c.start, c.accent])).toEqual([[0, true], [4, false], [8, false], [12, true]]);
  s.mode = 'pattern';
  expect(s.clicks()).toBeUndefined();
});

test('las líneas de fondo van por zonas: una nueva donde cambia el compás o se queda corto', () => {
  const meter = (step: number, beats: number, unit = 4): Marker => ({ step, kind: 'meter', name: '', beats, unit });
  const zones = (markers: Marker[], until: number) => meterZones(barsUntil(markers, until), until);
  expect(zones([], 64)).toEqual([{ start: 0, end: 64, bar: 16, beat: 4 }]);
  expect(zones([meter(0, 3)], 60)).toEqual([{ start: 0, end: 60, bar: 12, beat: 4 }]);
  expect(zones([meter(24, 6, 8)], 60)).toEqual([{ start: 0, end: 24, bar: 16, beat: 4 }, { start: 24, end: 60, bar: 12, beat: 2 }]);
  // Dos veces el mismo, a contratiempo: también empieza de nuevo.
  expect(zones([meter(0, 4), meter(8, 4)], 40)).toEqual([{ start: 0, end: 8, bar: 16, beat: 4 }, { start: 8, end: 40, bar: 16, beat: 4 }]);
});

test('el compás de alrededor de un paso, y los de un patrón por donde suena en la canción', () => {
  const markers: Marker[] = [{ step: 32, kind: 'meter', name: '', beats: 3, unit: 4 }];
  const bars = (until: number) => barsUntil(markers, until);
  expect([0, 15.9, 16, 32, 43.5, 44, 1000].map((step) => barAround(bars, step))).toEqual([[0, 16], [0, 16], [16, 32], [32, 44], [32, 44], [44, 56], [992, 1004]]);
  // Un compás que se queda corto acaba donde empieza el siguiente.
  expect(barAround((until) => barsUntil([{ step: 24, kind: 'meter', name: '', beats: 3, unit: 4 }], until), 20)).toEqual([16, 24]);
  const own = (from: number, until: number) => patternBars(markers, from, until).map((b) => [b.step, b.bar, b.beats]);
  expect(own(32, 30)).toEqual([[0, 1, 3], [12, 2, 3], [24, 3, 3]]);
  expect(own(0, 20)).toEqual([[0, 1, 4], [16, 2, 4]]);
  expect(own(8, 40)).toEqual([[0, 1, 4], [8, 2, 4], [24, 3, 3], [36, 4, 3]]);
});
