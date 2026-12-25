import { expect, test } from 'vitest';
import { channelTarget, effectTarget, trackTarget } from '../../src/core/automation.ts';
import { handleOf, Knobs } from '../../src/core/knobs.ts';
import { Launcher } from '../../src/core/launcher.ts';
import { Mixer } from '../../src/core/mixer.ts';
import type { Channel } from '../../src/core/channel.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { createSynth } from '../../src/core/synth.ts';
import { ARP_TIME_MAX, NO_NOTE_FX } from '../../src/core/note-fx.ts';
import { GATE_MIN } from '../../src/core/project-state.ts';

const createMixer = () => new Mixer({ port: { onmessage: null, postMessage() {} } } as unknown as AudioWorkletNode);

test('cada mando se lee y se pone de 0 a 1, esté o no en pantalla', () => {
  const mixer = createMixer();
  const channel = {
    volume: 0.5, pan: -1, pitch: 0, muted: false, synth: createSynth('trio'),
    setSynth(changes: Record<string, number>) { this.synth = createSynth('trio', { ...this.synth.params, ...changes }); },
  };
  const of = (id: string) => handleOf(id, mixer, (n) => (n === 3 ? channel as unknown as Channel : undefined));
  expect(['volume', 'pan', 'pitch', 'muted'].map((p) => of(channelTarget(3, p))!.get())).toEqual([0.5, 0, 0.5, 0]);
  of(channelTarget(3, 'pan'))!.set(1);
  of(channelTarget(3, 'muted'))!.set(1);
  of(channelTarget(3, 'synth.cutoff'))!.set(0);
  expect([channel.pan, channel.muted, channel.synth.params.cutoff]).toEqual([1, true, 20]);
  expect(of(channelTarget(3, 'synth.cutoff'))!.get()).toBe(0);
  expect([of(channelTarget(4, 'pan')), of(channelTarget(3, 'synth.nada')), of(channelTarget(3, 'nada')), of('x'), of(effectTarget(1, 0, 'mix'))])
    .toEqual([undefined, undefined, undefined, undefined, undefined]);
  mixer.setEffect(1, 0, 'delay');
  of(effectTarget(1, 0, 'on'))!.set(0);
  expect([of(effectTarget(1, 0, 'on'))!.get(), mixer.tracks[1].effects[0]!.on]).toEqual([0, false]);
  of(effectTarget(1, 0, 'on'))!.set(1);
  of(effectTarget(1, 0, 'mix'))!.set(0.25);
  of(effectTarget(1, 0, 'feedback'))!.set(1);
  of(trackTarget(1, 'volume'))!.set(0.8);
  expect(mixer.tracks[1].effects[0]).toMatchObject({ mix: 0.25, params: { feedback: 1 } });
  expect([mixer.tracks[1].volume, of(trackTarget(1, 'separation'))!.get()]).toEqual([1, 0.5]);
});

test('el volumen general, el swing y los mandos de tiempo, arpegio y eco de un canal también', () => {
  const mixer = createMixer();
  const song = new Song();
  const channel = { time: { swing: 1, shift: 0 } as Channel['time'], noteFx: NO_NOTE_FX };
  const of = (id: string) => handleOf(id, mixer, (n) => (n === 3 ? channel as unknown as Channel : undefined), song);
  of('main.volume')!.set(0.5);
  of('main.swing')!.set(0.25);
  expect([mixer.volume, song.swing, of('main.volume')!.get()]).toEqual([0.5, 0.25, 0.5]);
  expect(handleOf('main.swing', mixer, () => undefined)).toBeUndefined();
  // Al máximo, el gate no limita.
  const gate = of(channelTarget(3, 'time.gate'))!;
  expect(gate.get()).toBe(1);
  gate.set(0);
  expect(channel.time).toEqual({ swing: 1, shift: 0, gate: GATE_MIN });
  gate.set(1);
  expect(channel.time).toEqual({ swing: 1, shift: 0 });
  of(channelTarget(3, 'time.shift'))!.set(0.5);
  expect(channel.time.shift).toBe(0.5);
  // Los tiempos del arpegio saltan entre los de su lista.
  of(channelTarget(3, 'arp.time'))!.set(1);
  of(channelTarget(3, 'echo.count'))!.set(0.5);
  expect([channel.noteFx.arp.time, channel.noteFx.echo.count]).toEqual([ARP_TIME_MAX, 5]);
  const pan = of(channelTarget(3, 'echo.pan'))!;
  const keep = pan.keep();
  pan.set(0);
  expect([channel.noteFx.echo.pan, pan.get()]).toEqual([-1, 0]);
  keep();
  expect(channel.noteFx.echo.pan).toBe(0);
  expect([of(channelTarget(3, 'arp.nada')), of(channelTarget(3, 'time.nada'))]).toEqual([undefined, undefined]);
});

const player = (): Player => ({ notes: [], length: 16, onNotesChange: () => {}, showNotes(n) { this.notes = n; }, setSequence() {} });

function setup() {
  const song = new Song();
  song.addChannel(player());
  const values: Record<string, number> = { a: 0.2, b: 0.6 };
  let now = 0;
  const knobs = new Knobs({
    song, now: () => now,
    handle(id) {
      if (!(id in values)) return undefined;
      const set = (v: number) => { values[id] = v; };
      return { get: () => values[id], set, keep() { const was = values[id]; return () => set(was); } };
    },
  });
  return { song, values, knobs, at(step: number) { now = step; knobs.tick(); } };
}

test('grabando, lo que se mueve queda en el patrón y el mando vuelve a como estaba', () => {
  const { song, values, knobs, at } = setup();
  knobs.move('a', 0.25);
  knobs.release('a');
  expect([values.a, song.current.lanes.size, knobs.last]).toEqual([0.25, 0, 'a']);
  // Uno que se acaba de mover y todavía no se ha dado por suelto se queda donde está.
  knobs.move('a', 0.3);
  knobs.record(0);
  at(4);
  knobs.move('a', 0.8);
  expect(values.a).toBe(0.8);
  at(6);
  knobs.move('a', 0.9);
  at(8);
  knobs.release('a');
  expect(values.a).toBe(0.3);
  expect(song.current.lanes.get('a')).toEqual([[0, 0.3], [4, 0.8], [6, 0.9]]);
  // Uno que se aguanta cuando se deja de grabar también se suelta.
  knobs.move('b', 1);
  knobs.finish();
  expect([values.b, song.current.lanes.get('b')]).toEqual([0.6, [[0, 0.6], [8, 1]]]);
  knobs.move('b', 0.1);
  expect(song.current.lanes.get('b')).toHaveLength(2);
});

test('en la cuenta atrás se apunta al principio, y en la canción, en la canción', () => {
  const { song, knobs, at } = setup();
  song.mode = 'song';
  knobs.record(16);
  at(10);
  knobs.move('a', 1);
  at(20);
  knobs.finish();
  expect([song.current.lanes.size, song.lanes.get('a')]).toEqual([0, [[0, 1]]]);
});

test('mientras suena, los mandos enseñan su movimiento; al cogerlos mandan ellos, y al parar vuelven', () => {
  const { song, values, knobs } = setup();
  const seen: string[][] = [];
  knobs.onShown = (ids) => seen.push(ids);
  song.current.lanes.set('a', [[0, 0.5], [8, 1]]);
  song.edited();
  expect([knobs.moves('a'), knobs.moves('b')]).toEqual([true, false]);
  expect(knobs.valueOf('a')).toBe(0.2);
  seen.splice(0);
  knobs.show(3);
  knobs.show(4);
  expect([knobs.valueOf('a'), seen]).toEqual([0.5, [['a']]]);
  knobs.show(9);
  expect(knobs.valueOf('a')).toBe(1);
  knobs.move('a', 0.4);
  knobs.show(10);
  expect([knobs.valueOf('a'), values.a]).toEqual([0.4, 0.4]);
  knobs.release('a');
  knobs.show(11);
  expect(knobs.valueOf('a')).toBe(1);
  seen.splice(0);
  knobs.show(undefined);
  expect([knobs.valueOf('a'), seen]).toEqual([0.4, [['a']]]);
});

test('lo que hay de antes es lo que se oía, no el valor fijo', () => {
  const { song, values, knobs, at } = setup();
  song.lanes.set('a', [[0, 0.9]]);
  song.current.lanes.set('a', [[0, 0.5]]);
  song.mode = 'song';
  song.place(song.current, 0, 0);
  song.lanes.clear();
  song.edited();
  knobs.show(2);
  knobs.record(0);
  at(4);
  knobs.move('a', 0.7);
  knobs.finish();
  // Sonaba el del patrón.
  expect([song.lanes.get('a'), values.a]).toEqual([[[0, 0.5], [4, 0.7]], 0.2]);
});

test('en directo, lo que se mueve queda apuntado con lo tocado, y el mando se queda donde se deja', () => {
  const { song, values, knobs, at } = setup();
  // Lo de antes de empezar no cuenta.
  knobs.move('b', 0.5);
  knobs.release('b');
  const live = song.live = new Launcher();
  at(4);
  knobs.move('a', 0.8);
  at(6);
  knobs.move('a', 0.9);
  at(8);
  knobs.release('a');
  expect([values.a, song.current.lanes.size, song.lanes.size]).toEqual([0.9, 0, 0]);
  at(20);
  knobs.move('a', 0.1);
  knobs.release('a');
  expect(values.a).toBe(0.1);
  expect([...live.moves]).toEqual([['a', [[0, 0.2], [4, 0.8], [6, 0.9], [20, 0.1]]]]);
  song.live = undefined;
  knobs.move('a', 0.3);
  knobs.release('a');
  expect(live.moves.get('a')).toHaveLength(4);
});

test('grabando una vuelta en directo, los mandos van a su patrón y dan la vuelta con él', () => {
  const { song, values, knobs, at } = setup();
  const live = song.live = new Launcher();
  const take = song.addPattern();
  const laps: number[] = [];
  knobs.record(32, { lanes: take.lanes, index: (step) => (step - 32) % 16, length: () => 16, onWrite: (step) => laps.push(step) });
  at(36);
  knobs.move('a', 0.8);
  at(40);
  knobs.release('a');
  at(50);
  knobs.move('a', 0.5);
  knobs.finish();
  expect(take.lanes.get('a')).toEqual([[0, 0.2], [2, 0.5], [4, 0.8]]);
  expect([values.a, live.moves.size, laps]).toEqual([0.2, 0, [36, 50]]);
});

test('el que sigue a un modulador se ve moverse, sin cambiar su valor ni lo que se graba, y en la mano manda ella', () => {
  const { values, knobs } = setup();
  const seen: string[][] = [];
  knobs.onShown = (ids) => seen.push(ids);
  knobs.follow('a', 0.7);
  knobs.follow('a', 0.7004);
  expect([knobs.movingTo('a'), values.a, knobs.valueOf('a'), seen]).toEqual([0.7, 0.2, 0.2, [['a']]]);
  knobs.move('a', 0.4);
  expect(knobs.movingTo('a')).toBe(undefined);
  knobs.release('a');
  expect(knobs.movingTo('a')).toBe(0.7);
  knobs.follow('a');
  expect([knobs.movingTo('a'), values.a]).toEqual([undefined, 0.4]);
});
