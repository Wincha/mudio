import { expect, test } from 'vitest';
import {
  channelTarget, compileChannel, compileMixer, effectTarget, KnobRecorder, mainTarget, paintLane, OPS, parseTarget, readLanes, splitLanes, STRIDE, trackTarget, valueAt,
  type Lanes, type Point,
} from '../../src/core/automation.ts';
import { AutomationPlayer } from '../../src/core/automation-player.ts';
import { createEffect } from '../../src/core/effects.ts';
import { stepNote } from '../../src/core/notes.ts';
import { defaultProject, readProject, restoreSong } from '../../src/core/project-state.ts';
import { Song, type Player } from '../../src/core/song.ts';
import { createSynth, SYNTHS } from '../../src/core/synth.ts';

const commands = (events: Float64Array) => Array.from({ length: events.length / STRIDE }, (_, i) => [...events.slice(i * STRIDE, (i + 1) * STRIDE)].map((x) => Math.round(x * 1000) / 1000));

test('cada mando tiene su identificador', () => {
  expect(parseTarget(channelTarget(3, 'volume'))).toEqual({ channel: 3, param: 'volume' });
  expect(parseTarget(channelTarget(3, 'synth.cutoff'))).toEqual({ channel: 3, param: 'synth.cutoff' });
  expect(parseTarget(trackTarget(5, 'pan'))).toEqual({ track: 5, param: 'pan' });
  expect(parseTarget(effectTarget(5, 2, 'size'))).toEqual({ track: 5, slot: 2, param: 'size' });
  for (const bad of ['', 'x', 'c.volume', 't5.fx12.size', 't900.pan', 'c1', '__proto__']) expect(parseTarget(bad), bad).toBeUndefined();
});

test('el volumen general y el swing de la canción también tienen identificador', () => {
  expect(parseTarget(mainTarget('volume'))).toEqual({ main: true, param: 'volume' });
  expect(parseTarget('main.swing')).toEqual({ main: true, param: 'swing' });
  for (const bad of ['main.nada', 'main', 'main.volume.x']) expect(parseTarget(bad), bad).toBeUndefined();
  expect(parseTarget(channelTarget(3, 'time.gate'))).toEqual({ channel: 3, param: 'time.gate' });
  const { channels, mixer } = splitLanes(new Map([[mainTarget('volume'), [[0, 1]]], [mainTarget('swing'), [[0, 1]]], [channelTarget(2, 'arp.time'), [[0, 1]]]]));
  expect([...mixer.keys()]).toEqual(['main.volume', 'main.swing']);
  expect([...channels.get(2)!.keys()]).toEqual(['arp.time']);
  // El general lo pone el motor; el swing, la canción al compilar.
  const lanes: Lanes = new Map([[mainTarget('volume'), [[4, 0.5]]], [mainTarget('swing'), [[0, 1]]]]);
  expect(commands(compileMixer([], 150, lanes, 0.8))).toEqual([[0, OPS.volume, 0.8, 0, 0], [4, OPS.volume, 0.5, 0, 0]]);
});

const settings = { volume: 1, pan: 0, pitch: 0, pitchRange: 12, muted: false, synth: undefined };

test('los eventos de un canal pasan a números del motor, y siempre hay un valor al principio', () => {
  // Volumen y balance salen juntos: son las mismas dos ganancias.
  expect(commands(compileChannel(settings, new Map([['volume', [[4, 0.5]]], ['pan', [[0, 0.5], [8, 1]]]])))).toEqual([
    [0, OPS.gains, 1, 1, 0], [4, OPS.gains, 0.25, 0.25, 0], [8, OPS.gains, 0, 0.25, 0]]);
  // El tono, como desvío del que tiene el canal.
  expect(commands(compileChannel({ ...settings, pitch: 0.5 }, new Map([['pitch', [[2, 1]]]])))).toEqual([[0, OPS.bend, 0, 0, 0], [2, OPS.bend, 6, 0, 0]]);
  expect(commands(compileChannel(settings, new Map([['muted', [[2, 1]]]])))).toEqual([[0, OPS.mute, 0, 0, 0], [2, OPS.mute, 1, 0, 0]]);
  const synth = createSynth('trio');
  const cutoff = SYNTHS.trio.params.findIndex((p) => p.id === 'cutoff');
  expect(commands(compileChannel({ ...settings, synth }, new Map([['synth.cutoff', [[0, 0], [1, 1]]], ['synth.nada', [[0, 1]]]]))))
    .toEqual([[0, OPS.synth, cutoff, 20, 0], [1, OPS.synth, cutoff, 20000, 0]]);
  // Si ya no es ese instrumento, se ignora.
  expect(compileChannel(settings, new Map([['synth.cutoff', [[0, 0]]]]))).toHaveLength(0);
});

test('los de una pista y sus efectos, también', () => {
  const song = new Song();
  expect(song.current.lanes.size).toBe(0);
  const plain = { name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [], effects: [] };
  const tracks = [plain, { ...plain, effects: [undefined, createEffect('delay')] }];
  const lanes: Lanes = new Map([
    [trackTarget(1, 'volume'), [[0, 0.8]]], [effectTarget(1, 1, 'feedback'), [[2, 0.5]]], [effectTarget(1, 1, 'mix'), [[0, 0.5]]],
    [effectTarget(1, 1, 'time'), [[0, 1]]], [effectTarget(1, 0, 'mix'), [[0, 1]]], [trackTarget(90, 'pan'), [[0, 1]]],
  ]);
  expect(commands(compileMixer(tracks, 150, lanes))).toEqual([
    [0, OPS.trackLeft, 1, 1, 0], [0, OPS.trackRight, 1, 0, 1], [0, OPS.effect, 11, 1, 0.4], [0, OPS.wet, 11, 0.5, 0],
    // El tiempo va en pasos, y el motor lo quiere en segundos.
    [0, OPS.effect, 11, 0, 1.6], [2, OPS.effect, 11, 1, 0.5]]);
});

test('el reproductor pone cada valor en su sitio, y al empezar por la mitad, el que tocaba', () => {
  const seen: number[][] = [];
  const player = new AutomationPlayer(1000, (op, a, b, c) => seen.push([op, a, b, c]));
  const events = compileChannel({ ...settings, synth: createSynth('trio') }, new Map([['volume', [[0, 1], [8, 0.5], [12, 0]]]]));
  player.set({ events, length: 16, offset: 0 });
  player.follow({ time: 0, step: 10, stepSeconds: 0.1 });
  expect(seen.splice(0)).toEqual([[OPS.gains, 0.25, 0.25, 0]]);
  player.process(0, 199);
  expect(seen).toEqual([]);
  player.process(199, 10);
  expect(seen.splice(0)).toEqual([[OPS.gains, 0, 0, 0]]);
  // Lo que manda la interfaz no puede pisarlo.
  player.again();
  expect(seen.splice(0)).toEqual([[OPS.gains, 0, 0, 0]]);
  player.process(209, 400);
  expect(seen.splice(0)).toEqual([[OPS.gains, 1, 1, 0]]);
  // Cambiarlo en marcha pone el valor de ahora.
  player.set({ events: compileChannel(settings, new Map([['pan', [[0, 1], [10, 0]]]])), length: 16, offset: 0 });
  expect(seen.splice(0)).toEqual([[OPS.gains, 0, 1, 0]]);
  player.follow(null);
  player.again();
  player.process(700, 1000);
  expect(seen).toEqual([]);
});

/** Graba en un carril de una vuelta de 16 pasos. */
function take(points: Point[] = []) {
  const lanes: Lanes = points.length ? new Map([['x', points]]) : new Map();
  const recorder = new KnobRecorder({ lanes, index: (step) => step % 16, length: () => 16 });
  return { recorder, points: () => lanes.get('x') };
}

test('grabar un mando: apunta cómo estaba, cada movimiento, y borra lo que había debajo', () => {
  const a = take();
  a.recorder.write('x', 0.7, 2, 0.5);
  a.recorder.write('x', 0.8, 3, 0.5);
  a.recorder.release('x', 4);
  expect(a.points()).toEqual([[0, 0.5], [2, 0.7], [3, 0.8]]);

  const b = take([[0, 0.1], [2, 0.2], [4, 0.4], [6, 0.6], [12, 0.9]]);
  b.recorder.write('x', 1, 3, 0);
  // Aguantarlo quieto también es grabar.
  b.recorder.tick(7);
  b.recorder.release('x', 8);
  expect(b.points()).toEqual([[0, 0.1], [2, 0.2], [3, 1], [12, 0.9]]);

  // Al dar la vuelta, el principio se queda con lo que había en la mano.
  const c = take([[0, 0.1], [1, 0.2], [5, 0.5]]);
  c.recorder.write('x', 1, 15, 0);
  c.recorder.tick(18);
  c.recorder.release('x', 18);
  expect(c.points()).toEqual([[0, 1], [5, 0.5], [15, 1]]);
  // Dos muy seguidos son uno.
  c.recorder.write('x', 0.3, 22, 0);
  c.recorder.write('x', 0.4, 22.01, 0);
  c.recorder.finish(22.5);
  expect(c.points()).toEqual([[0, 1], [5, 0.5], [6.01, 0.4], [15, 1]]);
});

test('el valor en un momento es el último que hay antes', () => {
  const points: Point[] = [[0, 0.1], [4, 0.4], [8, 0.8]];
  expect([0, 3.9, 4, 100].map((step) => valueAt(points, step))).toEqual([0.1, 0.1, 0.4, 0.8]);
  expect(valueAt([[2, 1]], 1)).toBeUndefined();
});

const player = (): Player => ({ notes: [], length: 16, onNotesChange: () => {}, showNotes(n) { this.notes = n; }, setSequence() {} });

test('la canción junta los de sus clips, y los suyos propios mandan', () => {
  const s = new Song();
  let now: { lanes: Lanes; length: number } | undefined;
  s.onAutomation = (lanes, length) => { now = { lanes, length }; };
  const a = player();
  s.addChannel(a);
  s.current.lanes.set('c1.volume', [[0, 0.5], [20, 1]]);
  s.current.lanes.set('c1.pan', [[0, 0.5]]);
  s.edited();
  // Un patrón dura hasta su último evento.
  expect(now).toEqual({ lanes: new Map([['c1.volume', [[0, 0.5], [20, 1]]], ['c1.pan', [[0, 0.5]]]]), length: 32 });
  const clip = s.place(s.current, 0, 16);
  s.change(clip, { length: 16 });
  s.lanes.set('c1.pan', [[0, 0], [40, 1]]);
  s.mode = 'song';
  // Lo que se sale del clip o de la vuelta no cuenta.
  expect(now).toEqual({ lanes: new Map([['c1.volume', [[16, 0.5]]], ['c1.pan', [[0, 0]]]]), length: 32 });
  s.suspend('c1.pan', true);
  expect([...now!.lanes.keys()]).toEqual(['c1.volume']);
  s.suspend('c1.pan', false);
  const copy = s.clonePattern(s.current);
  expect(copy.lanes.get('c1.volume')).toEqual([[0, 0.5], [20, 1]]);
  s.renameLanes((id) => (id === 'c1.pan' ? 'c2.pan' : id.startsWith('c1.') ? undefined : id));
  expect([[...copy.lanes.keys()], [...s.lanes.keys()]]).toEqual([['c2.pan'], ['c2.pan']]);
});

test('se guardan con el proyecto, y los raros se corrigen', () => {
  const state = defaultProject();
  state.patterns[0].lanes = { 'c1.volume': [0, 0.5, 4, 1] };
  state.lanes = { 't1.volume': [0, 1] };
  const back = readProject(JSON.parse(JSON.stringify(state)));
  expect(back.patterns[0].lanes).toEqual({ 'c1.volume': [0, 0.5, 4, 1] });
  expect(back.lanes).toEqual({ 't1.volume': [0, 1] });
  const song = new Song();
  restoreSong(song, back, state.channels.map(player), 1);
  expect(song.current.lanes.get('c1.volume')).toEqual([[0, 0.5], [4, 1]]);
  expect(song.lanes.get('t1.volume')).toEqual([[0, 1]]);
  expect(readLanes({ 'c1.pan': [4, 2, 1, 'x', 2, 0.5, 3], mal: [0, 1], 'c1.volume': 'x', 't1.pan': [] })).toEqual({ 'c1.pan': [2, 0.5, 4, 1] });
  // Uno de antes no los trae.
  const { lanes: _, ...old } = defaultProject();
  expect(readProject({ ...old, version: 12 }).lanes).toEqual({});
  void stepNote;
});

test('dibujar sobre unos eventos cambia solo el trozo por el que se pasa', () => {
  const points: Point[] = [[0, 0.2], [4, 0.6], [10, 0.1]];
  expect(paintLane(points, 2, 4, 1, 0.5, 1, 16)).toEqual([[0, 0.2], [2, 1], [3, 0.75], [4, 0.5], [5, 0.6], [10, 0.1]]);
  // Hacia atrás es lo mismo.
  expect(paintLane(points, 4, 2, 0.5, 1, 1, 16)).toEqual([[0, 0.2], [2, 1], [3, 0.75], [4, 0.5], [5, 0.6], [10, 0.1]]);
  expect(paintLane(points, 15, 15, 1, 1, 1, 16)).toEqual([[0, 0.2], [4, 0.6], [10, 0.1], [15, 1]]);
  expect(paintLane([], 0, 8, 0, 1, 4, 16)).toEqual([[0, 0], [4, 0.5], [8, 1]]);
});

test('si el reloj retrocede un poco, lo último que se mueve sigue siendo lo último', () => {
  const { recorder, points } = take();
  recorder.write('x', 0.3, 5, 0.5);
  recorder.write('x', 0.1, 4.8, 0.5);
  recorder.release('x', 4.9);
  expect(points()).toEqual([[0, 0.5], [5, 0.1]]);
});

test('lo recién apuntado no se borra al seguir', () => {
  const { recorder, points } = take();
  recorder.write('x', 0.3, 5.0006, 0.5);
  recorder.tick(5.5);
  recorder.release('x', 6);
  expect(points()).toEqual([[0, 0.5], [5.001, 0.3]]);
  // Da igual por qué vuelta se vaya, aunque los decimales no salgan exactos.
  for (let at = 16.001; at < 400; at += 1.237) {
    const b = take();
    b.recorder.write('x', 0.3, at, 0.5);
    b.recorder.tick(at + 0.1);
    b.recorder.release('x', at + 0.2);
    expect(b.points()!.at(-1)![1], String(at)).toBe(0.3);
  }
});
