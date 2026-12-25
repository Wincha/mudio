import { describe, expect, it } from 'vitest';
import { paramsOf, positionOf, positionsOf, valueAt } from '../../src/core/effects.ts';
import { KICK_PARAMS } from '../../src/core/kick.ts';
import { exactNote, hertzOf, pitchOf } from '../../src/core/note-name.ts';
import { typedValue, type Typed } from '../../src/core/typed-value.ts';

const percent: Typed = { min: 0, max: 100, format: (v) => `${v} %` };
const pan: Typed = { min: -100, max: 100, format: (v) => (v === 0 ? 'centro' : `${Math.abs(v)} % ${v < 0 ? 'izquierda' : 'derecha'}`) };
const spec = paramsOf('autoFilter').find((p) => p.id === 'cutoff')!;
const hertz: Typed = { min: 0, max: positionsOf(spec), format: (v) => { const x = valueAt(spec, v); return x < 1000 ? `${Math.round(x)} Hz` : `${Number((x / 1000).toPrecision(3))} kHz`; } };
const time: Typed = { min: 0, max: 1000, format: (v) => (v < 100 ? `${v * 10} ms` : `${v / 100} s`) };

describe('escribir el valor de un mando', () => {
  it('entiende el número con o sin su unidad, con coma o con punto', () => {
    expect(typedValue('45', percent, 10)).toBe(45);
    expect(typedValue(' 45,4 % ', percent, 10)).toBe(45);
    expect(typedValue('300', percent, 10)).toBe(100);
    expect(typedValue('-5', percent, 10)).toBe(0);
  });

  it('lo que ya pone deja el mando donde está', () => {
    const at = positionOf(spec, 5000);
    expect(typedValue(hertz.format(at), hertz, at)).toBe(at);
  });

  it('busca la posición que enseña lo más parecido', () => {
    const hz = (text: string, now: number) => valueAt(spec, typedValue(text, hertz, positionOf(spec, now))!);
    expect(hz('440', 800) / 440).toBeCloseTo(1, 1);
    expect(hz('1500 Hz', 200) / 1500).toBeCloseTo(1, 1);
    expect(hz('1,5k', 200) / 1500).toBeCloseTo(1, 1);
    // Sin unidad es la que se ve, y si ahí no cabe, la otra.
    expect(hz('2', 5000) / 2000).toBeCloseTo(1, 1);
    expect(hz('2', 300) / 2000).toBeCloseTo(1, 1);
    expect(typedValue('300 ms', time, 500)).toBe(30);
    expect(typedValue('300', time, 500)).toBe(30);
    expect(typedValue('2', time, 500)).toBe(200);
  });

  it('entiende la nota de un mando que la enseña', () => {
    const kick = KICK_PARAMS.find((p) => p.id === 'freq')!;
    const range: Typed = { min: 0, max: positionsOf(kick), format: (v) => { const hz = valueAt(kick, v); return `${Math.round(hz)} Hz · ${exactNote(pitchOf(hz))}`; } };
    const near = Math.round(range.max * Math.log(hertzOf(24) / 20) / Math.log(10));
    const exact: Typed = { ...range, format: (v) => (v === near ? '33 Hz · C2' : range.format(v)) };
    expect(typedValue('c2', exact, 500)).toBe(near);
    expect(valueAt(kick, typedValue('50', exact, 0)!)).toBeCloseTo(50, 0);
  });

  it('entiende el lado, y el signo de lo que se lee con palabras', () => {
    expect(typedValue('30 izq', pan, 0)).toBe(-30);
    expect(typedValue('30 % derecha', pan, -10)).toBe(30);
    expect(typedValue('-30', pan, 0)).toBe(-30);
    expect(typedValue('30', pan, 5)).toBe(30);
    expect(typedValue('Centro', pan, 5)).toBe(0);
  });

  it('las notas, por su nombre, y las fracciones y las relaciones', () => {
    const notes: Typed = { min: 0, max: 127, format: (v) => `${['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][v % 12]}${Math.floor(v / 12)}` };
    expect(typedValue('c#5', notes, 0)).toBe(61);
    expect(typedValue('72', notes, 0)).toBe(72);
    const steps = [0.5, 0.75, 1, 2];
    const parts: Typed = { min: 0, max: 3, format: (v) => `${['1/2', '3/4', '1', '2'][v]} pasos` };
    expect(steps[typedValue('3/4', parts, 0)!]).toBe(0.75);
    expect(typedValue('4', { min: 0, max: 190, format: (v) => `${1 + v / 10}:1` }, 0)).toBe(30);
  });

  it('lo que no es un valor no mueve nada', () => {
    for (const text of ['', '   ', 'hola', '%', '-']) expect(typedValue(text, percent, 10)).toBeUndefined();
  });
});
