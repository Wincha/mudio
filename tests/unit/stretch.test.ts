import { CLIP_STRIDE } from '../../src/core/audio-clip.ts';
import { expect, test } from 'vitest';
import { guessTempo, ratioOf, readStretch, type Stretch } from '../../src/core/stretch.ts';
import { Song, type Player } from '../../src/core/song.ts';

const s = (more: Partial<Stretch> = {}): Stretch => ({ mode: 'voice', time: 1, bpm: 0, shift: 0, ...more });

test('cuánto dura: lo que se le diga, y lo que pida el tempo si lo sigue', () => {
  expect(ratioOf(undefined, 130)).toBe(1);
  expect(ratioOf(s({ time: 1.5 }), 130)).toBe(1.5);
  expect(ratioOf(s({ bpm: 120 }), 60)).toBe(2);
  expect(ratioOf(s({ bpm: 120, time: 0.5 }), 60)).toBe(1);
});

test('adivina el tempo por lo que dura: tiempos redondos, cerca del de la canción', () => {
  // Cuatro tiempos a 120 son dos segundos.
  expect(guessTempo(2, 130)).toBe(120);
  expect(guessTempo(2, 60)).toBe(60);
  expect(guessTempo(4, 170)).toBe(180);
  expect(guessTempo(0, 90)).toBe(90);
  expect(guessTempo(0.001, 90)).toBe(90);
});

test('lo de un archivo se lee o se descarta', () => {
  expect(readStretch(s({ bpm: 90, shift: -3 }))).toEqual(s({ bpm: 90, shift: -3 }));
  expect(readStretch({ mode: 'music', time: 99, bpm: -4, shift: 'x' })).toEqual({ mode: 'music', time: 4, bpm: 0, shift: 0 });
  expect(readStretch({ mode: 'nope' })).toBeUndefined();
  expect(readStretch(undefined)).toBeUndefined();
});

test('un clip cortado sigue por su sitio aunque el sample se estire', () => {
  const song = new Song();
  song.bpm = 150;
  let rate = 1;
  let events: number[] = [];
  const audio: Player = {
    notes: [], length: 16, get clipSeconds() { return 4 * rate; }, get clipStretch() { return rate; }, onNotesChange() {}, showNotes() {}, setSequence() {},
    setClips(c) { events = [...c?.events ?? []].filter((_, i) => i % CLIP_STRIDE < 3); },
  };
  song.addChannel(audio);
  song.mode = 'song';
  const clip = song.placeAudio(audio, 0, 0);
  song.split(clip, 10);
  // A 0,1 s el paso: el segundo trozo empieza en el segundo 1.
  expect(events).toEqual([0, 0, 1, 10, 1, Infinity]);
  // A la mitad de tempo dura el doble, y el corte cae en el mismo sitio de la grabación.
  rate = 2;
  song.bpm = 75;
  song.edited();
  expect(events).toEqual([0, 0, 2, 10, 2, Infinity]);
  expect(song.clips.map((c) => song.clipLength(c))).toEqual([10, 30]);
});
