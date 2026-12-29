import { describe, expect, test } from 'vitest';
import { readMidiFile, writeMidiFile, type MidiFile } from '../../src/core/midi/file.ts';
import { midiToProject, notesOf, projectToMidi } from '../../src/core/midi/song.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { markOf } from '../../src/core/synth-presets.ts';
import { bpmOf } from '../../src/core/tempo.ts';

const u32 = (n: number) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255];
const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const raw = (division: number[], ...tracks: number[][]) => new Uint8Array([
  ...chars('MThd'), ...u32(6), 0, tracks.length > 1 ? 1 : 0, 0, tracks.length, ...division,
  ...tracks.flatMap((x) => [...chars('MTrk'), ...u32(x.length), ...x]),
]);
const END = [0, 0xff, 0x2f, 0];
/** 96 tics por negra: un paso son 24. */
const D96 = [0, 96];

describe('leer un archivo MIDI', () => {
  test('notas, nombre, tempo y compás, con el estado que se sobrentiende y el soltar con fuerza cero', () => {
    const f = readMidiFile(raw(D96,
      [0, 0xff, 3, 4, ...chars('Tema'), 0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0xff, 0x58, 4, 3, 2, 24, 8, 0x81, 0x40, 0xff, 0x51, 3, 0x0f, 0x42, 0x40, ...END],
      [0, 0xff, 3, 5, ...chars('Piano'), 0, 0xc0, 4, 0, 0xb0, 7, 90, 0, 0x90, 60, 100, 24, 64, 80, 24, 60, 0, 0, 64, 0, ...END]));
    expect(f.title).toBe('Tema');
    expect(f.tempos).toEqual([{ step: 0, bpm: 120 }, { step: 8, bpm: 60 }]);
    expect(f.meters).toEqual([{ step: 0, beats: 3, unit: 4 }]);
    expect(f.parts).toEqual([{
      name: 'Piano', channel: 0, program: 4, volume: 90,
      notes: [{ start: 0, length: 2, note: 60, velocity: 100 }, { start: 1, length: 1, note: 64, velocity: 80 }],
    }]);
  });
  test('el pedal alarga, repetir una nota corta la de antes y lo que nadie suelta acaba con la pista', () => {
    const { parts } = readMidiFile(raw(D96, [
      0, 0xb0, 64, 127, 0, 0x90, 60, 90, 24, 0x80, 60, 0, 24, 0xb0, 64, 0, 0, 0x90, 62, 90, 24, 62, 90, 24, 0xff, 1, 1, 65, ...END,
    ]));
    expect(parts[0].notes.map(({ start, length }) => [start, length])).toEqual([[0, 2], [2, 1], [3, 1]]);
  });
  test('en una sola pista, cada canal es una parte, y los mensajes del fabricante se saltan', () => {
    const { parts } = readMidiFile(raw(D96, [
      0, 0xf0, 3, 1, 2, 0xf7, 0, 0x90, 60, 90, 0, 0x99, 36, 90, 24, 0x80, 60, 0, 0, 0x89, 36, 0, ...END,
    ]));
    expect(parts.map((p) => p.channel)).toEqual([0, 9]);
  });
  test('con el tiempo en fotogramas, ocho pasos por segundo', () => {
    // 25 fotogramas de 40: 1000 tics por segundo.
    const { parts } = readMidiFile(raw([0x100 - 25, 40], [0, 0x90, 60, 90, 0x87, 0x68, 0x80, 60, 0, ...END]));
    expect(parts[0].notes[0].length).toBe(8);
  });
  test('lo que no es MIDI se dice, y lo que está cortado da lo que haya', () => {
    expect(() => readMidiFile(new Uint8Array(chars('RIFF        WAVE')))).toThrow();
    expect(() => readMidiFile(new Uint8Array())).toThrow();
    const whole = raw(D96, [0, 0x90, 60, 90, 24, 0x80, 60, 0, 0, 0x90, 64, 90, 24, 0x80, 64, 0, ...END]);
    for (let n = 14; n < whole.length; n++) expect(() => readMidiFile(whole.slice(0, n))).not.toThrow();
    let seed = 7;
    for (let i = 0; i < 300; i++) {
      const bad = whole.map((b, at) => (at < 14 ? b : (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % 5 === 0 ? seed >>> 24 : b));
      expect(() => readMidiFile(bad)).not.toThrow();
    }
  });
  test('lo que se escribe se vuelve a leer igual', () => {
    const file: MidiFile = {
      title: 'Canción', tempos: [{ step: 0, bpm: 120 }, { step: 32, bpm: 100 }], meters: [{ step: 0, beats: 6, unit: 8 }],
      parts: [
        { name: 'Bajo', channel: 1, program: 33, volume: 99, pan: 20, notes: [{ start: 0, length: 4, note: 40, velocity: 100 }, { start: 4, length: 4 / 3, note: 40, velocity: 1 }, { start: 700, length: 0.5, note: 127, velocity: 127 }] },
        { name: 'Caja', channel: 9, program: 0, notes: [{ start: 4, length: 1, note: 38, velocity: 64 }] },
      ],
    };
    const back = readMidiFile(writeMidiFile(file));
    expect(back.tempos.map((x) => Math.round(x.bpm))).toEqual([120, 100]);
    expect({ ...back, tempos: file.tempos, parts: back.parts.map((p) => ({ ...p, notes: p.notes.map((n) => ({ ...n, length: Math.round(n.length * 1e3) })) })) })
      .toEqual({ ...file, parts: file.parts.map((p) => ({ ...p, notes: p.notes.map((n) => ({ ...n, length: Math.round(n.length * 1e3) })) })) });
  });
});

describe('de MIDI a canción y al revés', () => {
  const file: MidiFile = {
    title: '', tempos: [{ step: 0, bpm: 92.6 }, { step: 64, bpm: 140 }], meters: [{ step: 0, beats: 3, unit: 4 }],
    parts: [
      { name: 'Melodía', channel: 0, program: 0, volume: 127, pan: 0, notes: [{ start: 0, length: 4, note: 72, velocity: 100 }, { start: 505, length: 2, note: 74, velocity: 90 }] },
      { name: 'Drums', channel: 9, program: 0, notes: [{ start: 0, length: 1, note: 36, velocity: 127 }, { start: 4, length: 1, note: 38, velocity: 64 }, { start: 6, length: 1, note: 45, velocity: 64 }] },
    ],
  };
  test('un canal por pista, o por pieza de la batería, y los patrones en su sitio', () => {
    const p = midiToProject(file, 'vals');
    expect(p.channels.map((c) => c.name)).toEqual(['Melodía', 'Kick', 'Snare', 'Toms']);
    expect(p.channels[0].synth).toBeDefined();
    expect(p.channels[0]).toMatchObject({ volume: 1, pan: -1 });
    expect(p.channels[1].sample).toBe('kit:Kick');
    // De tres en tres tiempos caben 42 compases, 504 pasos.
    expect(p.clips.map((c) => [c.track, c.start])).toEqual([[0, 0], [0, 504], [1, 0], [2, 0], [3, 0]]);
    expect(p.patterns[1].notes).toEqual({ 1: [[1, 2, 74, 0, 0.709, 0]] });
    expect(p.patterns[1].length).toBe(12);
    expect(p.patterns[4].notes[4][0][2]).toBe(67);
    expect(p.bpm).toBe(93);
    expect(p.lanes['main.tempo'][2]).toBe(64);
    expect(Math.round(bpmOf(p.lanes['main.tempo'][3]))).toBe(140);
    expect(p.markers).toEqual([{ step: 0, kind: 'meter', name: '', beats: 3, unit: 4 }]);
    expect(p.info.title).toBe('vals');
    // Es un proyecto como otro: al leerlo se queda igual.
    expect(readProject(JSON.parse(JSON.stringify(p)))).toEqual(readProject(p));
    expect(readProject(p).patterns).toHaveLength(5);
    expect(() => midiToProject({ ...file, parts: [] }, '')).toThrow();
  });
  test('sus notas para un canal: por orden, sin repetir las que coinciden, y lo que no cabe en un patrón se corta', () => {
    const { notes, cut } = notesOf([
      { name: '', channel: 0, program: 0, notes: [{ start: 8, length: 4, note: 64, velocity: 127 }, { start: 0, length: 4, note: 60, velocity: 127 }, { start: 510, length: 8, note: 62, velocity: 127 }] },
      { name: '', channel: 1, program: 0, notes: [{ start: 0, length: 6, note: 60, velocity: 100 }, { start: 600, length: 1, note: 60, velocity: 100 }] },
    ]);
    expect(notes).toEqual([[0, 6, 60], [8, 4, 64], [510, 2, 62]].map(([start, length, note]) => ({ start, length, note, fine: 0, velocity: 1, pan: 0 })));
    expect(cut).toBe(true);
    expect(notesOf(file.parts.slice(1)).cut).toBe(false);
  });
  test('ida y vuelta: las mismas notas, el mismo tempo y el mismo compás', () => {
    const back = projectToMidi(midiToProject(file, 'vals'), 'vals');
    expect(back.title).toBe('vals');
    expect(back.parts.map((p) => [p.name, p.channel, p.notes.length])).toEqual([['Melodía', 0, 2], ['Kick', 9, 1], ['Snare', 9, 1], ['Toms', 9, 1]]);
    expect(back.parts[0].notes).toEqual(file.parts[0].notes);
    expect(back.parts[1].notes[0]).toMatchObject({ note: 36, velocity: 127 });
    expect(back.parts[3].notes[0].note).toBe(45);
    expect(back.meters).toEqual(file.meters);
    expect(back.tempos.at(-1)).toEqual({ step: 64, bpm: 140 });
  });
  test('ida y vuelta: los instrumentos y la expresión', () => {
    const notes = [{ start: 0, length: 4, note: 60, velocity: 100 }];
    const levels = [{ step: 0, value: 0.2 }, { step: 4, value: 0.8 }, { step: 8, value: 0.4 }];
    const score: MidiFile = { ...file, parts: [40, 41, 42, 0].map((program, i) => ({ name: `Pista ${i}`, channel: i, program, volume: 102, pan: 64, notes, ...(i === 1 && { levels }) })) };
    const project = readProject(JSON.parse(JSON.stringify(midiToProject(readMidiFile(writeMidiFile(score)), 'vals'))));
    expect(project.lanes['c2.volume'].filter((_, i) => i % 2 === 0)).toEqual([0, 4, 8]);
    const back = readMidiFile(writeMidiFile(projectToMidi(project, 'vals')));
    expect(back.parts.map((p) => p.program)).toEqual([40, 41, 42, 0]);
    expect(back.parts[0].levels).toBeUndefined();
    back.parts[1].levels!.forEach(({ step, value }, i) => {
      expect(step).toBe(levels[i].step);
      expect(value).toBeCloseTo(levels[i].value, 1);
    });
    // Con otro preset ya es otro instrumento.
    project.channels[0].preset = markOf('trio.organ');
    project.channels[1].preset = markOf('trio.makinaBass3');
    expect(projectToMidi(project, 'vals').parts.map((p) => p.program)).toEqual([16, 38, 42, 0]);
  });
  test('un patrón solo, sin lo silenciado, y la batería, en su canal', () => {
    const p = defaultProject();
    p.patterns[0].notes = { 1: [[0, 0, 60, 0, 0.78, 0], [4, 0, 60, 0, 0.78, 0]], 2: [[4, 0, 60, 0, 0.78, 0]] };
    p.channels[1].muted = true;
    const { parts, tempos } = projectToMidi(p, 'x', 1);
    expect(parts).toEqual([{
      name: 'Kick', channel: 9, program: 0, volume: 99, pan: 64,
      notes: [{ start: 0, length: 1, note: 36, velocity: 99 }, { start: 4, length: 1, note: 36, velocity: 99 }],
    }]);
    expect(tempos).toEqual([{ step: 0, bpm: 130 }]);
  });
});
