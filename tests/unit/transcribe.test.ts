import { describe, expect, test } from 'vitest';
import { createKit } from '../../src/core/kit.ts';
import { chordsAsNotes, drumNotes, heardChords, melodyNotes, trackVoice } from '../../src/core/transcribe.ts';
import { engine } from './engine.ts';

const RATE = 48000;
const STEP = 0.125;
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** Un sonido con armónicos que se apaga un poco: nota, principio y duración, en pasos. */
function render(notes: [number, number, number][], steps: number, o: { vibrato?: number; noise?: number; harmonics?: number } = {}): Float32Array {
  const x = new Float32Array(Math.round(steps * STEP * RATE));
  let seed = 1;
  for (const [note, start, length] of notes) {
    const from = Math.round(start * STEP * RATE);
    const n = Math.round(length * STEP * RATE);
    const phases = new Float64Array(o.harmonics ?? 6);
    for (let i = 0; i < n && from + i < x.length; i++) {
      const t = i / RATE;
      const f = hz(note + (o.vibrato ?? 0) * Math.sin(2 * Math.PI * 5.5 * t));
      const env = Math.min(1, t / 0.005, (n - i) / RATE / 0.01) * Math.exp(-1.2 * t);
      for (let h = 0; h < phases.length; h++) {
        phases[h] += (2 * Math.PI * f * (h + 1)) / RATE;
        x[from + i] += (0.25 * env * Math.sin(phases[h])) / (h + 1);
      }
    }
  }
  if (o.noise) for (let i = 0; i < x.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    x[i] += (o.noise * seed) / 2 ** 31;
  }
  return x;
}

const dsp = engine();
const tuneOf = (x: Float32Array, rate: number, step: number) => melodyNotes(trackVoice(dsp, x, rate), step);

describe('melodía', () => {
  const tune: [number, number, number][] = [[60, 0, 4], [64, 4, 2], [67, 6, 2], [67, 8, 4], [72, 14, 2]];
  /** Cada nota en su sitio, a menos de un cuarto de paso (30 ms). */
  const expectTune = (x: Float32Array, expected = tune) => {
    const notes = tuneOf(x, RATE, STEP);
    expect(notes.map((n) => n.note)).toEqual(expected.map(([n]) => n));
    notes.forEach((n, i) => {
      expect(Math.abs(n.start - expected[i][1])).toBeLessThan(0.3);
      expect(Math.abs(n.length - expected[i][2])).toBeLessThan(0.6);
    });
  };
  test('cada nota, en su sitio y con su duración, también la que se repite', () => expectTune(render(tune, 18)));
  test('con vibrato y algo de ruido', () => expectTune(render(tune, 18, { vibrato: 0.35, noise: 0.004 })));
  test('un bajo', () => expectTune(render(tune.map(([n, s, l]) => [n - 27, s, l]), 18), tune.map(([n, s, l]) => [n - 27, s, l])));
  test('a otra frecuencia de muestreo', () => {
    const x = render(tune, 18);
    // Leído como si fuera de 44100, todo baja y se alarga igual.
    const notes = tuneOf(x, 44100, (STEP * 48000) / 44100);
    expect(notes.map((n) => n.note)).toEqual([59, 63, 66, 66, 71]);
  });
  test('silencio y ruido no son notas', () => {
    expect(tuneOf(new Float32Array(RATE), RATE, STEP)).toEqual([]);
    expect(tuneOf(new Float32Array(0), RATE, STEP)).toEqual([]);
    expect(tuneOf(render([], 8, { noise: 0.3 }), RATE, STEP)).toEqual([]);
  });
  test('lo fuerte sale fuerte', () => {
    const x = render([[60, 0, 2], [64, 4, 2]], 8);
    for (let i = 0; i < x.length / 2; i++) x[i] *= 0.25;
    const [soft, loud] = tuneOf(x, RATE, STEP);
    expect(soft.velocity).toBeLessThan(loud.velocity * 0.7);
  });
});

describe('acordes', () => {
  const chord = (root: number, minor: boolean, start: number, length: number): [number, number, number][] =>
    [root - 12, root, root + (minor ? 3 : 4), root + 7].map((n) => [n, start, length]);
  test('la progresión, con los iguales juntos y el silencio sin acorde', () => {
    const x = render([...chord(57, true, 0, 16), ...chord(53, false, 16, 8), ...chord(60, false, 24, 8), ...chord(55, false, 40, 8)], 48);
    expect(heardChords(x, RATE, STEP).map((c) => [c.name, c.start, c.end])).toEqual([['Am', 0, 16], ['F', 16, 24], ['C', 24, 32], ['G', 40, 48]]);
    const notes = chordsAsNotes(x, RATE, STEP);
    expect(notes.filter((n) => n.start === 0).map((n) => n.note % 12).sort((a, b) => a - b)).toEqual([0, 4, 9]);
    expect(notes[0].length).toBe(16);
  });
  // Son 24 cálculos seguidos: con el equipo cargado, pasa de los 5 s de siempre.
  test('en cualquier tono', { timeout: 30_000 }, () => {
    for (let root = 48; root < 60; root++) for (const minor of [false, true]) {
      const [heard] = heardChords(render(chord(root, minor, 0, 8), 8), RATE, STEP);
      expect(heard, `${root} ${minor}`).toMatchObject({ root: root % 12, intervals: minor ? [0, 3, 7] : [0, 4, 7] });
    }
  });
  test('silencio, ninguno', () => expect(heardChords(new Float32Array(RATE), RATE, STEP)).toEqual([]));
});

test('batería: cada golpe del kit va a su pieza, en su sitio', () => {
  const kit = Object.fromEntries(createKit().map(({ name, sample }) => [name, sample.channels[0]]));
  const x = new Float32Array(Math.round(16 * STEP * RATE));
  const put = (name: string, step: number, level = 1) => kit[name].forEach((v, i) => {
    const at = Math.round(step * STEP * RATE) + i;
    if (at < x.length) x[at] += v * level;
  });
  for (const s of [0, 8]) put('Kick', s);
  for (const s of [4, 12]) put('Snare', s);
  for (const s of [2, 6, 10]) put('Hat', s);
  put('Hat', 14, 0.4);
  const { kick, snare, hat } = drumNotes(x, RATE, STEP);
  const places = (notes: { start: number }[]) => notes.map((n) => Math.round(n.start * 4) / 4);
  expect([places(kick), places(snare), places(hat)]).toEqual([[0, 8], [4, 12], [2, 6, 10, 14]]);
  expect(hat[3].velocity).toBeLessThan(hat[0].velocity * 0.8);
  expect(kick.every((n) => n.length === 0 && n.note === 60)).toBe(true);
});

test('batería: dos piezas a la vez se separan, y la cola de una no se toma por otra', () => {
  const kit = Object.fromEntries(createKit().map(({ name, sample }) => [name, sample.channels[0]]));
  const x = new Float32Array(Math.round(32 * STEP * RATE));
  const beat: Record<string, number[]> = { Kick: [0, 8, 12, 16, 24], Snare: [4, 12, 20, 28], Hat: [0, 2, 6, 10, 14, 16, 18, 22, 26, 30] };
  for (const [name, steps] of Object.entries(beat)) for (const s of steps) kit[name].forEach((v, i) => {
    const at = Math.round(s * STEP * RATE) + i;
    if (at < x.length) x[at] += v * 0.6;
  });
  const { kick, snare, hat } = drumNotes(x, RATE, STEP);
  const places = (notes: { start: number }[]) => notes.map((n) => Math.round(n.start));
  expect([places(kick), places(snare), places(hat)]).toEqual([beat.Kick, beat.Snare, beat.Hat]);
});
