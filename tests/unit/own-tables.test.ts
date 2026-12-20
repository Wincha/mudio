import { expect, test } from 'vitest';
import { cutTable, readWav } from '../../src/core/table-import.ts';
import { idsIn, keepTable, keepTables, ownTable, packTables } from '../../src/core/own-tables.ts';
import { decodePreset, encodePreset } from '../../src/core/preset-file.ts';
import { decodeProject, encodeProject } from '../../src/core/project-file.ts';
import { defaultProject } from '../../src/core/project-state.ts';
import { createSynth, synthToDsp, SYNTHS, tablesOf } from '../../src/core/synth.ts';
import { factoryTable, FRAME } from '../../src/core/wave-tables.ts';
import { encodeWav } from '../../src/core/wav.ts';

const sine = (frames: number, turns = 1) => Float32Array.from({ length: frames * FRAME }, (_, i) => 0.8 * Math.sin((2 * Math.PI * turns * i) / FRAME));
const far = (a: Float32Array, b: Float32Array) => a.reduce((max, x, i) => Math.max(max, Math.abs(x - b[i])), 0);

test('una tabla propia se guarda por lo que lleva, y la usa el oscilador que la pide', () => {
  const id = keepTable('Mía', sine(2));
  expect(Number.isSafeInteger(id) && id > 0).toBe(true);
  expect(keepTable('Mía', sine(2))).toBe(id);
  expect(keepTable('Mía', sine(2, 2))).not.toBe(id);
  expect(far(ownTable(id)!.data, sine(2))).toBeLessThan(1e-4);
  const synth = createSynth('wave', { table1: 0, own1: id, table2: 0 });
  expect(tablesOf(synth)).toEqual([ownTable(id)!.data, factoryTable(1)]);
  expect(tablesOf(synth)[0]).toBe(tablesOf(createSynth('wave', { table1: 0, own1: id }))[0]);
  // Al motor no le llega el número: solo la tabla.
  expect(synthToDsp(synth).params).toHaveLength(SYNTHS.wave.params.length - 2);
  expect(synthToDsp(synth).params).not.toContain(id);
});

test('lo que viene de un archivo se comprueba', () => {
  const id = keepTable('Otra', sine(1, 3));
  const packed = packTables([id, 12345]);
  expect(Object.keys(packed)).toEqual([String(id)]);
  const { name, data } = packed[id];
  // Con otro número no es la que dice ser; y lo que no cabe o no se entiende, fuera.
  keepTables({ 777: { name, data }, 778: { name, data: 'ñ' }, 779: { name, data: 'AAAA' }, 780: null });
  for (const bad of [777, 778, 779, 780]) expect(ownTable(bad)).toBeUndefined();
  for (const bad of [null, 3, [], 'x']) expect(() => keepTables(bad)).not.toThrow();
  expect(idsIn([{ own1: id, own2: 0 }, {}, { own2: id }])).toEqual([id]);
});

test('van dentro del proyecto y del preset', async () => {
  const id = keepTable('Dentro', sine(3, 4));
  const project = defaultProject();
  project.channels[0].synth = createSynth('wave', { table1: 0, own1: id });
  const file = await (await encodeProject(project, [], [], { compression: 'deflate' })).arrayBuffer();
  const preset = await (await encodePreset({ kind: 'synth.wave', name: 'a', values: { table2: 0, own2: id } }, 'deflate')).arrayBuffer();
  // Como si se abrieran en otro sitio.
  for (const [what, open] of [['proyecto', () => decodeProject(file)], ['preset', () => decodePreset(preset)]] as const) {
    keepTables.forget();
    expect(ownTable(id), what).toBeUndefined();
    await open();
    expect(ownTable(id)?.name, what).toBe('Dentro');
  }
  // Un preset sin tablas propias no lleva nada de más.
  expect((await decodePreset(await (await encodePreset({ kind: 'synth.wave', name: 'a', values: { own1: 0 } }, 'deflate')).arrayBuffer())).preset)
    .toEqual({ kind: 'synth.wave', name: 'a', values: { own1: 0 } });
});

test('un wav se lee tal cual, en todos los formatos', async () => {
  const pcm = sine(2);
  for (const format of ['16', '24', 'float'] as const) {
    const wav = readWav(await (await encodeWav({ channels: [pcm, new Float32Array(pcm.length)], sampleRate: 44100 }, format)).arrayBuffer())!;
    expect(wav.data).toHaveLength(pcm.length);
    expect(far(wav.data, pcm), format).toBeLessThan(1e-4);
    expect(wav.frame).toBeUndefined();
  }
  expect(readWav(new Uint8Array(100).buffer)).toBeUndefined();
  // Hay quien apunta en el archivo de cuántas muestras es cada onda.
  const body = new Uint8Array(await (await encodeWav({ channels: [pcm], sampleRate: 44100 }, 'float')).arrayBuffer());
  const mark = new TextEncoder().encode('clm \x10\0\0\0<!>1024 00000000');
  const marked = new Uint8Array([...body.subarray(0, 12), ...mark.subarray(0, 24), ...body.subarray(12)]);
  expect(readWav(marked.buffer)!.frame).toBe(1024);
});

test('se corta en ondas: por su tamaño, entera si es un ciclo, y por su periodo si es un sonido', () => {
  const level = (table: Float32Array) => Math.max(...table.map(Math.abs));
  expect(cutTable(sine(4))).toHaveLength(4 * FRAME);
  expect(cutTable(sine(4), 1024)).toHaveLength(8 * FRAME);
  expect(cutTable(sine(100))).toHaveLength(64 * FRAME);
  const cycle = cutTable(Float32Array.from({ length: 600 }, (_, i) => Math.sin((2 * Math.PI * i) / 600)));
  expect(cycle).toHaveLength(FRAME);
  const unit = sine(1).map((x) => (x / 0.8) * level(cycle));
  expect(far(cycle, unit)).toBeLessThan(0.01);
  // Un La de 440 Hz que se apaga: cada onda es un ciclo, y sigue apagándose.
  const note = Float32Array.from({ length: 30011 }, (_, i) => Math.exp(-i / 12000) * Math.sin((2 * Math.PI * 440 * i) / 48000));
  const table = cutTable(note);
  expect(table.length).toBe(64 * FRAME);
  const first = table.subarray(0, FRAME);
  const ups = first.reduce((n, x, i) => n + Number(i > 0 && x >= 0.05 && first[i - 1] < 0.05), 0);
  expect(ups).toBe(1);
  expect(level(table.subarray(63 * FRAME))).toBeLessThan(level(first) * 0.3);
  for (const table of [cutTable(new Float32Array(5000)), cutTable(new Float32Array(3))]) expect(table.every((x) => x === 0)).toBe(true);
});
