import { describe, expect, it } from 'vitest';
import { generateMelody, MELODY_DEFAULTS, SCALES, type MelodyOptions } from '../../src/core/melody.ts';
import { DEFAULT_VELOCITY, type PatternNote } from '../../src/core/notes.ts';

const make = (o: Partial<MelodyOptions> = {}, existing: PatternNote[] = []) => generateMelody({ ...MELODY_DEFAULTS, ...o }, existing);
const inScale = (n: number, root: number, scale: readonly number[]) => scale.includes(((n - root) % 12 + 12) % 12);

describe('generador de melodías', () => {
  it('con la misma semilla sale lo mismo, y con otra, otra cosa', () => {
    expect(make({ seed: 7 })).toEqual(make({ seed: 7 }));
    expect(make({ seed: 7 })).not.toEqual(make({ seed: 8 }));
  });

  it('las notas son de la escala y del rango, y caben en los compases', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const notes = make({ seed, root: 9, scale: 'minor', octave: 4, range: 2, bars: 2, population: 0.7 });
      expect(notes.length).toBeGreaterThan(0);
      for (const n of notes) {
        expect(inScale(n.note, 9, SCALES.minor)).toBe(true);
        expect(n.note).toBeGreaterThanOrEqual(4 * 12 + 9);
        expect(n.note).toBeLessThanOrEqual(6 * 12 + 9);
        expect(n.start).toBeGreaterThanOrEqual(0);
        expect(n.start + n.length).toBeLessThanOrEqual(32 + 1e-9);
        expect(n.length).toBeGreaterThan(0);
      }
    }
  });

  it('la población dice cuántas notas: ninguna, o una en cada hueco de la rejilla', () => {
    expect(make({ population: 0 })).toEqual([]);
    const full = make({ population: 1, grid: 2, bars: 1, glue: false, stack: 1 });
    expect(full.map((n) => n.start)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    const triplets = make({ population: 1, grid: 4 / 3, bars: 1, glue: false });
    expect(triplets).toHaveLength(12);
  });

  it('una melodía no se pisa: cada nota acaba, como tarde, donde empieza la siguiente', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const notes = make({ seed, length: 1, variation: 1, population: 0.6, stack: 1 });
      for (let i = 1; i < notes.length; i++) expect(notes[i - 1].start + notes[i - 1].length).toBeLessThanOrEqual(notes[i].start + 1e-9);
    }
  });

  it('la duración y su variación alargan o acortan las notas', () => {
    const average = (o: Partial<MelodyOptions>) => {
      const notes = make({ population: 0.3, glue: false, ...o });
      return notes.reduce((s, n) => s + n.length, 0) / notes.length;
    };
    expect(average({ length: 1 })).toBeGreaterThan(average({ length: 0 }) * 3);
    const lengths = new Set(make({ population: 0.25, length: 0.5, variation: 0, glue: false, bars: 4 }).map((n) => n.length));
    // Sin variación, todas igual salvo las que corta la siguiente.
    expect(Math.max(...lengths)).toBeLessThanOrEqual(2 + 1e-9);
  });

  it('empieza y acaba en la tónica si se pide', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const notes = make({ seed, root: 2, scale: 'dorian', startOnRoot: true, endOnRoot: true, stack: 1 });
      expect(notes[0].start).toBe(0);
      expect(notes[0].note % 12).toBe(2);
      expect(notes.at(-1)!.note % 12).toBe(2);
    }
  });

  it('el salto máximo limita la distancia entre notas seguidas, en grados de la escala', () => {
    const scale: readonly number[] = SCALES.major;
    for (let seed = 1; seed <= 10; seed++) {
      const notes = make({ seed, scale: 'major', root: 0, leap: 1, endOnRoot: false, stack: 1, glue: false, range: 3 });
      const degree = (n: number) => Math.floor(n / 12) * scale.length + scale.indexOf(n % 12);
      for (let i = 1; i < notes.length; i++) expect(Math.abs(degree(notes[i].note) - degree(notes[i - 1].note))).toBeLessThanOrEqual(1);
    }
  });

  it('el contorno hace que suba o que baje', () => {
    const trend = (contour: MelodyOptions['contour']) => {
      let sum = 0;
      for (let seed = 1; seed <= 20; seed++) {
        const notes = make({ seed, contour, bars: 4, range: 3, octave: 4, endOnRoot: false, startOnRoot: false, stack: 1 });
        sum += notes.at(-1)!.note - notes[0].note;
      }
      return sum / 20;
    };
    expect(trend('up')).toBeGreaterThan(6);
    expect(trend('down')).toBeLessThan(-6);
  });

  it('con acordes, cada golpe lleva notas de la escala apiladas de tercera en tercera', () => {
    const notes = make({ stack: 3, scale: 'major', root: 0, population: 0.4 });
    const byStart = Map.groupBy(notes, (n) => n.start);
    for (const chord of byStart.values()) {
      expect(chord).toHaveLength(3);
      const [a, b, c] = chord.map((n) => n.note).sort((x, y) => x - y);
      expect(b - a).toBeGreaterThanOrEqual(3);
      expect(b - a).toBeLessThanOrEqual(4);
      expect(c - b).toBeGreaterThanOrEqual(3);
      expect(c - b).toBeLessThanOrEqual(4);
    }
  });

  it('pegar notas iguales junta las seguidas de la misma altura en una larga', () => {
    // Con un salto de cero grados, todas son la misma nota.
    const glued = make({ population: 1, grid: 1, bars: 1, leap: 0, glue: true, startOnRoot: true, endOnRoot: false });
    expect(glued).toHaveLength(1);
    expect(glued[0]).toMatchObject({ start: 0, length: 16 });
    expect(make({ population: 1, grid: 1, bars: 1, leap: 0, glue: false, startOnRoot: true })).toHaveLength(16);
  });

  it('repetir el motivo copia el primer compás en los demás', () => {
    const notes = make({ bars: 4, repeat: 1, population: 0.5, endOnRoot: false });
    const bar = (i: number) => notes.filter((n) => n.start >= i * 16 && n.start < (i + 1) * 16).map((n) => ({ ...n, start: n.start - i * 16 }));
    expect(bar(0).length).toBeGreaterThan(0);
    for (let i = 1; i < 4; i++) expect(bar(i)).toEqual(bar(0));
  });

  it('los acentos suben los tiempos fuertes y bajan los demás', () => {
    const notes = make({ population: 1, grid: 1, bars: 1, glue: false, accent: 1 });
    for (const n of notes) {
      if (n.start % 4 === 0) expect(n.velocity).toBeCloseTo(1);
      else expect(n.velocity).toBeLessThan(DEFAULT_VELOCITY);
    }
    for (const n of make({ population: 1, accent: 0 })) expect(n.velocity).toBe(DEFAULT_VELOCITY);
  });

  it('los niveles cambian velocidad, balance y afinado: bipolar alrededor de lo que había, si no, desde abajo', () => {
    const notes = make({ population: 1, grid: 1, bars: 2, glue: false, levels: true, velocity: 0.2, pan: 1, fine: 0, bipolar: true });
    expect(new Set(notes.map((n) => n.velocity)).size).toBeGreaterThan(5);
    for (const n of notes) {
      expect(Math.abs(n.velocity - DEFAULT_VELOCITY)).toBeLessThanOrEqual(0.1 + 1e-9);
      expect(n.pan).toBeGreaterThanOrEqual(-1);
      expect(n.pan).toBeLessThanOrEqual(1);
      expect(n.fine).toBe(0);
    }
    for (const n of make({ population: 1, levels: true, velocity: 0.5, bipolar: false })) {
      expect(n.velocity).toBeGreaterThanOrEqual(0);
      expect(n.velocity).toBeLessThanOrEqual(0.5);
    }
  });

  it('con solo los niveles, se tocan las notas que había y no se crea ninguna', () => {
    const existing: PatternNote[] = [{ start: 0, length: 2, note: 60, fine: 0, velocity: 0.5, pan: 0.5 }, { start: 4, length: 0, note: 64, fine: 0, velocity: 0.5, pan: 0.5 }];
    const out = make({ notes: false, levels: true, velocity: 0.4, reset: true, levelsSeed: 3 }, existing);
    expect(out.map((n) => [n.start, n.length, n.note])).toEqual([[0, 2, 60], [4, 0, 64]]);
    // Restablecer antes: alrededor de los de fábrica, no de los que había.
    for (const n of out) {
      expect(Math.abs(n.velocity - DEFAULT_VELOCITY)).toBeLessThanOrEqual(0.2 + 1e-9);
      expect(n.pan).toBe(0);
    }
    expect(existing[0].velocity).toBe(0.5);
  });
});
