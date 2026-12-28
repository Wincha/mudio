import { expect, test, vi } from 'vitest';
import { writtenDemo } from '../../src/core/demos.ts';
import { createKit } from '../../src/core/kit.ts';
import { PatternWaves, patternPath, waveBatch, waveKey, waveOf, WAVE_POINTS } from '../../src/core/pattern-waves.ts';
import type { ProjectState } from '../../src/core/project-state.ts';

const song = () => writtenDemo('ode', createKit().map((k) => k.name));

test('la onda de un patrón depende de lo que suena en él, no de cómo se llama ni de si está callado', () => {
  const state = song();
  const [first, second] = state.patterns;
  const key = waveKey(state, first);
  const same = structuredClone(state);
  same.channels[0].muted = true;
  same.channels[0].name = 'Otro';
  same.patterns[1].notes = {};
  expect(waveKey(same, same.patterns[0])).toBe(key);
  expect(waveKey(same, same.patterns[1])).toBeUndefined();
  expect(waveKey(state, second)).not.toBe(key);
  const louder = structuredClone(state);
  louder.channels[0].volume = 0.1;
  expect(waveKey(louder, louder.patterns[0])).not.toBe(key);
  expect(waveKey({ ...state, bpm: 90 }, first)).not.toBe(key);
});

test('varios patrones van en un cálculo, sin pisarse, y sin el mixer', () => {
  const state = song();
  const { places, state: job } = waveBatch(state, state.patterns.map((p) => p.id), () => 60);
  expect(places.map((p) => p.start)).toEqual([0, 80, 160]);
  expect(job.mixer).toEqual([]);
  expect(job.clips.length).toBe(3);
  // Si no caben, para el siguiente.
  expect(waveBatch(state, state.patterns.map((p) => p.id), () => 900).places.length).toBe(1);
});

test('la onda se guarda por puntos, con lo más alto arriba del todo, y se dibuja', () => {
  const pcm = Float32Array.from({ length: 1600 }, (_, i) => (i < 800 ? 0.5 : -0.25));
  const wave = waveOf({ sampleRate: 1600, channels: [pcm] }, 0, 8, 0.125)!;
  expect(wave.high.length).toBe(8 * WAVE_POINTS);
  expect([wave.high[0], wave.low[0], wave.high[40], wave.low[40]]).toEqual([127, 0, 0, -63]);
  expect(waveOf({ sampleRate: 1600, channels: [new Float32Array(1600)] }, 0, 8, 0.125)).toBeUndefined();
  const path = patternPath(wave, 0, 8, 4);
  expect(path.startsWith('M0.0000 0.002L0.2500 0.002L0.5000 0.490')).toBe(true);
  // Repetido, vuelve a empezar; sin repetir, detrás no hay nada.
  expect(patternPath(wave, 8, 8, 4, 8)).toBe(path);
  expect(patternPath(wave, 8, 8, 4)).not.toBe(path);
});

test('se calculan cuando nadie toca nada, y solo las que cambian', async () => {
  vi.useFakeTimers();
  let state: ProjectState = song();
  let busy = true;
  const jobs: number[] = [];
  const ready = vi.fn();
  const waves = new PatternWaves({
    capture: () => state, busy: () => busy, ready,
    wanted: () => state.patterns.map((p) => ({ id: p.id, length: 64 })),
    async render(job) {
      jobs.push(job.clips.length);
      return { sampleRate: 1000, channels: [new Float32Array(200_000).fill(0.5)] };
    },
  });
  waves.touch();
  await vi.advanceTimersByTimeAsync(5000);
  // Apagado, nada.
  expect(jobs).toEqual([]);
  waves.on = true;
  await vi.advanceTimersByTimeAsync(3000);
  expect(jobs).toEqual([]);
  busy = false;
  await vi.advanceTimersByTimeAsync(3000);
  expect(jobs).toEqual([3]);
  expect(ready).toHaveBeenCalled();
  expect(state.patterns.every((p) => waves.get(p.id))).toBe(true);
  const before = state;
  state = structuredClone(state);
  state.patterns[1].notes[1] = [];
  waves.touch();
  await vi.advanceTimersByTimeAsync(3000);
  expect(jobs).toEqual([3, 1]);
  // Al deshacer, la de antes.
  state = before;
  waves.touch();
  await vi.advanceTimersByTimeAsync(3000);
  expect(jobs).toEqual([3, 1]);
  waves.on = false;
  expect(waves.get(1)).toBeUndefined();
  vi.useRealTimers();
});
