import type { ClipSequence } from '../core/audio-clip.ts';
import type { FollowTable } from '../core/followers.ts';
import type { ToMixer } from '../core/mixer.ts';
import { PRECISIONS } from '../core/precision.ts';
import type { Segment, Sequence } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note, SampleData } from '../core/types.ts';
import type { ToProcessor } from '../worklets/protocol.ts';

// Los mensajes para el motor: números seguidos, en el orden en que los leen `conductor.rs` y `host.rs`. Se escriben en la página:
// el hilo de audio solo los copia.

/** Los números de los mensajes, como allí. */
export const MAIL = {
  note: 0, off: 1, params: 2, gains: 3, steps: 4, clips: 5, automation: 6, transport: 7, tempo: 8, shape: 9, synth: 10, follow: 11, route: 12,
  stop: 13, close: 14, open: 16, ping: 17, track: 18, sends: 19, effect: 20, swap: 21, volume: 22, meters: 23, scopes: 24, watch: 25, inputs: 26,
  capture: 27, tape: 28, precision: 29, aside: 30, split: 31,
} as const;
/** Para todo, y no para un canal. */
export const EVERYONE = -1;

/** Los partes del motor, en el orden de `Report` en `host.rs`. */
export const REPORT = {
  pong: 0, closed: 1, levels: 2, meters: 3, latency: 4, load: 5, scope: 6, input: 7, output: 8, captured: 9, taped: 10,
} as const;

/** Lo que no son números: audio que se copia a la memoria del motor. El de las listas se entrega. */
export type Data =
  /** El sample de un canal, entero y ya: antes de que suene nada. */
  | { type: 'sample'; sample: SampleData }
  /** Otro, a trozos y sin callar lo que suena. */
  | { type: 'swap'; sample: SampleData }
  | { type: 'table'; oscillator: number; table: Float32Array }
  | { type: 'bank'; zones: Float64Array; pcm: Int16Array }
  | Extract<ToMixer, { type: 'impulse' }>;
/** Un mensaje para el motor. `to`, el canal. */
export type ToEngine = { to: number; kind: number; mail: Float64Array<ArrayBuffer> } | { to: number; data: Data };
/** Los partes de un bloque: de cada uno, qué es, cuántos números y cuántas muestras lleva, y los números; las muestras, aparte. */
export interface FromEngine { numbers: Float64Array; samples: Float32Array }

type Numbers = readonly number[] | Float64Array;

/** Las partes, una detrás de otra. */
export function join(...parts: readonly Numbers[]): Float64Array<ArrayBuffer> {
  const all = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return all;
}

/** Una nota del sampler, como la lee `Spec`. Lo que no diga, como si se tocara desde la página. */
function specOf(n: Note | LiveNote): number[] {
  const live = n as Partial<LiveNote>;
  const { attack, decay, sustain, release, delay = 0, hold = 0, tempo = 0 } = n.adsr as Partial<LiveNote['adsr']> & Note['adsr'];
  return [live.id ?? -1, n.duration, n.note, n.root, n.velocity, n.start, n.end, live.key ?? Infinity, Number(live.gated ?? true),
    live.declick ?? 0, live.declickIn ?? 0, Number(live.bleed ?? false), delay, attack, hold, decay, sustain, release, tempo];
}
function paramsOf({ root, end, gated, envelope: e, polyphony, cutGroup, cutBy, keyFrom, keyTo, loop, slices = [] }: LiveParams): number[] {
  return [root, end, Number(gated), e.delay, e.attack, e.hold, e.decay, e.sustain, e.release, e.tempo, e.attackTension, e.decayTension, e.releaseTension,
    polyphony, cutGroup, cutBy, keyFrom, keyTo, loop.mode, loop.start, loop.end, loop.fade, ...slices];
}
const stepsOf = ({ events, length, offset, seed = 0 }: Sequence, note: LiveNote, cut: boolean): Numbers[] =>
  [[length, offset, seed, Number(cut)], specOf(note), events];
const clipsOf = ({ events, length, offset, resume }: ClipSequence): Numbers[] => [[length, offset, events.length], events, resume];
const movesOf = ({ events, length, offset }: Sequence): Numbers[] => [[length, offset], events];
/** Sin tramo, la canción se para. */
const segmentOf = (s: Segment | null): number[] => (s ? [s.time, s.step, s.stepSeconds] : []);
const followsOf = (tables: readonly FollowTable[]): Numbers[] => tables.flatMap(({ place, orders, table }) => [[place, orders], table]);

/** Los números de cada mensaje de un canal. */
export function partMail(msg: Exclude<ToProcessor, Data>): Numbers[] {
  switch (msg.type) {
    case 'note': return [[msg.pressedAt ?? NaN, msg.note.when], specOf(msg.note)];
    case 'off': return [[msg.pressedAt ?? NaN, msg.id]];
    case 'params': return [paramsOf(msg.params)];
    case 'gains': return [[msg.left, msg.right]];
    case 'steps': return stepsOf(msg.sequence, msg.note, msg.cut);
    case 'clips': return clipsOf(msg.clips);
    case 'automation': return movesOf(msg.sequence);
    case 'transport': return [segmentOf(msg.segment)];
    case 'tempo': return [[msg.stepSeconds]];
    case 'shape': return [msg.values];
    case 'synth': return msg.synth ? [[msg.synth.kind], msg.synth.params] : [];
    case 'follow': return followsOf(msg.tables);
    case 'route': return [[msg.track]];
    case 'stop': case 'close': case 'ping': return [];
  }
}

/** Y los del mixer. */
export function mixerMail(msg: Exclude<ToMixer, Data>): Numbers[] {
  switch (msg.type) {
    case 'track': return [[msg.track], msg.gains];
    case 'sends': return [[msg.track], msg.sends.flatMap(({ track, gain }) => [track, gain])];
    case 'effect': return [[msg.track, msg.slot, msg.kind, msg.wet], msg.params];
    case 'swap': return [[msg.track, msg.a, msg.b]];
    case 'automation': return movesOf(msg.sequence);
    case 'transport': return [segmentOf(msg.segment)];
    case 'follow': return [[msg.places.length], msg.places, ...followsOf(msg.tables)];
    case 'volume': return [[msg.volume]];
    case 'meters': case 'scopes': return [msg.slots];
    case 'inputs': return [msg.inputs];
    case 'precision': return [[PRECISIONS.indexOf(msg.precision)]];
    case 'watch': case 'capture': case 'tape': case 'aside': case 'split': return [[Number(msg.on)]];
    case 'ping': return [];
  }
}
