import { expect, test } from 'vitest';
import { CLIP_STRIDE, type ClipSequence } from '../../src/core/audio-clip.ts';
import { boundary, entry, Launcher, launchTracks, sceneAt, toPlaylist } from '../../src/core/launcher.ts';
import { stepNote, type PatternNote } from '../../src/core/notes.ts';
import { Song, type Clip, type Pattern, type Player } from '../../src/core/song.ts';
import { STRIDE, type Sequence } from '../../src/core/step-sequencer.ts';

const pattern = (id: number): Pattern => ({ id, name: `P${id}`, notes: new Map(), words: new Map(), lanes: new Map() });
const [a, b, c] = [1, 2, 3].map((id) => ({ pattern: pattern(id) }));
const sixteen = () => 16;
const brief = (clips: readonly Clip[]) => clips.map((x) => [x.pattern?.id, x.track, x.start, x.length]);

test('lo lanzado entra en el siguiente compás al que le da tiempo a llegar', () => {
  expect([boundary(0, 16, 0.5), boundary(-1, 16, 0.5), boundary(15, 16, 0.5), boundary(15.8, 16, 0.5), boundary(16, 16, 0), boundary(17, 4, 0.5)]).toEqual([16, 0, 16, 32, 16, 20]);
});

test('una pista toca uno cada vez, en vueltas, hasta que entra otro o se calla', () => {
  const l = new Launcher();
  l.press(0, a, 0, 0);
  l.press(1, c, 3, 16);
  expect(brief(l.clips([a, b, c], 0, 48, sixteen))).toEqual([[1, 0, 0, undefined], [1, 0, 16, undefined], [1, 0, 32, undefined], [3, 1, 16, undefined], [3, 1, 32, undefined]]);
  l.press(0, b, 20, 24);
  // La última vuelta del de antes se corta.
  expect(brief(l.clips([a, b, c], 16, 40, sixteen)).filter(([, track]) => track === 0)).toEqual([[1, 0, 16, 8], [2, 0, 24, undefined]]);
  expect([l.stateOf(0, a, 20), l.stateOf(0, b, 20), l.stateOf(0, a, 24), l.stateOf(0, b, 24)]).toEqual(['leaving', 'queued', undefined, 'playing']);
  l.stopAll(48);
  expect(l.busy(47)).toBe(true);
  expect(l.busy(48)).toBe(false);
});

test('pulsar otra vez lo que iba a entrar, o a salir, lo deshace', () => {
  const l = new Launcher();
  l.press(0, a, 0, 0);
  l.press(0, b, 4, 16);
  l.press(0, b, 5, 16);
  expect([l.stateOf(0, a, 6), l.stateOf(0, b, 6)]).toEqual(['playing', undefined]);
  l.press(0, a, 6, 16);
  expect(l.stateOf(0, a, 7)).toBe('leaving');
  l.press(0, a, 8, 16);
  expect(l.stateOf(0, a, 9)).toBe('playing');
  // Dos cambios antes de que llegue el compás: vale el último.
  l.press(0, b, 10, 16);
  l.press(0, c, 11, 16);
  expect(brief(l.clips([a, b, c], 0, 32, sixteen))).toEqual([[1, 0, 0, undefined], [3, 0, 16, undefined]]);
});

test('las filas salen del playlist, y los patrones que no están, cada uno en una pista libre', () => {
  const player = { id: 7 } as Player;
  const clips: Clip[] = [{ ...b, track: 2, start: 16 }, { ...a, track: 2, start: 0 }, { ...b, track: 2, start: 32 }, { audio: player, track: 0, start: 0 }];
  const all = [a, b, c].map((p) => p.pattern);
  expect(launchTracks(clips, all, 100).map((r) => [r.track, r.pads.map((p) => p.pattern?.id ?? 'audio')])).toEqual([[0, ['audio']], [1, [3]], [2, [1, 2]]]);
  expect(launchTracks(clips, all, 1).map((r) => r.track)).toEqual([0, 2]);
  expect([...sceneAt([...clips, { ...c, track: 5, start: 0, muted: true }], 20, () => 16)].map(([t, p]) => [t, p.pattern?.id])).toEqual([[2, 2]]);
});

/** Una canción con un canal y dos patrones: el primero toca el paso 0, y el segundo, el 4. */
function song() {
  const s = new Song();
  let sequence: Sequence | undefined;
  const player: Player = { notes: [], length: 16, onNotesChange: () => {}, showNotes(notes: PatternNote[]) { this.notes = notes; }, setSequence: (x) => { sequence = x; } } as Player;
  s.addChannel(player);
  const [first] = s.patterns;
  const second = s.addPattern();
  first.notes.set(player, [stepNote(0)]);
  second.notes.set(player, [stepNote(4)]);
  s.clips.push({ pattern: first, track: 0, start: 0 });
  s.mode = 'song';
  s.edited();
  const starts = () => Array.from({ length: sequence!.events.length / STRIDE }, (_, i) => sequence!.events[i * STRIDE]);
  return { s, first, second, starts, sequence: () => sequence! };
}

test('en directo suena lo lanzado y no el playlist, sin dar la vuelta, y se va calculando por delante', () => {
  const { s, first, second, starts, sequence } = song();
  const usual = s.length;
  let at: number | null = 0;
  s.position = () => at;
  s.live = new Launcher();
  s.rewind();
  expect(starts()).toEqual([]);
  s.live.press(0, { pattern: first }, 0, 0);
  s.edited();
  expect(starts().slice(0, 3)).toEqual([0, 16, 32]);
  expect(sequence().offset).toBe(0);
  expect(sequence().length).toBeGreaterThan(1e6);
  expect(s.indexAt(200)).toBe(200);
  // Lo que se ve de la canción no cambia de tamaño.
  expect(s.length).toBe(usual);
  s.live.press(0, { pattern: second }, 10, 16);
  s.edited();
  expect(starts().slice(0, 3)).toEqual([0, 20, 36]);
  // Mucho después sigue habiendo notas por delante.
  at = 5000;
  s.ahead();
  expect(starts().some((x) => x > 5100)).toBe(true);
  expect(starts().every((x) => x > 4800)).toBe(true);

  at = null;
  s.live = undefined;
  expect(starts()).toEqual([0]);
  expect(sequence().length).toBe(usual);
});

test('un clip de audio también se lanza: da la vuelta en tiempos enteros y calla donde se le dice', () => {
  const s = new Song();
  s.bpm = 150;
  let clips: ClipSequence | undefined;
  // A 150, 1,57 s son 15,7 pasos: la vuelta es de 16.
  const loop: Player = { id: 4, notes: [], length: 16, clipSeconds: 1.57, onNotesChange() {}, showNotes() {}, setSequence() {}, setClips(c) { clips = c; } };
  s.addChannel(loop);
  s.clips.push({ audio: loop, track: 0, start: 0 }, { audio: loop, track: 0, start: 32, skip: 0.5, length: 6 });
  s.edited();
  const [{ pads }] = launchTracks(s.clips, s.patterns, 100);
  expect(pads.map((p) => p.audio && [p.skip, p.length])).toEqual([[undefined, undefined], [0.5, 6]]);
  s.position = () => 0;
  s.live = new Launcher();
  s.rewind();
  expect(clips?.events ?? new Float64Array()).toHaveLength(0);
  s.live.press(0, pads[0], 0, 0);
  s.live.press(0, pads[1], 20, 32);
  s.edited();
  const rows = Array.from({ length: 9 }, (_, i) => [...clips!.events.slice(i * CLIP_STRIDE, i * CLIP_STRIDE + 3)].map((x) => Math.round(x * 100) / 100));
  expect(rows).toEqual([
    [0, -1, 0], [0, 0, Infinity], [15.7, -1, 0], [16, -1, 0], [16, 0, Infinity], [31.7, -1, 0],
    // El trozo dura 6 pasos y da la vuelta cada 8: el tiempo entero más cercano.
    [32, -1, 0], [32, 0.5, 0.6], [38, -1, 0],
  ]);
  expect(clips!.events[9 * CLIP_STRIDE]).toBe(40);
  // No se corta lo que sonaba por lanzar otra cosa.
  expect(clips!.resume).toHaveLength(0);
  s.live.stopAll(36);
  s.edited();
  expect([...clips!.events.slice(-CLIP_STRIDE)].slice(0, 3)).toEqual([36, -1, 0]);
});

test('mantener entra al pulsar y sale al soltar; si se suelta antes de entrar, no suena', () => {
  const l = new Launcher();
  l.press(0, a, 0, 16, { mode: 'hold' });
  l.release(0, a, 20, 22);
  expect(brief(l.clips([a, b, c], 0, 64, sixteen))).toEqual([[1, 0, 16, 6]]);
  // Lo cortado a medias calla también las notas largas.
  expect(l.cuts(0, 64)).toEqual([{ at: 22, key: 'p1', track: 0 }]);
  l.press(1, b, 30, 32, { mode: 'hold' });
  l.release(1, b, 30.5, 31);
  expect([l.stateOf(1, b, 31), l.busy(32)]).toEqual([undefined, false]);
  // Pero un toque corto que ya está entrando suena un paso.
  l.press(1, b, 30, 31, { mode: 'hold' });
  l.release(1, b, 30.2, 31);
  expect(brief(l.clips([b], 0, 64, sixteen))).toEqual([[2, 1, 31, 1]]);
});

test('una vez dura una vuelta, y pulsada otra vez vuelve a empezar', () => {
  const l = new Launcher();
  l.press(0, a, 0, 0, { mode: 'once', lap: 16 });
  // Aunque tenga final, no está saliendo.
  expect([l.stateOf(0, a, 4), l.stateOf(0, a, 16)]).toEqual(['playing', undefined]);
  l.press(0, a, 6, 8, { mode: 'once', lap: 16 });
  expect(brief(l.clips([a], 0, 64, sixteen))).toEqual([[1, 0, 0, 8], [1, 0, 8, undefined]]);
  expect(l.busy(24)).toBe(false);
});

test('volver a empezar corta la vuelta y sigue en bucle', () => {
  const l = new Launcher();
  l.press(0, a, 0, 0, { mode: 'again' });
  l.press(0, a, 5, 8, { mode: 'again' });
  expect(brief(l.clips([a], 0, 40, sixteen))).toEqual([[1, 0, 0, 8], [1, 0, 8, undefined], [1, 0, 24, undefined]]);
  // Pulsado de nuevo antes de que entre, se arrepiente.
  l.press(0, a, 20, 32, { mode: 'again' });
  l.press(0, a, 21, 32, { mode: 'again' });
  expect(l.stateOf(0, a, 21)).toBe('playing');
});

test('lo pulsado un poco tarde entra ya, por donde iría si hubiera llegado a tiempo', () => {
  expect(entry(16.5, 16, 0.5, 1)).toEqual({ at: 17, phase: 16 });
  expect(entry(18, 16, 0.5, 1)).toEqual({ at: 32, phase: 32 });
  // Al momento: en el paso siguiente al que le dé tiempo, y desde su principio.
  expect(entry(18.2, 0, 0.5, 1)).toEqual({ at: 19, phase: 19 });
  const l = new Launcher();
  l.press(0, a, 16.5, 17, { phase: 16 });
  expect(l.clips([a], 0, 48, sixteen).map((x) => [x.start, x.offset, x.length])).toEqual([[17, 1, 15], [32, undefined, undefined]]);
  expect(l.placeOf(0, a, 20, 16)).toBeCloseTo(0.25);
});

test('al soltar, el canal de lo que callaba recibe un corte, salvo que otro lo esté usando', () => {
  const { s, first, second } = song();
  let clips: ClipSequence | undefined;
  const [player] = [...first.notes.keys()];
  player.setClips = (x) => { clips = x; };
  s.position = () => 0;
  s.live = new Launcher();
  s.rewind();
  s.live.press(0, { pattern: first }, 0, 0, { mode: 'hold' });
  s.live.release(0, { pattern: first }, 6, 7);
  s.launched();
  expect([...clips!.events.slice(0, 2)]).toEqual([7, -1]);
  s.live.press(1, { pattern: second }, 0, 0);
  s.launched();
  expect(clips?.events.length ?? 0).toBe(0);
});

test('lo tocado pasa a una disposición nueva con los mandos que se movieron, hasta donde se oyó', () => {
  const { s, first } = song();
  s.lanes.set('c1.volume', [[0, 0.3]]);
  const live = new Launcher();
  live.press(0, { pattern: first }, 0, 0);
  live.moves.set('t1.volume', [[0, 0.5], [8, 0.7], [60, 1]]);
  live.moves.set('t2.volume', [[50, 1]]);
  const before = s.arrangement;
  const made = toPlaylist(s, live, 40);
  expect([made === s.arrangement, before.lanes.size]).toEqual([true, 1]);
  expect(s.clips.map((c) => [c.start, s.clipLength(c)])).toEqual([[0, 16], [16, 16], [32, 8]]);
  expect([...s.lanes]).toEqual([['t1.volume', [[0, 0.5], [8, 0.7]]]]);
});
