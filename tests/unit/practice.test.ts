import { expect, test } from 'vitest';
import { nextPace } from '../../src/core/practice.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { CLIP_STRIDE, type ClipSequence } from '../../src/core/audio-clip.ts';
import { stepAfter, tempoAt } from '../../src/core/tempo.ts';
import { Transport } from '../../src/core/transport.ts';
import type { Segment } from '../../src/core/step-sequencer.ts';
import { fractionOfBpm } from '../../src/core/tempo.ts';

test('la velocidad sube de tanto en tanto, hasta donde se diga y ni un punto más', () => {
  const climb = { every: 4, by: 15, to: 100 };
  expect(nextPace(60, climb)).toBe(75);
  expect(nextPace(90, climb)).toBe(100);
  expect(nextPace(100, climb)).toBeUndefined();
  expect(nextPace(120, climb)).toBeUndefined();
});

test('a media velocidad, cada paso dura el doble, también donde el tempo cambia, y la canción sigue siendo del mismo tempo', () => {
  const clock = { currentTime: 0 };
  const t = new Transport(clock, 150);
  const sent: Segment[] = [];
  t.onSegment = (s) => { if (s) sent.push(s); };
  t.play();
  expect(sent[0].stepSeconds).toBeCloseTo(0.1);
  clock.currentTime = 1.03;
  t.rate = 0.5;
  expect(sent.at(-1)!.stepSeconds).toBeCloseTo(0.2);
  // Sin saltar de sitio.
  expect(sent.at(-1)!.step).toBeCloseTo((sent.at(-1)!.time - sent[0].time) / 0.1);
  expect([t.bpm, t.pace]).toEqual([150, 75]);
  t.map = { points: [[0, fractionOfBpm(100)]], length: 16, offset: 0 };
  expect(t.bpmAt(20)).toBe(50);
  expect(tempoAt({ bpm: 150, points: [], length: 1, offset: 0, rate: 2 }, 0)).toBe(300);
  expect(stepAfter({ bpm: 150, points: [], length: 1, offset: 0, rate: 0.5 }, 1)).toBeCloseTo(5);
});

test('los clips de audio ocupan lo mismo en el playlist y suenan el doble de tiempo, estirados', () => {
  const s = new Song();
  s.bpm = 150;
  const audio = {
    notes: [], length: 16, clipSeconds: 2, clipStretch: 1, onNotesChange: () => {}, showNotes() {}, setSequence() {},
    setClips(clips: ClipSequence | undefined) { this.clips = clips; }, clips: undefined as ClipSequence | undefined,
  };
  s.addChannel(audio as Player);
  s.mode = 'song';
  const clip = { audio: audio as Player, track: 0, start: 4, skip: 0.5, length: 10 };
  s.clips.push(clip);
  s.edited();
  const part = () => [...audio.clips!.events.subarray(0, CLIP_STRIDE)].slice(0, 3).map((x) => Number(x.toFixed(6)));
  expect(part()).toEqual([4, 0.5, 1]);
  const natural = s.naturalLength(clip);
  Object.assign(audio, { clipSeconds: 4, clipStretch: 2 });
  s.rate = 0.5;
  expect(part()).toEqual([4, 1, 2]);
  expect(s.naturalLength(clip)).toBeCloseTo(natural);
  expect(s.bpm).toBe(150);
});
