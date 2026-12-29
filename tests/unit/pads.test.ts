import { expect, test } from 'vitest';
import { LivePlayer, type Hittable } from '../../src/core/midi/live-player.ts';
import { generalPads } from '../../src/core/midi/song.ts';
import { readPads, withPad, withoutPad } from '../../src/core/pads.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';
import { NoteRecorder } from '../../src/core/recorder.ts';
import { ScoreLog } from '../../src/core/score-log.ts';
import type { PatternNote } from '../../src/core/notes.ts';

test('un golpe en un pad toca su canal, y no el elegido; las demás teclas, el elegido', () => {
  const log: unknown[] = [];
  const chosen = { wheel: 0, noteOn: (note: number) => log.push(['elegido', note]), noteOff: (note: number) => log.push(['suelta', note]) };
  const drum = (name: string): Hittable => ({ hit: (velocity, at) => log.push([name, Math.round(velocity * 100) / 100, at]), choke() {} });
  const [snare, clap] = [drum('caja'), drum('palmas')];
  const live = new LivePlayer(() => chosen, () => ({ touch: 'normal', transpose: 5 }), (channel, note) => (channel === 9 && note === 38 ? [snare, clap] : []));
  const send = (type: 'on' | 'off', channel: number, note: number, time: number) => live.receive({ type, channel, note, velocity: 99 } as never, time);
  send('on', 9, 38, 1);
  send('off', 9, 38, 2);
  send('on', 9, 38, 3);
  send('on', 0, 38, 4);
  send('off', 0, 38, 5);
  // Sin transportar: un pad es el que es.
  expect(log).toEqual([['caja', 1, 1], ['palmas', 1, 1], ['caja', 1, 3], ['palmas', 1, 3], ['elegido', 43], ['suelta', 43]]);
});

test('agarrar un plato lo apaga; apretar poco a poco un pad, o una tecla que no es de ninguno, no', () => {
  const log: string[] = [];
  const crash: Hittable = { hit: () => log.push('suena'), choke: () => log.push('se apaga') };
  const live = new LivePlayer(() => undefined, undefined, (channel, note) => (channel === 9 && note === 49 ? [crash] : []));
  const press = (note: number, value: number) => live.receive({ type: 'pressure', channel: 9, note, value }, 0);
  live.receive({ type: 'on', channel: 9, note: 49, velocity: 100 }, 0);
  press(49, 127);
  press(49, 127);
  press(49, 0);
  expect(log).toEqual(['suena', 'se apaga']);
  press(49, 127);
  expect(log).toHaveLength(3);
  press(49, 0);
  // La presión de un pad de goma sube por el camino.
  for (const v of [12, 40, 70, 127]) press(49, v);
  press(38, 127);
  expect(log).toHaveLength(3);
});

test('un pad es de un solo canal: al dárselo a otro, deja el de antes', () => {
  const rim = { channel: 9, note: 40 };
  let kit = withPad([[], [{ channel: 9, note: 38 }]], 0, rim);
  expect(kit).toEqual([[rim], [{ channel: 9, note: 38 }]]);
  kit = withPad(kit, 1, rim);
  expect(kit).toEqual([[], [{ channel: 9, note: 38 }, rim]]);
  // Otra vez el mismo no lo repite.
  expect(withPad(kit, 1, rim)).toEqual(kit);
  expect(withoutPad(kit[1], rim)).toEqual([{ channel: 9, note: 38 }]);
});

test('General MIDI: cada pieza con sus notas, una sola vez, y lo que no es batería se queda como estaba', () => {
  const kit = (sample: string, name = sample) => ({ sample, name, synth: undefined });
  const own = [{ channel: 0, note: 20 }];
  const all = [{ ...kit('kit:Kick') }, { ...kit('kit:Snare') }, { ...kit('kit:Snare'), name: 'Otra' }, { ...kit('kit:Hat') }, { ...kit('kit:Open Hat') }, { ...kit('empty', 'Bajo'), pads: own }];
  const pads = generalPads(all, 9).map((p) => p.map((x) => x.note));
  expect(pads).toEqual([[35, 36], [37, 38, 40], [], [42, 44], [26, 46], [20]]);
  expect(generalPads(all, 9)[0][0].channel).toBe(9);
});

test('un golpe se graba como un paso del rack, tanto grabando como al recuperar lo tocado', () => {
  const notes: PatternNote[] = [];
  const take = new NoteRecorder<string>({ from: 0, snap: 1, index: (s) => s % 16, length: () => 16, add: (_, n) => notes.push(n) });
  take.hit('caja', 60, 0.5, 4.2);
  take.hit('caja', 60, 0.6, 15.8);
  take.finish(17);
  expect(notes.map(({ start, length, velocity }) => [start, length, velocity])).toEqual([[4, 0, 0.5], [0, 0, 0.6]]);
  const log = new ScoreLog<string>();
  log.hit('caja', 60, 0.5, 1000);
  log.hit('caja', 60, 0.5, 1500);
  const [played] = log.takes(2000);
  expect(played.notes(125, 1).get('caja')!.map(({ start, length }) => [start, length])).toEqual([[0, 0], [4, 0]]);
});

test('los pads van en el proyecto, y lo que no vale se ignora', () => {
  const state = defaultProject();
  state.channels[0] = { ...state.channels[0], pads: [{ channel: 9, note: 36 }] };
  const read = readProject(JSON.parse(JSON.stringify(state)));
  expect(read.channels[0].pads).toEqual([{ channel: 9, note: 36 }]);
  expect(read.channels[1]?.pads).toBeUndefined();
  expect(readPads([{ channel: 16, note: 1 }, { channel: 0, note: 128 }, null, 3, { channel: 1, note: 2 }, { channel: 1, note: 2 }])).toEqual([{ channel: 1, note: 2 }]);
  expect(readPads('no')).toEqual([]);
});
