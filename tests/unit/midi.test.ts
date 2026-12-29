import { expect, test, vi } from 'vitest';
import { BleClock, createBleDecoder, encodeBle } from '../../src/core/midi/ble.ts';
import { Midi, type MidiEvent } from '../../src/core/midi/midi.ts';
import { controlChange, noteOff, noteOn, notePressure, parseMidi, pitchBend } from '../../src/core/midi/messages.ts';
import { LivePlayer, touched, type Playable } from '../../src/core/midi/live-player.ts';
import { installFakeMidi } from '../midi/fake-midi.ts';

test('los mensajes se entienden, y lo que no es nuestro se ignora', () => {
  const read = (...bytes: number[]) => parseMidi(Uint8Array.from(bytes));
  expect(read(0x93, 60, 100)).toEqual({ type: 'on', channel: 3, note: 60, velocity: 100 });
  expect(read(0x80, 60, 64)).toEqual({ type: 'off', channel: 0, note: 60 });
  // Muchos teclados sueltan así.
  expect(read(0x90, 60, 0)).toEqual({ type: 'off', channel: 0, note: 60 });
  expect(read(0xb1, 64, 127)).toEqual({ type: 'control', channel: 1, control: 64, value: 127 });
  expect(read(0xe0, 0, 64)).toEqual({ type: 'bend', channel: 0, value: 0 });
  expect(read(0xe0, 0x7f, 0x7f)).toEqual({ type: 'bend', channel: 0, value: 1 });
  expect(read(0xe0, 0, 0)).toEqual({ type: 'bend', channel: 0, value: -1 });
  for (const other of [[], [0xf8], [0xfe], [0xf0, 1, 2, 0xf7], [0xc0, 5], [0x90, 60], [60, 100]]) expect(read(...other), String(other)).toBeUndefined();
  expect(parseMidi(Uint8Array.from(noteOn(2, 61, 90)))).toEqual({ type: 'on', channel: 2, note: 61, velocity: 90 });
  expect(parseMidi(Uint8Array.from(noteOff(2, 61)))).toEqual({ type: 'off', channel: 2, note: 61 });
  expect(parseMidi(Uint8Array.from(notePressure(9, 49, 127)))).toEqual({ type: 'pressure', channel: 9, note: 49, value: 127 });
  expect(parseMidi(Uint8Array.from(controlChange(2, 7, 200)))).toEqual({ type: 'control', channel: 2, control: 7, value: 127 });
  for (const v of [-1, 0, 1]) expect(parseMidi(Uint8Array.from(pitchBend(0, v)))).toMatchObject({ value: v });
});

test('Bluetooth: un paquete puede traer varios mensajes, y partirlos', () => {
  const decode = createBleDecoder();
  const read = (...bytes: number[]) => decode(Uint8Array.from(bytes)).map((m) => [m.time, ...m.data]);
  // Uno solo: la hora va en 6 bits y 7 bits.
  expect(read(0x81, 0x85, 0x90, 60, 100)).toEqual([[128 + 5, 0x90, 60, 100]]);
  // Dos, cada uno con su hora; y otro sin repetir el estado, con hora y sin ella.
  expect(read(0x80, 0x81, 0x90, 60, 100, 0x83, 0x90, 64, 101)).toEqual([[1, 0x90, 60, 100], [3, 0x90, 64, 101]]);
  expect(read(0x80, 0x81, 0x90, 60, 100, 64, 101, 0x84, 67, 102)).toEqual([[1, 0x90, 60, 100], [1, 0x90, 64, 101], [4, 0x90, 67, 102]]);
  // La parte baja de la hora da la vuelta dentro del paquete.
  expect(read(0x80, 0xff, 0x90, 60, 100, 0x81, 0x80, 60, 0)).toEqual([[127, 0x90, 60, 100], [129, 0x80, 60, 0]]);
  // De dos bytes, y el reloj en medio.
  expect(read(0x80, 0x81, 0xc0, 5, 0x82, 0xf8, 0x83, 0x90, 60, 1)).toEqual([[1, 0xc0, 5], [2, 0xf8], [3, 0x90, 60, 1]]);
  // Un mensaje largo del fabricante, partido en dos paquetes, se salta sin perder lo que sigue.
  expect(read(0x80, 0x81, 0xf0, 1, 2, 3)).toEqual([]);
  expect(read(0x80, 4, 5, 0x82, 0xf7, 0x83, 0x90, 62, 80)).toEqual([[3, 0x90, 62, 80]]);
  // Cortado o sin sentido, no se inventa nada.
  for (const bad of [[], [0x80], [0x80, 0x81], [0x80, 0x81, 0x90, 60], [1, 2, 3]]) expect(read(...bad), String(bad)).toEqual([]);
  expect([...encodeBle([0x90, 60, 100], 133)]).toEqual([0x81, 0x85, 0x90, 60, 100]);
});

test('Bluetooth: la hora del teclado quita los tirones de la radio', () => {
  const clock = new BleClock();
  // El teclado toca cada 100 ms; los paquetes llegan con entre 5 y 20 ms de más.
  const late = [5, 20, 8, 15, 5, 19];
  const times = late.map((d, i) => clock.toLocal((8100 + i * 100) % 8192, 50000 + i * 100 + d));
  expect(times).toEqual(late.map((_, i) => 50005 + i * 100));
  // Uno que no sabe la hora manda siempre la misma: vale la de llegada.
  const dumb = new BleClock();
  expect([1000, 1500, 2730].map((at) => dumb.toLocal(0, at))).toEqual([1000, 1500, 2730]);
});

const heard = (midi: Midi) => {
  const all: MidiEvent[] = [];
  midi.onMessage = (e) => all.push(e);
  return all;
};

test('por cable: se conecta, se oye, y se enchufa y desenchufa en marcha', async () => {
  const fake = installFakeMidi({});
  fake.plug('Teclado');
  const midi = new Midi(fake.navigator as Navigator);
  expect(midi.supports).toEqual({ cable: true, bluetooth: true });
  const changed = vi.fn();
  midi.onChange = changed;
  const all = heard(midi);
  fake.play('Teclado', 0x90, 60, 100);
  expect(all).toEqual([]);
  await midi.connectCable();
  fake.play('Teclado', 0x90, 60, 100);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ message: { type: 'on', note: 60, velocity: 100 }, input: { name: 'Teclado', kind: 'cable' } });
  expect(Math.abs(all[0].time - performance.now())).toBeLessThan(50);
  expect(midi.outputs.map((o) => o.name)).toEqual(['Teclado']);

  fake.plug('Otro');
  expect(changed).toHaveBeenCalled();
  expect(midi.inputs.map((i) => i.name)).toEqual(['Teclado', 'Otro']);
  fake.play('Otro', 0xb0, 1, 5);
  expect(all).toHaveLength(2);
  fake.unplug('Teclado');
  expect(midi.inputs.map((i) => i.name)).toEqual(['Otro']);
  // Pedirlo otra vez no duplica nada.
  await midi.connectCable();
  fake.play('Otro', 0xb0, 1, 6);
  expect(all).toHaveLength(3);

  midi.outputs[0].send([0x90, 60, 1], 1234);
  expect(fake.received).toEqual([{ name: 'Otro', data: [0x90, 60, 1], time: 1234 }]);
});

test('sin permiso o sin navegador que valga, lo dice', async () => {
  const fake = installFakeMidi({});
  fake.refuse = true;
  await expect(new Midi(fake.navigator as Navigator).connectCable()).rejects.toThrow();
  const bare = new Midi({} as Navigator);
  expect(bare.supports).toEqual({ cable: false, bluetooth: false });
  await expect(bare.connectCable()).rejects.toThrow();
  await expect(bare.connectBluetooth()).rejects.toThrow();
});

test('por Bluetooth: entra, sale de uno en uno, y vuelve si se corta', async () => {
  const fake = installFakeMidi({});
  fake.nearby('Aire');
  const midi = new Midi(fake.navigator as Navigator, [5, 5]);
  const all = heard(midi);
  await midi.connectBluetooth();
  expect(midi.inputs.map((i) => [i.name, i.kind])).toEqual([['Aire', 'bluetooth']]);
  fake.play('Aire', 0x90, 60, 100);
  fake.packet('Aire', 0x80, 0x81, 0x80, 60, 0, 0x82, 0xb0, 64, 127);
  expect(all.map((e) => e.message.type)).toEqual(['on', 'off', 'control']);
  for (const note of [60, 64, 67]) midi.outputs[0].send([0x90, note, 100]);
  await expect.poll(() => fake.received.map((r) => r.data[1])).toEqual([60, 64, 67]);

  fake.lose('Aire', true);
  await expect.poll(() => midi.inputs.length).toBe(1);
  fake.play('Aire', 0x90, 62, 100);
  await expect.poll(() => all.length).toBe(4);
  fake.lose('Aire', false);
  await expect.poll(() => midi.inputs.length).toBe(0);
  expect(midi.outputs).toEqual([]);
});

function player() {
  const log: unknown[][] = [];
  const make = (name: string): Playable => ({
    noteOn: (note, o) => log.push([name, 'on', note, Math.round((o?.velocity ?? 1) * 100) / 100]),
    noteOff: (note) => log.push([name, 'off', note]),
    wheel: 0,
  });
  const [a, b] = [make('a'), make('b')];
  let target: Playable | undefined = a;
  const live = new LivePlayer(() => target);
  return { log, live, a, b, choose: (t: Playable | undefined) => { target = t; } };
}

test('tocar: la fuerza, y soltar en el canal donde se pulsó', () => {
  const { log, live, b, choose } = player();
  live.receive({ type: 'on', channel: 0, note: 60, velocity: 127 }, 1);
  choose(b);
  live.receive({ type: 'on', channel: 0, note: 64, velocity: 99 }, 2);
  live.receive({ type: 'off', channel: 0, note: 60 }, 3);
  live.receive({ type: 'off', channel: 0, note: 99 }, 3);
  // La fuerza 99 es la de fábrica: suena como una nota normal.
  expect(log).toEqual([['a', 'on', 60, 1.28], ['b', 'on', 64, 1], ['a', 'off', 60]]);
  live.release();
  expect(log.at(-1)).toEqual(['b', 'off', 64]);
  choose(undefined);
  expect(() => live.receive({ type: 'on', channel: 0, note: 60, velocity: 1 }, 1)).not.toThrow();
});

test('tocar: el pedal aguanta lo que se suelta, y la rueda mueve el tono', () => {
  const { log, live, a } = player();
  const pedal = (value: number) => live.receive({ type: 'control', channel: 0, control: 64, value }, 0);
  live.receive({ type: 'on', channel: 0, note: 60, velocity: 99 }, 0);
  pedal(127);
  live.receive({ type: 'off', channel: 0, note: 60 }, 0);
  live.receive({ type: 'on', channel: 0, note: 62, velocity: 99 }, 0);
  expect(log).toHaveLength(2);
  // Repetida con el pedal, la de antes se suelta primero.
  live.receive({ type: 'on', channel: 0, note: 60, velocity: 99 }, 0);
  expect(log.slice(2)).toEqual([['a', 'off', 60], ['a', 'on', 60, 1]]);
  live.receive({ type: 'off', channel: 0, note: 60 }, 0);
  pedal(0);
  // La que sigue pulsada, sigue.
  expect(log.slice(4)).toEqual([['a', 'off', 60]]);
  live.receive({ type: 'bend', channel: 0, value: 0.5 }, 0);
  expect(a.wheel).toBe(0.5);
  live.receive({ type: 'control', channel: 0, control: 123, value: 0 }, 0);
  expect(log.slice(5)).toEqual([['a', 'off', 62]]);
});

test('tocar: la sensibilidad cambia la fuerza, y el transporte, la nota; lo pulsado se suelta donde sonó', () => {
  const { log, a } = player();
  const feel = { touch: 'normal' as Parameters<typeof touched>[1], transpose: 0 };
  const live = new LivePlayer(() => a, () => feel);
  const press = (note: number, velocity: number) => live.receive({ type: 'on', channel: 0, note, velocity }, 0);
  feel.transpose = 12;
  press(60, 99);
  // Cambiado con la tecla pulsada: se suelta la que sonaba.
  feel.transpose = -3;
  live.receive({ type: 'off', channel: 0, note: 60 }, 0);
  press(60, 99);
  expect(log).toEqual([['a', 'on', 72, 1], ['a', 'off', 72], ['a', 'on', 57, 1]]);
  // Lo que se sale del teclado no suena, ni se suelta.
  press(1, 99);
  live.receive({ type: 'off', channel: 0, note: 1 }, 0);
  expect(log).toHaveLength(3);

  // Los extremos no se mueven, y en medio, cada una a su lado.
  for (const kind of ['soft', 'normal', 'hard'] as const) {
    expect(touched(127, kind)).toBe(127);
    expect(touched(1, kind)).toBeGreaterThanOrEqual(1);
  }
  expect(touched(50, 'normal')).toBe(50);
  expect(touched(50, 'soft')).toBeGreaterThan(65);
  expect(touched(50, 'hard')).toBeLessThan(35);
  expect([1, 60, 127].map((v) => touched(v, 'fixed'))).toEqual([99, 99, 99]);
});

test('tocar: cada canal MIDI va por su cuenta, a quien le toque, con su pedal y su rueda', () => {
  const { log, a, b } = player();
  const live = new LivePlayer((channel) => (channel === 9 ? b : a));
  live.receive({ type: 'on', channel: 0, note: 60, velocity: 99 }, 0);
  live.receive({ type: 'on', channel: 9, note: 60, velocity: 99 }, 0);
  live.receive({ type: 'control', channel: 0, control: 64, value: 127 }, 0);
  live.receive({ type: 'bend', channel: 9, value: 0.5 }, 0);
  expect([a.wheel, b.wheel]).toEqual([0, 0.5]);
  // El pedal del otro no lo aguanta.
  live.receive({ type: 'off', channel: 9, note: 60 }, 0);
  live.receive({ type: 'off', channel: 0, note: 60 }, 0);
  expect(log).toEqual([['a', 'on', 60, 1], ['b', 'on', 60, 1], ['b', 'off', 60]]);
  live.reset();
  expect(log.at(-1)).toEqual(['a', 'off', 60]);
  expect(b.wheel).toBe(0);
});
