import { expect, it } from 'vitest';
import { guessThreshold, levelsOf, soundingParts } from '../../src/core/silence.ts';
import { Song } from '../../src/core/song.ts';

const RATE = 8000;
/** Ruido de fondo y, en esos segundos, voz. */
const speech = (seconds: number, ...loud: [number, number][]) => ({
  sampleRate: RATE, channels: [Float32Array.from({ length: seconds * RATE }, (_, i) => {
    const t = i / RATE;
    return 0.001 * Math.sin(i * 1.7) + (loud.some(([a, b]) => t >= a && t < b) ? 0.3 * Math.sin(i * 0.3) : 0);
  })],
});

it('encuentra lo que suena, con un umbral entre el ruido y la voz', () => {
  const levels = levelsOf(speech(10, [1, 3], [3.2, 4], [6, 6.01], [7, 9]));
  const below = guessThreshold(levels);
  expect(below).toBeGreaterThan(-60);
  expect(below).toBeLessThan(-15);
  const parts = soundingParts(levels, { below, pause: 0.5, margin: 0.1 });
  // La pausa corta se queda, y el chasquido de los 6 segundos no cuenta.
  expect(parts.map((p) => p.map((v) => Math.round(v * 100) / 100))).toEqual([[0.9, 4.1], [6.9, 9.1]]);
  expect(soundingParts(levels, { below, pause: 5, margin: 0.1 })).toHaveLength(1);
  expect(soundingParts(levelsOf({ sampleRate: RATE, channels: [new Float32Array(RATE)] }), { below: -50, pause: 0.5, margin: 0.1 })).toEqual([]);
});

/** A 120, un paso es un octavo de segundo. */
function song() {
  const s = new Song();
  const voice = { id: 1, clipSeconds: 10, clipStretch: 1 } as never;
  const other = { id: 2, clipSeconds: 4, clipStretch: 1 } as never;
  s.clips.push({ audio: voice, track: 0, start: 16 }, { audio: other, track: 0, start: 100 }, { audio: other, track: 1, start: 100 });
  return { s, voice, other };
}

it('quitar las pausas deja un clip por trozo, cierra los huecos y trae lo que venía detrás en su pista', () => {
  const { s, voice } = song();
  s.bpm = 120;
  s.keepParts(voice, [[0.9, 4.1], [6.9, 9.1]], true);
  const own = s.clips.filter((c) => c.audio === voice);
  expect(own).toHaveLength(2);
  expect(own[0]).toMatchObject({ start: 16, skip: 0.9 });
  expect(own[0].length).toBeCloseTo(3.2 * 8);
  // Empiezan en un paso justo, que es como se guardan.
  expect(own[1]).toMatchObject({ start: 42, skip: 6.9 });
  expect(own[1].length).toBeCloseTo(2.2 * 8);
  // Antes iba 4 pasos detrás.
  expect(s.clips.filter((c) => c.audio !== voice).map((c) => [c.track, c.start])).toEqual([[0, 64], [1, 100]]);
});

it('sin cerrar los huecos, cada trozo suena donde sonaba', () => {
  const { s, voice } = song();
  s.bpm = 120;
  s.keepParts(voice, [[1, 4], [6.9, 9.1]], false);
  const own = s.clips.filter((c) => c.audio === voice);
  expect(own.map((c) => c.start)).toEqual([24, 71]);
  // Del sample, justo lo que sonaba en ese paso.
  expect((own[1] as { skip?: number }).skip).toBeCloseTo((71 - 16) / 8);
  expect(s.clips.filter((c) => c.audio !== voice).map((c) => c.start)).toEqual([100, 100]);
});

it('de un clip recortado solo toca lo que se oía', () => {
  const { s, voice } = song();
  s.bpm = 120;
  s.clips.splice(0, 1, { audio: voice, track: 0, start: 0, skip: 2, length: 40 });
  s.keepParts(voice, [[0.9, 4.1], [6.9, 9.1]], true);
  const own = s.clips.filter((c) => c.audio === voice) as { skip?: number; length?: number }[];
  expect(own.map((c) => c.skip)).toEqual([2, 6.9]);
  expect(own[1].length).toBeCloseTo(0.1 * 8 < 1 ? 1 : 0.8);
});
