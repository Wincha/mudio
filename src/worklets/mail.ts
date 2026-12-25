import type { ClipSequence } from '../core/audio-clip.ts';
import type { FollowTable } from '../core/followers.ts';
import type { Segment, Sequence } from '../core/step-sequencer.ts';
import type { LiveNote, LiveParams, Note } from '../core/types.ts';
import type { Dsp } from './dsp.ts';

// Los mensajes para quien dirige, `conductor.rs`: números seguidos, en el orden en que los lee.

/** Los números de los mensajes, como allí. */
export const MAIL = {
  note: 0, off: 1, params: 2, gains: 3, steps: 4, clips: 5, automation: 6, transport: 7, tempo: 8, shape: 9, synth: 10, follow: 11, route: 12,
  stop: 13, close: 14, touch: 15,
} as const;
/** Para todo, y no para un canal. */
export const EVERYONE = -1;

type Numbers = readonly number[] | Float64Array;

/** Se lo da a ese canal. Las partes se escriben una detrás de otra. */
export function post(dsp: Dsp, part: number, kind: number, ...parts: Numbers[]): void {
  const size = parts.reduce((n, p) => n + p.length, 0);
  // Pedir el sitio puede hacer crecer la memoria, y con eso su búfer pasa a ser otro.
  const place = dsp.mail_ptr(size);
  const to = new Float64Array(dsp.memory.buffer, place, size);
  let at = 0;
  for (const p of parts) {
    to.set(p, at);
    at += p.length;
  }
  dsp.command(part, kind);
}

/** Una nota del sampler, como la lee `Spec`. Lo que no diga, como si se tocara desde la página. */
export function specOf(n: Note | LiveNote): number[] {
  const live = n as Partial<LiveNote>;
  const { attack, decay, sustain, release, delay = 0, hold = 0, tempo = 0 } = n.adsr as Partial<LiveNote['adsr']> & Note['adsr'];
  return [live.id ?? -1, n.duration, n.note, n.root, n.velocity, n.start, n.end, live.key ?? Infinity, Number(live.gated ?? true),
    live.declick ?? 0, live.declickIn ?? 0, Number(live.bleed ?? false), delay, attack, hold, decay, sustain, release, tempo];
}

export function paramsOf({ root, end, gated, envelope: e, polyphony, cutGroup, cutBy, keyFrom, keyTo, loop, slices = [] }: LiveParams): number[] {
  return [root, end, Number(gated), e.delay, e.attack, e.hold, e.decay, e.sustain, e.release, e.tempo, e.attackTension, e.decayTension, e.releaseTension,
    polyphony, cutGroup, cutBy, keyFrom, keyTo, loop.mode, loop.start, loop.end, loop.fade, ...slices];
}

export const stepsOf = ({ events, length, offset, seed = 0 }: Sequence, note: LiveNote, cut: boolean): Numbers[] =>
  [[length, offset, seed, Number(cut)], specOf(note), events];
export const clipsOf = ({ events, length, offset, resume }: ClipSequence): Numbers[] => [[length, offset, events.length], events, resume];
export const movesOf = ({ events, length, offset }: Sequence): Numbers[] => [[length, offset], events];
/** Sin tramo, la canción se para. */
export const segmentOf = (s: Segment | null): number[] => (s ? [s.time, s.step, s.stepSeconds] : []);
export const followsOf = (tables: readonly FollowTable[]): Numbers[] => tables.flatMap(({ place, orders, table }) => [[place, orders], table]);
