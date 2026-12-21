import { expect, test } from 'vitest';
import type { Point } from '../../src/core/automation.ts';
import { Midi } from '../../src/core/midi/midi.ts';
import { MidiSender, readMidiOut, type MidiPart } from '../../src/core/midi/sender.ts';
import { noteEvent, stepNote } from '../../src/core/notes.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { pack } from '../../src/core/step-sequencer.ts';
import { Transport } from '../../src/core/transport.ts';
import { installFakeMidi } from '../midi/fake-midi.ts';

/** Un paso, 0,1 s. Lo que suena ahora salió hace 20 ms. */
async function setup(changes: Partial<MidiPart> = {}, audible?: (time: number) => number) {
  const fake = installFakeMidi({});
  fake.plug('Sinte');
  fake.plug('Otro');
  const midi = new Midi(fake.navigator as Navigator);
  await midi.connectCable();
  const at = { currentTime: 10 };
  const transport = new Transport(at, 150);
  const note = (start: number, length: number, pitch: number) => noteEvent({ ...stepNote(start), length, note: pitch });
  const part: MidiPart = {
    midi: { output: 'Sinte', channel: 2 },
    playing: { events: pack([note(0, 0, 60), note(1, 4, 64), note(3, 1, 64)]), length: 16, offset: 0 },
    automation: { lanes: new Map(), length: 16, offset: 0 }, volume: 0.5, pan: 0, pitch: 0, ...changes,
  };
  const sender = new MidiSender({ outputs: () => midi.outputs, transport, parts: () => [part], heard: () => audible?.(at.currentTime) ?? at.currentTime - 0.02, now: () => at.currentTime * 1000 - 5000 });
  transport.onSegment = (s) => sender.follow(s);
  return {
    fake, midi, transport, sender, part, at,
    /** Lo recibido desde la última vez, con la hora en pasos desde el primero. */
    heard: () => fake.received.splice(0).map(({ name, data, time }) => [name, Math.round((time - 5050) / 10) / 10, ...data]),
    pass(seconds: number) {
      for (let left = Math.round(seconds * 40); left > 0; left--) {
        at.currentTime += 0.025;
        sender.tick(0.15);
      }
    },
  };
}

test('las notas salen a su hora, con su fuerza, y cada una se suelta una sola vez', async () => {
  const { transport, pass, heard } = await setup();
  transport.play();
  pass(1);
  // El paso del rack dura uno. La que se repite antes de acabar se suelta para volver a sonar.
  expect(heard()).toEqual([
    ['Sinte', 0, 0x92, 60, 99], ['Sinte', 1, 0x82, 60, 64], ['Sinte', 1, 0x92, 64, 99],
    ['Sinte', 3, 0x82, 64, 64], ['Sinte', 3, 0x92, 64, 99], ['Sinte', 4, 0x82, 64, 64],
  ]);
  pass(0.75);
  expect(heard()).toEqual([['Sinte', 16, 0x92, 60, 99], ['Sinte', 17, 0x82, 60, 64], ['Sinte', 17, 0x92, 64, 99]]);
  // Al parar, lo que suena se suelta, también lo que ya iba de camino.
  transport.stop();
  expect(heard().map(([, , ...data]) => data)).toEqual([[0x82, 64, 64]]);
  pass(1);
  expect(heard()).toEqual([]);
});

test('el reloj del audio que va a saltos o se lee tarde no mueve las notas', async () => {
  // Como en Firefox: avanza de 10 en 10 ms, y alguna vez la página tarda en leerlo y le sale 20 ms atrasado.
  let reads = 0;
  const audible = (time: number) => Math.floor(time * 100) / 100 - 0.02 - (++reads % 5 === 0 ? 0.02 : 0);
  const { transport, pass, fake } = await setup({}, audible);
  transport.play();
  pass(1);
  const times = fake.received.splice(0).map(({ time }) => time);
  const steps = times.map((time) => (time - times[0]) / 100);
  expect(steps.length).toBeGreaterThan(4);
  // Donde cae cada una, en pasos: siempre en un paso justo. Al empezar puede errar en algo menos de un salto.
  for (const step of steps) expect(Math.abs(step - Math.round(step))).toBeLessThan(0.06);
});

test('sigue los cambios de tempo, y sin equipo no falla', async () => {
  const { transport, pass, heard, fake, part } = await setup();
  transport.play(0);
  pass(0.1);
  transport.bpm = 75;
  pass(1);
  const times = heard().filter(([, , status]) => status === 0x92).map(([, at]) => at as number);
  expect(times[0]).toBe(0);
  // Del paso 1 al 3, con los pasos el doble de largos.
  expect(times[2] - times[1]).toBeGreaterThan(3.3);
  fake.unplug('Sinte');
  pass(4);
  expect(heard()).toEqual([]);
  (part as { midi?: unknown }).midi = undefined;
  pass(4);
  transport.stop();
  expect(heard()).toEqual([]);
});

test('el reloj: 24 por negra, con principio, posición y final, a todos los equipos', async () => {
  const { sender, transport, pass, heard } = await setup({ midi: undefined });
  sender.clock = true;
  transport.play();
  pass(0.8);
  const all = heard();
  expect(all.filter(([name]) => name === 'Sinte')).toHaveLength(all.length / 2);
  const mine = all.filter(([name]) => name === 'Otro').map(([, at, status]) => [at, status]);
  expect(mine[0][1]).toBe(0xfa);
  expect(mine[1]).toEqual([0, 0xf8]);
  expect(mine.slice(1).every(([, status]) => status === 0xf8)).toBe(true);
  expect(mine[25]).toEqual([4, 0xf8]);
  transport.stop();
  expect(heard()).toEqual([['Sinte', expect.any(Number), 0xfc], ['Otro', expect.any(Number), 0xfc]]);
  transport.play(130);
  pass(0.05);
  expect(heard().filter(([name]) => name === 'Otro').map(([, , ...data]) => data).slice(0, 3)).toEqual([[0xf2, 2, 1], [0xfb], [0xf8]]);
});

test('el volumen, el balance y el tono grabados van al equipo, el canal callado no toca, y al parar vuelve a su sitio', async () => {
  const lanes = new Map<string, Point[]>([['volume', [[0, 1], [4, 0]]], ['pan', [[2, 1]]], ['pitch', [[1, 1]]], ['muted', [[0, 0], [2, 1]]]]);
  const { transport, pass, heard } = await setup({ automation: { lanes, length: 16, offset: 0 }, midi: { output: 'Sinte', channel: 0, program: 12 } });
  transport.play();
  pass(0.8);
  const all = heard().map(([, at, ...data]) => [at, ...data]);
  expect(all.filter(([, status]) => status === 0xc0)).toHaveLength(1);
  expect(all.filter(([, status]) => (status as number) === 0xb0)).toEqual([[0, 0xb0, 7, 127], [2, 0xb0, 10, 127], [4, 0xb0, 7, 0]]);
  expect(all.filter(([, status]) => status === 0xe0)).toEqual([[1, 0xe0, 127, 127]]);
  expect(all.filter(([, status]) => status === 0x90)).toHaveLength(2);
  transport.stop();
  expect(heard().map(([, , ...data]) => data).filter(([s]) => s !== 0x80)).toEqual([[0xb0, 7, 64], [0xb0, 10, 64], [0xe0, 0, 64]]);
});

test('el equipo de un canal se guarda con el proyecto', () => {
  expect(readMidiOut({ output: 'x', channel: 3, program: 200 })).toEqual({ output: 'x', channel: 3 });
  expect(readMidiOut({ channel: 99 })).toEqual({ output: '', channel: 0 });
  expect(readMidiOut(null)).toBeUndefined();
  const state = defaultProject();
  state.channels[0].midi = { output: 'Sinte', channel: 9, program: 4 };
  const read = readProject(state);
  expect([read.channels[0].midi, read.channels[1].midi]).toEqual([{ output: 'Sinte', channel: 9, program: 4 }, undefined]);
});

test('lo que se añade o se enciende a mitad entra donde va la canción, sin lo de antes', async () => {
  const { part, sender, transport, pass, heard } = await setup({ midi: undefined });
  transport.play();
  pass(1);
  expect(heard()).toEqual([]);
  (part as { midi?: unknown }).midi = { output: 'Sinte', channel: 2 };
  pass(0.7);
  expect(heard().map(([, at, status]) => [at, status])).toEqual([[16, 0x92], [17, 0x82], [17, 0x92]]);
  sender.clock = true;
  pass(0.1);
  expect(heard().filter(([name]) => name === 'Otro').map(([, , ...data]) => data[0]).slice(0, 3)).toEqual([0xf2, 0xfb, 0xf8]);
  sender.clock = false;
  pass(0.1);
  expect(heard().filter(([name, , status]) => name === 'Otro' && status === 0xfc)).toHaveLength(1);
  transport.stop();
  expect(heard().filter(([, , status]) => status === 0xfc)).toEqual([]);
});

test('si la página se queda parada, al volver no suelta de golpe lo que se perdió', async () => {
  const { at, transport, sender, pass, heard } = await setup();
  transport.play();
  pass(0.5);
  heard();
  at.currentTime += 1.5;
  sender.tick(0.15);
  expect(heard().filter(([, , status]) => status === 0x92)).toEqual([]);
});
