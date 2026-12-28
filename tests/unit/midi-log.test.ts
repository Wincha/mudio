import { expect, test, vi } from 'vitest';
import { hex, MidiLog, readEvent } from '../../src/core/midi/log.ts';
import { Midi } from '../../src/core/midi/midi.ts';
import { installFakeMidi } from '../midi/fake-midi.ts';

test('dice qué es cada mensaje, también los que mudio no usa', () => {
  expect(readEvent([0x90, 60, 100])).toEqual({ kind: 'on', channel: 1, value: 'C5 · 100' });
  expect(readEvent([0x91, 60, 0])).toEqual({ kind: 'off', channel: 2, value: 'C5' });
  expect(readEvent([0x8f, 61, 64])).toEqual({ kind: 'off', channel: 16, value: 'C#5' });
  expect(readEvent([0xb0, 74, 12])).toEqual({ kind: 'control', channel: 1, value: '74 = 12' });
  expect(readEvent([0xc3, 0])).toEqual({ kind: 'program', channel: 4, value: '1' });
  expect(readEvent([0xe0, 0, 64])).toEqual({ kind: 'bend', channel: 1, value: '0' });
  expect(readEvent([0xe0, 0x7f, 0x7f])).toMatchObject({ value: '8191' });
  expect(readEvent([0xd0, 9])).toEqual({ kind: 'channelPressure', channel: 1, value: '9' });
  expect(readEvent([0xf8])).toEqual({ kind: 'clock', value: '' });
  expect(readEvent([0xf0, 1, 2, 0xf7]).kind).toBe('sysex');
  expect(readEvent([0xf5]).kind).toBe('other');
  expect(hex([0x90, 5, 127])).toBe('90 05 7F');
});

test('guarda lo último, sin el reloj si no se pide, y se para', () => {
  const log = new MidiLog(10);
  const add = (data: number[], out = false) => log.add({ out, name: 'A', data, time: 0 });
  add([0xf8]);
  expect(log.last(5)).toEqual([]);
  log.pulses = true;
  add([0xf8]);
  expect(log.last(5)).toHaveLength(1);
  for (let i = 0; i < 100; i++) add([0x90, i, 1], i % 2 === 1);
  expect(log.last(3).map((t) => t.data[1])).toEqual([97, 98, 99]);
  expect(log.last(3, (t) => !t.out).map((t) => t.data[1])).toEqual([94, 96, 98]);
  expect(log.last(1000).length).toBeLessThanOrEqual(15);
  log.paused = true;
  add([0x90, 1, 1]);
  expect(log.last(1)[0].data[1]).toBe(99);
  log.clear();
  expect(log.last(1)).toEqual([]);
});

test('por ahí pasa todo lo que entra y lo que sale, con el nombre de su equipo', async () => {
  const fake = installFakeMidi({});
  const midi = new Midi(fake.navigator as Navigator);
  const traffic = vi.fn();
  midi.onTraffic = traffic;
  fake.plug('Teclado');
  await midi.connectCable();
  fake.play('Teclado', 0x90, 60, 100);
  fake.play('Teclado', 0xc0, 3);
  fake.play('Teclado', 0xf8);
  midi.outputs[0].send([0xb0, 7, 90], 1234);
  expect(traffic.mock.calls.map(([t]) => [t.out, t.name, t.data])).toEqual([
    [false, 'Teclado', [0x90, 60, 100]], [false, 'Teclado', [0xc0, 3]], [false, 'Teclado', [0xf8]], [true, 'Teclado', [0xb0, 7, 90]],
  ]);
  expect(traffic.mock.calls[3][0].time).toBe(1234);
});
