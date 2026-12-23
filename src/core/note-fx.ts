/**
 * Lo que un canal hace con sus notas antes de tocarlas: arpegiarlas, repetirlas en eco y mover su
 * balance según su altura y su fuerza. Se aplica al compilar, como el swing: vale igual al tocar,
 * al exportar y en los equipos MIDI. Lo que se toca en vivo solo
 * se arpegia, en `live-arp.ts`.
 */
import { DEFAULT_VELOCITY, noteEvent, type PatternNote } from './notes.ts';
import { random } from './melody.ts';
import type { NoteEvent } from './step-sequencer.ts';
import type { Point } from './automation.ts';
import { knobsOver, type NoteKnob } from './note-knobs.ts';

/** Los identificadores se guardan en los proyectos: solo se añade. */
export const ARP_MODES = ['off', 'up', 'down', 'upDown', 'upDownBoth', 'random'] as const;
export type ArpMode = (typeof ARP_MODES)[number];

export interface Arpeggio {
  mode: ArpMode;
  /** Cada cuánto suena la siguiente, en pasos. */
  time: number;
  /** Lo que dura cada una, de 0 a 1 de `time`. */
  gate: number;
  /** Octavas que recorre. */
  range: number;
  /** Veces que suena cada nota antes de pasar a la siguiente. */
  repeat: number;
}

export interface Echo {
  /** Cuántos ecos. Cero, ninguno. */
  count: number;
  /** De 0 a 1: lo que queda de la fuerza en cada eco. */
  feed: number;
  /** De -1 a 1: cuánto se mueve el balance en cada eco. */
  pan: number;
  /** Semitonos que sube (o baja) cada eco. */
  pitch: number;
  /** En pasos, entre eco y eco. */
  time: number;
  /** Un eco a cada lado. */
  pingPong: boolean;
}

export interface Tracking {
  /** De -1 a 1: cuánto mueve el balance la fuerza de la nota. */
  velocityPan: number;
  /** La fuerza que no lo mueve, de 0 a 1. */
  velocityMid: number;
  /** De -1 a 1: cuánto lo mueve la altura, por cada dos octavas. */
  keyPan: number;
  /** La nota que no lo mueve. */
  keyMid: number;
}

export interface NoteFx {
  arp: Arpeggio;
  echo: Echo;
  tracking: Tracking;
}

export const NO_NOTE_FX: NoteFx = {
  arp: { mode: 'off', time: 1, gate: 0.5, range: 1, repeat: 1 },
  echo: { count: 0, feed: 0.5, pan: 0, pitch: 0, time: 3, pingPong: false },
  tracking: { velocityPan: 0, velocityMid: 0.5, keyPan: 0, keyMid: 60 },
};

export const [ARP_TIME_MIN, ARP_TIME_MAX] = [1 / 8, 4];
export const [ECHO_TIME_MIN, ECHO_TIME_MAX] = [1 / 8, 16];
export const MAX_ECHOES = 10;

// Tiempos con sentido musical, en pasos: tresillos y puntillos incluidos.
export const ARP_TIMES = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 4 / 3, 3 / 2, 2, 3, 4];
export const ECHO_TIMES = [...ARP_TIMES, 6, 8, 12, 16];
/** El puesto del tiempo de la lista más cercano a ese. */
export const nearestTime = (times: readonly number[], value: number) =>
  times.reduce((best, x, i) => (Math.abs(Math.log(x / value)) < Math.abs(Math.log(times[best] / value)) ? i : best), 0);

type Part<K extends keyof NoteFx> = NoteFx[K];
const knob = <K extends 'arp' | 'echo' | 'tracking'>(part: K, key: keyof Part<K>, min: number, max: number, scale = 1): NoteKnob<NoteFx> => ({
  id: `${part}.${String(key)}`, min, max,
  get: (f) => Math.round((f[part][key] as number) * scale),
  set: (f, v) => ({ ...f, [part]: { ...f[part], [key]: v / scale } }),
});
const times = <K extends 'arp' | 'echo'>(part: K, list: readonly number[]): NoteKnob<NoteFx> => ({
  id: `${part}.time`, min: 0, max: list.length - 1,
  get: (f) => nearestTime(list, f[part].time),
  set: (f, v) => ({ ...f, [part]: { ...f[part], time: list[v] } }),
});
/** Los mandos del arpegio, el eco y el seguimiento, como los enseña la ventana del canal. El modo y el ping-pong no lo son. */
export const NOTE_FX_KNOBS: readonly NoteKnob<NoteFx>[] = [
  times('arp', ARP_TIMES),
  knob('arp', 'gate', 5, 100, 100),
  knob('arp', 'range', 1, 4),
  knob('arp', 'repeat', 1, 8),
  knob('echo', 'count', 0, MAX_ECHOES),
  knob('echo', 'feed', 0, 100, 100),
  knob('echo', 'pan', -100, 100, 100),
  knob('echo', 'pitch', -12, 12),
  times('echo', ECHO_TIMES),
  knob('tracking', 'velocityPan', -100, 100, 100),
  knob('tracking', 'velocityMid', 0, 100, 100),
  knob('tracking', 'keyPan', -100, 100, 100),
  knob('tracking', 'keyMid', 0, 127),
];

const EPSILON = 1e-9;
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));
/** Si cambia algo de lo que suena. */
export const noteFxUsed = (fx: NoteFx) => fx.arp.mode !== 'off' || fx.echo.count > 0 || fx.tracking.keyPan !== 0 || fx.tracking.velocityPan !== 0;

/** El orden de las notas en un ciclo del arpegio. */
function cycle(mode: ArpMode, notes: number[]): number[] {
  const up = [...notes].sort((a, b) => a - b);
  switch (mode) {
    case 'down': return up.reverse();
    case 'upDown': return [...up, ...up.slice(1, -1).reverse()];
    case 'upDownBoth': return [...up, ...[...up].reverse()];
    default: return up;
  }
}

/** Las notas que recorre el arpegio con esas teclas, en orden y con sus octavas. */
export const arpOrder = ({ mode, range }: Arpeggio, notes: readonly number[]): number[] =>
  cycle(mode, Array.from({ length: range }, (_, o) => notes.map((n) => n + 12 * o)).flat());

/** `at`, cómo está el arpegio en cada paso. */
function arpeggiate(events: NoteEvent[], mode: ArpMode, at: (step: number) => Arpeggio): NoteEvent[] {
  // Un paso del rack se sostiene un paso.
  const held = events.map((e) => ({ ...e, end: e.start + (e.length || 1) }));
  const starts = [...new Set(held.map((e) => e.start))].sort((a, b) => a - b);
  const out: NoteEvent[] = [];
  const pick = random(0x5eed);
  let t = starts[0] ?? Infinity;
  let previous = -Infinity;
  let index = 0;
  const last = Math.max(...held.map((e) => e.end));
  while (t < last - EPSILON) {
    const now = held.filter((e) => e.start <= t + EPSILON && e.end > t + EPSILON);
    if (now.length === 0) {
      t = starts.find((s) => s > t + EPSILON) ?? Infinity;
      continue;
    }
    // Una nota que empieza vuelve a poner el arpegio al principio.
    if (now.some((e) => e.start > previous + EPSILON)) index = 0;
    previous = t;
    const arp = at(t);
    const base = new Map(now.map((e) => [e.note, e]));
    const order = arpOrder({ ...arp, mode }, [...base.keys()]);
    const note = mode === 'random' ? order[Math.floor(pick() * order.length)] : order[Math.floor(index / arp.repeat) % order.length];
    const from = base.get(note) ?? [...base.values()].find((e) => (note - e.note) % 12 === 0)!;
    out.push({ start: t, length: arp.time * arp.gate, note, gain: from.gain, pan: from.pan, ...(from.chance !== undefined && { chance: from.chance }), ...(from.text && { text: from.text }) });
    index++;
    // La siguiente, al ritmo, o antes si empieza una nota.
    const next = t + arp.time;
    const sooner = starts.find((s) => s > t + EPSILON && s < next - EPSILON);
    t = sooner ?? next;
  }
  return out;
}

function echoes(events: NoteEvent[], at: (step: number) => Echo): NoteEvent[] {
  const out = [...events];
  for (const e of events) {
    const echo = at(e.start);
    for (let k = 1; k <= echo.count; k++) {
      const pan = echo.pingPong ? e.pan + (k % 2 === 1 ? echo.pan : -echo.pan) : e.pan + k * echo.pan;
      out.push({ ...e, start: e.start + k * echo.time, gain: e.gain * echo.feed ** k, pan: clamp(pan, -1, 1), note: e.note + k * echo.pitch });
    }
  }
  return out;
}

/**
 * Las notas de un canal con su arpegio, sus ecos y su seguimiento. Lo que pasa de `loop` entra por el principio.
 * `moves`, lo que se mueve solo del canal, por parámetro: cada nota lleva lo que tenga donde empieza.
 */
export function noteFxEvents(events: NoteEvent[], fx: NoteFx, loop: number, moves?: ReadonlyMap<string, readonly Point[]>): NoteEvent[] {
  const moving = knobsOver(NOTE_FX_KNOBS, fx, moves);
  if ((!moving && !noteFxUsed(fx)) || events.length === 0) return events;
  const at = moving ?? (() => fx);
  // Las que deslizan no se arpegian ni tienen eco: mueven lo que suene.
  const slides = events.filter((e) => e.slide);
  const played = slides.length > 0 ? events.filter((e) => !e.slide) : events;
  let out = fx.arp.mode === 'off' ? played : arpeggiate(played, fx.arp.mode, (step) => at(step).arp);
  if (moving || fx.echo.count > 0) out = echoes(out, (step) => at(step).echo);
  return [...out, ...slides]
    .map((e) => {
      const { velocityPan, velocityMid, keyPan, keyMid } = at(e.start).tracking;
      let { start, pan, note } = e;
      if (velocityPan !== 0) pan += velocityPan * (e.gain * DEFAULT_VELOCITY - velocityMid) * 2;
      if (keyPan !== 0) pan += keyPan * (e.note - keyMid) / 24;
      start %= loop;
      note = clamp(note, 0, 127);
      return { ...e, start, pan: clamp(pan, -1, 1), note };
    })
    .sort((a, b) => a.start - b.start);
}

/** Escribe en las notas lo que tocan el arpegio, los ecos y el seguimiento, y los deja apagados. */
export function burnNotes(notes: PatternNote[], fx: NoteFx, loop: number): { notes: PatternNote[]; fx: NoteFx } {
  if (!noteFxUsed(fx)) return { notes, fx };
  const played = noteFxEvents(notes.map(noteEvent), fx, loop).map((e): PatternNote => {
    const note = Math.round(e.note);
    return { start: e.start, length: e.length, note, fine: Math.round((e.note - note) * 100) || 0, velocity: Math.min(1, e.gain * DEFAULT_VELOCITY), pan: e.pan, ...(e.chance !== undefined && { chance: e.chance }), ...(e.text && { text: e.text }), ...(e.slide && { slide: true }) };
  });
  return {
    notes: played,
    fx: { arp: { ...fx.arp, mode: 'off' }, echo: { ...fx.echo, count: 0 }, tracking: { ...fx.tracking, velocityPan: 0, keyPan: 0 } },
  };
}

const number = (raw: unknown, min: number, max: number, fallback: number) =>
  (typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, min, max) : fallback);
const object = (raw: unknown) => (typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {});

/** Lee lo guardado. Lo que falte o no valga queda como sin efectos. */
export function readNoteFx(raw: unknown): NoteFx {
  const { arp: a, echo: e, tracking: t } = object(raw);
  const arp = object(a);
  const echo = object(e);
  const tracking = object(t);
  const { arp: A, echo: E, tracking: T } = NO_NOTE_FX;
  return {
    arp: {
      mode: ARP_MODES.find((m) => m === arp.mode) ?? 'off',
      time: number(arp.time, ARP_TIME_MIN, ARP_TIME_MAX, A.time),
      gate: number(arp.gate, 0.05, 1, A.gate),
      range: Math.round(number(arp.range, 1, 4, A.range)),
      repeat: Math.round(number(arp.repeat, 1, 8, A.repeat)),
    },
    echo: {
      count: Math.round(number(echo.count, 0, MAX_ECHOES, E.count)),
      feed: number(echo.feed, 0, 1, E.feed),
      pan: number(echo.pan, -1, 1, E.pan),
      pitch: Math.round(number(echo.pitch, -12, 12, E.pitch)),
      time: number(echo.time, ECHO_TIME_MIN, ECHO_TIME_MAX, E.time),
      pingPong: echo.pingPong === true,
    },
    tracking: {
      velocityPan: number(tracking.velocityPan, -1, 1, T.velocityPan),
      velocityMid: number(tracking.velocityMid, 0, 1, T.velocityMid),
      keyPan: number(tracking.keyPan, -1, 1, T.keyPan),
      keyMid: Math.round(number(tracking.keyMid, 0, 127, T.keyMid)),
    },
  };
}
