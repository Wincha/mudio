import { expect, test } from 'vitest';
import { Song, type AudioClip, type Clip, type Player } from '../../src/core/song.ts';
import { CLIP_STRIDE, type ClipSequence } from '../../src/core/audio-clip.ts';
import { stepNote } from '../../src/core/notes.ts';
import { mainTarget } from '../../src/core/automation.ts';
import { fractionOfBpm, secondsUntil, stepAfter } from '../../src/core/tempo.ts';
import { defaultProject, readProject, restoreSong } from '../../src/core/project-state.ts';

function player(clipSeconds = 0): Player & { clips?: ClipSequence } {
  return {
    notes: [], length: 16, clipSeconds,
    onNotesChange: () => {},
    showNotes(notes) { this.notes = notes; },
    setSequence() {},
    setClips(clips) { this.clips = clips; },
  };
}
const rows = (events?: Float64Array) => Array.from({ length: (events?.length ?? 0) / CLIP_STRIDE }, (_, i) =>
  [...events!.subarray(i * CLIP_STRIDE, i * CLIP_STRIDE + 3)].map((x) => Number(x.toFixed(6))));

/** A 150 BPM un paso dura 0,1 s: un sample de 2 s, 20 pasos. */
function song(seconds = 2) {
  const s = new Song();
  s.bpm = 150;
  const audio = player(seconds);
  s.addChannel(audio);
  s.mode = 'song';
  const clip = (start: number, more: Partial<Clip> = {}) => {
    const c = { audio, track: 0, start, ...more } as Clip;
    s.clips.push(c);
    s.edited();
    return c;
  };
  return { s, audio, clip };
}

test('un clip de audio dura lo que su sample al tempo de la canción, y la canción llega hasta él', () => {
  const { s, audio, clip } = song();
  const c = clip(4);
  expect(s.clipLength(c)).toBeCloseTo(20);
  expect(s.length).toBe(32);
  expect(rows(audio.clips?.events)).toEqual([[4, 0, Infinity]]);
  s.bpm = 75;
  expect(s.clipLength(c)).toBeCloseTo(10);
  // Con su duración puesta, se corta ahí.
  s.change(c, { length: 5 });
  expect(rows(audio.clips?.events)).toEqual([[4, 0, 1]]);
});

test('en modo patrón, silenciado o en una pista apagada no suena', () => {
  const { s, audio, clip } = song();
  const c = clip(0);
  s.mode = 'pattern';
  expect(rows(audio.clips?.events)).toEqual([]);
  s.mode = 'song';
  expect(rows(audio.clips?.events)).toHaveLength(1);
  s.change(c, { muted: true });
  expect(rows(audio.clips?.events)).toEqual([]);
  s.change(c, { muted: false });
  s.toggleTrack(0);
  expect(rows(audio.clips?.events)).toEqual([]);
});

test('al cortarlo, el segundo trozo sigue donde acaba el primero, aunque luego cambie el tempo', () => {
  const { s, audio, clip } = song();
  const c = clip(4);
  const rest = s.split(c, 10)!;
  expect(rows(audio.clips?.events)).toEqual([[4, 0, 0.6], [10, 0.6, Infinity]]);
  expect(s.clipLength(rest)).toBeCloseTo(14);
  s.bpm = 75;
  expect(rows(audio.clips?.events)[1]).toEqual([10, 0.6, Infinity]);
});

test('con cambios de tempo, los segundos salen de sus tramos', () => {
  const { s, audio, clip } = song();
  s.lanes.set(mainTarget('tempo'), [[0, fractionOfBpm(150)], [8, fractionOfBpm(75)]]);
  const c = clip(0);
  // 8 pasos a 0,1 s y el resto, 1,2 s, a 0,2.
  expect(s.clipLength(c)).toBeCloseTo(14);
  s.change(c, { length: 10 });
  expect(rows(audio.clips?.events)).toEqual([[0, 0, 1.2]]);
});

test('empezar en mitad de un clip lo toca desde ahí, una vez', () => {
  const { s, audio, clip } = song();
  clip(4);
  s.rewind(10);
  expect(rows(audio.clips?.resume)).toEqual([[10, 0.6, Infinity]]);
  s.rewind(0);
  expect(rows(audio.clips?.resume)).toEqual([]);
  // Justo donde empieza, lo toca la vuelta.
  s.rewind(4);
  expect(rows(audio.clips?.resume)).toEqual([]);
});

test('con un bucle, el clip que viene de antes entra empezado y el que se sale se corta', () => {
  const { s, audio, clip } = song();
  clip(8);
  s.markers = [{ step: 16, kind: 'loop', name: '' }, { step: 24, kind: 'jump', name: '' }] as unknown as Song['markers'];
  s.start = 16;
  expect(s.loopStart).toBe(16);
  expect(rows(audio.clips?.events)).toEqual([[0, 0.8, 0.8]]);
});

test('al cambiar algo mientras suena, sigue por donde toca desde un poco después', () => {
  const { s, audio, clip } = song();
  const c = clip(0);
  s.rewind(0);
  s.position = () => 5;
  s.change(c, { start: 2 });
  // Primero se calla lo que sonara (salto negativo) y después entra lo nuevo.
  const [cut, next] = rows(audio.clips?.resume);
  expect(cut[1]).toBe(-1);
  expect(next[0]).toBe(cut[0]);
  expect(next[0]).toBeGreaterThan(5);
  expect(next[1]).toBeCloseTo((next[0] - 2) * 0.1);
  // El tempo no lo corta: el sample sigue a lo suyo.
  s.bpm = 140;
  expect(rows(audio.clips?.resume)).toEqual([]);
});

test('sin el canal se van sus clips, y los de los patrones se quedan', () => {
  const { s, audio, clip } = song();
  audio.notes.push(stepNote(0));
  clip(0);
  s.place(s.current, 1, 0);
  s.removeChannel(audio);
  expect(s.clips.map((c) => c.pattern)).toEqual([s.current]);
});

test('stepAfter es la vuelta de secondsUntil', () => {
  const map = { bpm: 120, points: [[4, fractionOfBpm(60)], [9, fractionOfBpm(240)]] as [number, number][], length: Infinity, offset: 0 };
  for (const step of [0, 1.5, 4, 7.25, 20.5]) expect(stepAfter(map, secondsUntil(map, step))).toBeCloseTo(step);
});

test('los clips de audio se guardan y vuelven; los de un canal que no está, no', () => {
  const state = defaultProject();
  state.clips = [
    { audio: 2, seconds: 3.5, track: 1, start: 8, skip: 0.25 }, { audio: 99, seconds: 1, track: 1, start: 0 } as never, { pattern: 1, track: 0, start: 0 },
  ];
  const read = readProject(JSON.parse(JSON.stringify(state)));
  expect(read.clips).toEqual([{ audio: 2, seconds: 3.5, track: 1, start: 8, skip: 0.25 }, { pattern: 1, track: 0, start: 0 }]);
  const s = new Song();
  const players = read.channels.map(() => player(2));
  players.forEach((p) => s.addChannel(p));
  restoreSong(s, read, players, 1);
  expect(s.bpm).toBe(130);
  expect(s.clips[0]).toMatchObject({ audio: players[1], skip: 0.25, start: 8 });
});

test('las tomas se cortan juntas, y al elegir una callan las demás en su sitio', () => {
  const { s, audio } = song(10);
  s.placeTakes(audio, { clips: [{ start: 0, skip: 0, length: 16 }, { start: 0, skip: 1.6, length: 16 }, { start: 0, skip: 3.2, length: 16 }], best: 2 });
  const state = () => s.clips.map((c) => [c.track, c.start, s.clipLength(c), c.muted === true]);
  expect(state()).toEqual([[0, 0, 16, true], [1, 0, 16, true], [2, 0, 16, false]]);
  expect(new Set(s.clips.map((c) => c.audio && c.take)).size).toBe(1);
  // Uno que no es de estas tomas no se toca.
  const other = s.placeAudio(audio, 5, 0);
  s.splitTakes(s.clips[0], 8);
  expect(s.clips.filter((c) => c !== other)).toHaveLength(6);
  const second = s.clips.find((c) => c.track === 0 && c.start === 8)!;
  s.chooseTake(second);
  expect(state().filter(([track]) => track !== 5).sort()).toEqual([
    [0, 0, 8, true], [0, 8, 8, false], [1, 0, 8, true], [1, 8, 8, true], [2, 0, 8, false], [2, 8, 8, true],
  ].sort());
  expect(other.muted).toBeUndefined();
  // Otra grabación es otro grupo.
  s.placeTakes(audio, { clips: [{ start: 0, skip: 0 }, { start: 0, skip: 1 }], best: 0 });
  expect(new Set(s.clips.flatMap((c) => (c.audio && c.take ? [c.take] : [])))).toEqual(new Set([1, 2]));
});

test('el grupo de tomas se guarda con el clip', () => {
  const state = defaultProject();
  state.clips = [{ audio: 1, seconds: 4, track: 0, start: 0, take: 3, muted: true }, { audio: 1, seconds: 4, track: 1, start: 0, take: -1 }];
  expect(readProject(JSON.parse(JSON.stringify(state))).clips).toEqual([
    { audio: 1, seconds: 4, track: 0, start: 0, take: 3, muted: true }, { audio: 1, seconds: 4, track: 1, start: 0 },
  ]);
});

test('el volumen y los fundidos van con el clip, por lo que dura entero, también al empezar a medias y al cortarlo', () => {
  const { s, audio, clip } = song();
  const c = clip(4, { gain: 0.5, fadeIn: 5, fadeOut: 10 });
  const rest = (events?: Float64Array, i = 0) => [...events!.subarray(i * CLIP_STRIDE + 3, (i + 1) * CLIP_STRIDE)].map((x) => Number(x.toFixed(6)));
  // Volumen, los dos fundidos en segundos, lo que llevaba y lo que dura.
  expect(rest(audio.clips?.events)).toEqual([0.5, 0.5, 1, 0, 2]);
  s.rewind(14);
  expect(rest(audio.clips?.resume)).toEqual([0.5, 0.5, 1, 1, 2]);
  // Si no caben, se reparten.
  s.change(c, { length: 6 });
  expect(rest(audio.clips?.events)).toEqual([0.5, 0.2, 0.4, 0, 0.6]);
  const right = s.split(c, 7)!;
  expect(c).toMatchObject({ fadeIn: 5, gain: 0.5 });
  expect('fadeOut' in c || 'fadeIn' in right).toBe(false);
  expect(right).toMatchObject({ fadeOut: 10, gain: 0.5 });
  // Sin nada de eso, como siempre.
  const other = song();
  other.clip(0);
  expect(rest(other.audio.clips?.events)).toEqual([1, 0, 0, 0, Infinity]);
});

test('con el cruce puesto, dos clips que se pisan en una pista se funden, y lo suyo manda', () => {
  const { s, clip } = song();
  const [a, b, c] = [clip(0), clip(14), clip(14, { track: 1 })] as AudioClip[];
  expect(s.fades(a)).toEqual([0, 0]);
  s.crossfade = true;
  // 20 pasos cada uno: el primero acaba 6 después de que entre el segundo.
  expect([s.fades(a), s.fades(b), s.fades(c)]).toEqual([[0, 6], [6, 0], [0, 0]]);
  a.fadeOut = 2;
  expect([s.fades(a), s.fades(b)]).toEqual([[0, 2], [6, 0]]);
  delete a.fadeOut;
  b.muted = true;
  expect(s.fades(a)).toEqual([0, 0]);
  delete b.muted;
  // Uno entero dentro de otro no se funde.
  s.change(b, { start: 5, length: 4 });
  expect([s.fades(a), s.fades(b)]).toEqual([[0, 0], [0, 0]]);
  expect(readProject({ ...defaultProject(), crossfade: true }).crossfade).toBe(true);
  expect('crossfade' in readProject({ ...defaultProject(), crossfade: 3 })).toBe(false);
});

test('al volver a grabar un tramo, lo de antes suena hasta él y sigue después, y la canción no da la vuelta', () => {
  const { s, audio, clip } = song(4);
  const other = player(4);
  s.addChannel(other);
  clip(0);
  s.placeAudio(other, 1, 0);
  s.range = [16, 24];
  s.redo = { range: [16, 24], mine: (p) => p === audio };
  expect(s.takeLoop(0)).toBeUndefined();
  expect(s.loopStart).toBe(0);
  // El primero, en dos trozos: 1,6 s, y desde el segundo 2,4 hasta el final.
  expect(rows(audio.clips?.events)).toEqual([[0, 0, 1.6], [24, 2.4, Infinity]]);
  expect(rows(other.clips?.events)).toEqual([[0, 0, Infinity]]);
  s.redo = undefined;
  expect(s.loopStart).toBe(16);
  // El proyecto no ha cambiado.
  expect(s.clips).toHaveLength(2);
});

test('lo vuelto a grabar queda en su tramo, y lo de antes, callado justo ahí', () => {
  const { s, audio, clip } = song(4);
  const fresh = player(3);
  s.addChannel(fresh);
  clip(0);
  clip(8, { muted: true, track: 1 });
  s.placeRedo(fresh, { start: 16, skip: 1.2, length: 8 }, (p) => p === audio);
  const state = () => s.clips.map((c) => [c.audio === fresh, c.track, c.start, Math.round(s.clipLength(c)), c.muted === true]);
  expect(state()).toEqual([
    [false, 0, 0, 16, false], [false, 0, 16, 8, true], [false, 0, 24, 16, false], [false, 1, 8, 40, true], [true, 2, 16, 8, false],
  ]);
  expect(s.clips.at(-1)).toMatchObject({ skip: 1.2 });
  // Otra vez encima: la anterior también se aparta.
  const again = player(3);
  s.addChannel(again);
  s.placeRedo(again, { start: 16, skip: 1.2, length: 8 }, (p) => p === audio || p === fresh);
  expect(s.clips.filter((c) => !c.muted && c.start === 16).map((c) => c.audio)).toEqual([again]);
});
