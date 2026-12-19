import { describe, expect, it } from 'vitest';
import { Sampler } from '../../src/core/sampler.ts';
import type { Note, SampleData } from '../../src/core/types.ts';

const SR = 48000;
const BLOCK = 128;

const dc = (frames = SR): SampleData => ({ sampleRate: SR, channels: [new Float32Array(frames).fill(1)] });
const from = (f: (i: number) => number, frames = SR, sampleRate = SR): SampleData => ({
  sampleRate,
  channels: [Float32Array.from({ length: frames }, (_, i) => f(i))],
});
const note = (n: Partial<Note> = {}): Note => ({
  when: 0, duration: 0.5, note: 60, root: 60, velocity: 1, start: 0, end: Infinity,
  adsr: { attack: 0, decay: 0, sustain: 1, release: 0 }, ...n,
});

function render(sample: SampleData, notes: Note[], frames: number, maxVoices?: number) {
  const s = new Sampler(SR, maxVoices);
  s.setSample(sample);
  for (const n of notes) s.noteOn(n);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  for (let f = 0; f < frames; f += BLOCK) {
    s.process(left.subarray(f, f + BLOCK), right.subarray(f, f + BLOCK), f);
  }
  return { left, right, sampler: s };
}

describe('Sampler', () => {
  it('empieza en el frame exacto, también a mitad de bloque', () => {
    const { left } = render(dc(), [note({ when: 1000 / SR })], 2048);
    expect(left[999]).toBe(0);
    expect(left[1000]).toBeCloseTo(1, 6);
  });

  it('una nota con inicio pasado suena desde el primer frame disponible, sin perder el ataque del sample', () => {
    const s = new Sampler(SR);
    s.setSample(from((i) => i + 1));
    s.noteOn(note({ when: 0 }));
    const out = new Float32Array(BLOCK);
    s.process(out, new Float32Array(BLOCK), 48000);
    expect(out[0]).toBe(1);
  });

  it('respeta inicio y fin del fragmento', () => {
    const { left } = render(from((i) => i), [note({ start: 100 / SR, end: 200 / SR })], 1024);
    expect(left[0]).toBeCloseTo(100, 3);
    expect(left[99]).toBeCloseTo(199, 3);
    expect(left[100]).toBe(0);
  });

  it('una octava arriba lee al doble de velocidad', () => {
    const { left } = render(from((i) => i), [note({ note: 72 })], 256);
    expect(left[50]).toBeCloseTo(100, 3);
  });

  it('compensa un sample con otro sample rate', () => {
    const { left } = render(from((i) => i, 24000, 24000), [note()], 256);
    expect(left[100]).toBeCloseTo(50, 3);
  });

  it('aplica ADSR lineal', () => {
    const adsr = { attack: 0.1, decay: 0.1, sustain: 0.5, release: 0.1 };
    const { left } = render(dc(), [note({ duration: 0.5, adsr })], SR);
    expect(left[2400]).toBeCloseTo(0.5, 2);
    expect(left[4800]).toBeCloseTo(1, 2);
    expect(left[7200]).toBeCloseTo(0.75, 2);
    expect(left[14400]).toBeCloseTo(0.5, 3);
    expect(left[26400]).toBeCloseTo(0.25, 2);
    expect(left[28900]).toBe(0);
  });

  it('si se suelta durante el ataque, el release parte del nivel actual sin salto', () => {
    const adsr = { attack: 0.1, decay: 0, sustain: 1, release: 0.1 };
    const { left } = render(dc(), [note({ duration: 0.05, adsr })], SR / 2);
    expect(left[2400]).toBeCloseTo(0.5, 2);
    expect(left[4800]).toBeCloseTo(0.25, 2);
    let jump = 0;
    for (let i = 1; i < left.length; i++) jump = Math.max(jump, Math.abs(left[i] - left[i - 1]));
    expect(jump).toBeLessThan(0.001);
  });

  it('suma voces y copia el mono a los dos canales', () => {
    const { left, right } = render(dc(), [note({ velocity: 0.25 }), note({ velocity: 0.5 })], 128);
    expect(left[64]).toBeCloseTo(0.75, 6);
    expect(right[64]).toBeCloseTo(0.75, 6);
  });

  it('con todas las voces ocupadas roba la más antigua', () => {
    const notes = [0.1, 0.2, 0.4].map((velocity, i) => note({ velocity, when: i / SR }));
    const { left, sampler } = render(dc(), notes, 128, 2);
    expect(sampler.activeVoices).toBe(2);
    expect(left[64]).toBeCloseTo(0.6, 6);
  });

  it('libera la voz al terminar', () => {
    const { sampler } = render(dc(100), [note()], 256);
    expect(sampler.activeVoices).toBe(0);
  });
});
