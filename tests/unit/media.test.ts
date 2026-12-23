import { CLIP_STRIDE } from '../../src/core/audio-clip.ts';
import { expect, test } from 'vitest';
import { fadeOf, mediaAt, motionOf, placeMedia, readMedia } from '../../src/core/media.ts';
import { packClips } from '../../src/core/audio-clip.ts';
import { pack } from '../../src/core/step-sequencer.ts';
import { readVisual, VISUAL_ROOT } from '../../src/core/visual.ts';
import { Song, type Player } from '../../src/core/song.ts';

/** A 0,1 s el paso. */
const seconds = (step: number) => step / 10;
const none = { events: new Float64Array(), length: 64, offset: 0 };
const clips = (...events: [number, number, number][]) => ({ events: packClips(events), length: 64, offset: 0, resume: new Float64Array() });

test('qué trozo del vídeo se ve en cada paso', () => {
  const layer = { clips: clips([8, 0, Infinity], [40, 1.5, 0.5]), notes: none, total: 2, seconds };
  expect(mediaAt({ ...layer, step: 4 })).toBeUndefined();
  expect(mediaAt({ ...layer, step: 13 })).toEqual({ time: 0.5, done: 0.5, left: 1.5 });
  // Dura dos segundos: 20 pasos.
  expect(mediaAt({ ...layer, step: 28 })).toBeUndefined();
  expect(mediaAt({ ...layer, step: 42 })!.time).toBeCloseTo(1.7);
  expect(mediaAt({ ...layer, step: 45.5 })).toBeUndefined();
  // En la vuelta siguiente, igual.
  expect(mediaAt({ ...layer, step: 64 + 13 })!.time).toBeCloseTo(0.5);
});

test('si dos se pisan, se ve el que empezó después; y una nota también lo enseña', () => {
  const layer = { clips: clips([0, 0, 4], [10, 1, 1]), notes: none, total: 8, seconds };
  expect(mediaAt({ ...layer, step: 12 })!.time).toBeCloseTo(1.2);
  expect(mediaAt({ ...layer, step: 25 })!.time).toBeCloseTo(2.5);
  const notes = { events: pack([{ start: 4, length: 8, note: VISUAL_ROOT, gain: 1, pan: 0 }]), length: 16, offset: 0 };
  const shown = mediaAt({ clips: clips(), notes, total: 8, seconds, step: 6 })!;
  expect([shown.time, shown.left].map((x) => Number(x.toFixed(3)))).toEqual([0.2, 0.6]);
});

test('entra y sale fundido, y en uno muy corto los fundidos no se pisan', () => {
  expect([0, 0.5, 1, 3].map((done) => fadeOf({ time: 0, done, left: 4 - done }, 1))).toEqual([0, 0.5, 1, 1]);
  expect(fadeOf({ time: 0, done: 3.5, left: 0.5 }, 1)).toBe(0.5);
  expect(fadeOf({ time: 0, done: 0.5, left: 0.5 }, 2)).toBe(1);
  expect(fadeOf({ time: 0, done: 0, left: 4 }, 0)).toBe(1);
});

test('cabe entero o llena la imagen, y se mueve despacio sin enseñar el borde', () => {
  // Una foto cuadrada en 16:9.
  expect(placeMedia(100, 100, 160, 90, 'contain')).toEqual({ x: 35, y: 0, width: 90, height: 90 });
  expect(placeMedia(100, 100, 160, 90, 'cover')).toEqual({ x: 0, y: -35, width: 160, height: 160 });
  expect(motionOf('still', 0.5)).toEqual({ scale: 1, x: 0, y: 0 });
  expect(motionOf('in', 1).scale).toBeGreaterThan(motionOf('in', 0).scale);
  for (const at of [0, 0.5, 1]) {
    const { scale, x } = motionOf('left', at);
    // Lo que sobra a cada lado al ampliarla da para lo que se desplaza.
    expect(Math.abs(x)).toBeLessThanOrEqual((scale - 1) / 2 + 1e-9);
  }
});

test('el archivo de un canal se lee o se descarta', () => {
  const media = { id: 'a', kind: 'video', seconds: 3, width: 640, height: 360 };
  expect(readMedia(media)).toEqual(media);
  expect(readMedia({ ...media, kind: 'gif' })).toBeUndefined();
  expect(readMedia({ ...media, width: -1 })).toBeUndefined();
  expect(readVisual({ id: 'media', params: {}, media })!.media).toEqual(media);
  expect(readVisual({ id: 'scope', params: {}, media })!.media).toBeUndefined();
});

test('una foto dura lo que se quiera', () => {
  const s = new Song();
  s.bpm = 150;
  let events: number[] = [];
  const photo: Player = { notes: [], length: 16, clipSeconds: 4, clipStretches: true, onNotesChange() {}, showNotes() {}, setSequence() {}, setClips(c) { events = [...c?.events ?? []].filter((_, i) => i % CLIP_STRIDE < 3); } };
  s.addChannel(photo);
  s.mode = 'song';
  const clip = s.placeAudio(photo, 0, 0);
  expect(s.clipLength(clip)).toBeCloseTo(40);
  s.change(clip, { length: 100 });
  expect(events).toEqual([0, 0, 10]);
});
