import type { Channel } from './channel.ts';
import { number } from './effects.ts';
import { padKey, PRESS_MODES, QUANTA, type Pad, type PressMode } from './launcher.ts';
import type { PatternNote } from './notes.ts';
import type { Pattern } from './song.ts';

/**
 * El modo JAM: una rejilla de 16 botones con cuatro bancos, como un sampler. Cada uno toca un patrón (o un clip de audio) con el
 * lanzador, o el sonido de un canal al momento. Puro.
 */
export const BANK = 16;
export const BANKS = 4;
export const JAM_PADS = BANK * BANKS;
export const GROUPS = 8;
/** Lo que dura lo que se graba, en compases. */
export const JAM_BARS = [1, 2, 4, 8] as const;
/** Cada cuánto entra un patrón, en pasos. Con 0, al momento. */
export const ENTRIES = [0, ...QUANTA] as const;

/** Lo propio de un botón. Lo que no diga, como el general. */
export interface JamPad {
  /** `p3`, el patrón 3; `c5`, el canal 5; `a…`, un clip de audio, con la clave del lanzador; vacío, nada. Sin él, lo que le toque. */
  plays?: string;
  mode?: PressMode;
  every?: number;
  /** De 1 a 8: los del mismo grupo se callan entre ellos. */
  group?: number;
  /** La nota de un canal. */
  note?: number;
}
export interface Jam {
  /** Los patrones y los sonidos, cada uno con su forma de pulsar. */
  mode: PressMode;
  sounds: PressMode;
  every: number;
  bars: number;
  pads: Record<number, JamPad>;
}
export const newJam = (): Jam => ({ mode: 'toggle', sounds: 'once', every: 16, bars: 2, pads: {} });

const modeOf = (x: unknown): PressMode | undefined => PRESS_MODES.find((m) => m === x);
const within = (x: unknown, low: number, high: number): x is number => Number.isInteger(x) && (x as number) >= low && (x as number) <= high;

/** Uno guardado. Lo que no se entienda queda como de fábrica. */
export function readJam(raw: unknown): Jam {
  const jam = newJam();
  if (typeof raw !== 'object' || raw === null) return jam;
  const { mode, sounds, every, bars, pads } = raw as Record<string, unknown>;
  jam.mode = modeOf(mode) ?? jam.mode;
  jam.sounds = modeOf(sounds) ?? jam.sounds;
  jam.every = ENTRIES.find((e) => e === every) ?? jam.every;
  jam.bars = JAM_BARS.find((b) => b === bars) ?? jam.bars;
  for (const [id, x] of Object.entries(typeof pads === 'object' && pads !== null ? pads : {})) {
    if (!within(Number(id), 0, JAM_PADS - 1) || typeof x !== 'object' || x === null) continue;
    const { plays, mode, every, group, note } = x as Record<string, unknown>;
    const pad: JamPad = {
      ...(typeof plays === 'string' && /^([pc]\d+|a[\d. ]+|)$/.test(plays) && plays.length < 60 && { plays }),
      ...(modeOf(mode) && { mode: modeOf(mode) }), ...(ENTRIES.some((e) => e === every) && { every: every as number }),
      ...(within(group, 1, GROUPS) && { group }), ...(note !== undefined && { note: Math.round(number(note, 0, 127, 60)) }),
    };
    if (Object.keys(pad).length > 0) jam.pads[Number(id)] = pad;
  }
  return jam;
}
/** Si es como de fábrica: entonces no se guarda. */
export const isPlain = (jam: Jam): boolean => JSON.stringify(jam) === JSON.stringify(newJam());

/** Lo que toca un botón: un patrón o un clip, o un canal. */
export type Plays = { pad: Pad; channel?: undefined } | { channel: Channel; pad?: undefined };

/**
 * Lo de cada botón: lo que se le haya puesto o, si no, por orden, los patrones en el banco A, los canales en el B, y los que no quepan,
 * en el C y el D.
 */
export function jamPads(jam: Jam, pads: readonly Pad[], channels: readonly Channel[]): (Plays | undefined)[] {
  const sounding = channels.filter((c) => !c.visual);
  const patterns = pads.filter((p) => p.pattern);
  return Array.from({ length: JAM_PADS }, (_, i): Plays | undefined => {
    const plays = jam.pads[i]?.plays;
    const channelAt = (c: Channel | undefined): Plays | undefined => c && { channel: c };
    const padAt = (p: Pad | undefined): Plays | undefined => p && { pad: p };
    if (plays !== undefined) return plays.startsWith('c') ? channelAt(channels.find((c) => `c${c.id}` === plays)) : padAt(pads.find((p) => padKey(p) === plays));
    const [bank, place] = [Math.floor(i / BANK), i % BANK];
    const at = (bank >> 1) * BANK + place;
    return bank % 2 === 0 ? padAt(patterns[at]) : channelAt(sounding[at]);
  });
}

/** El banco por el que se empieza: los patrones, si hay varios que lanzar, y si no, los sonidos. */
export function firstBank(plays: readonly (Plays | undefined)[]): number {
  const filled = (bank: number) => plays.slice(bank * BANK, (bank + 1) * BANK).filter(Boolean).length;
  return filled(0) < 2 && filled(1) > 0 ? 1 : 0;
}

/** La pista en la que suena un botón: la suya, o la de su grupo, que solo toca uno. Caben todas en el playlist. */
export const trackOfPad = (jam: Jam, i: number): number => (jam.pads[i]?.group ? JAM_PADS + jam.pads[i].group! - 1 : i);
export const modeOfPad = (jam: Jam, i: number, sound: boolean): PressMode => jam.pads[i]?.mode ?? (sound ? jam.sounds : jam.mode);
export const everyOfPad = (jam: Jam, i: number): number => jam.pads[i]?.every ?? jam.every;

const mod = (a: number, b: number) => a - Math.floor(a / b) * b;

/**
 * Un golpe grabado: de cuándo se pulsó a cuándo se soltó (sin él, suena entero), en pasos del transporte, a su sitio en una vuelta de
 * `length` que empezó en `from`. Primero se ajusta y después se da la vuelta: lo de justo antes del final es del principio.
 */
export function placeHit(on: number, off: number | undefined, from: number, length: number, snap: number): { start: number; length: number; at: number } {
  const at = snap > 0 ? Math.round((on - from) / snap) * snap : on - from;
  const lasts = off === undefined ? 0 : Math.min(length, Math.max(snap || 0.25, snap > 0 ? Math.round((off - on) / snap) * snap : off - on));
  return { start: mod(at, length), length: lasts, at: from + at };
}

/**
 * Lo que tocó un patrón lanzado, como notas de una vuelta que empezó en `from`: sus vueltas (de `lap` pasos, desde `phase`) entre
 * `start` y `end`. De lo que dure más que la vuelta, queda lo último.
 */
export function unroll(
  notes: ReadonlyMap<Channel, readonly PatternNote[]>, { lap, phase, start, end }: { lap: number; phase: number; start: number; end: number }, from: number, length: number,
): Map<Channel, PatternNote[]> {
  const first = Math.max(start, end - length);
  const out = new Map<Channel, PatternNote[]>();
  for (const [channel, all] of notes) {
    const mine: PatternNote[] = [];
    for (let at = phase + Math.floor((first - phase) / lap) * lap; at < end; at += lap) {
      for (const n of all) {
        const when = at + n.start;
        if (n.start >= lap || when < first || when >= end) continue;
        mine.push({ ...n, start: mod(when - from, length), length: Math.min(n.length, end - when) });
      }
    }
    if (mine.length > 0) out.set(channel, mine);
  }
  return out;
}

/** Añade esas notas a un patrón, en lugar de las iguales que tenga en el mismo sitio. */
export function layer(pattern: Pattern, channel: Channel, added: readonly PatternNote[]): void {
  const same = (a: PatternNote, b: PatternNote) => a.note === b.note && Math.abs(a.start - b.start) < 1e-6;
  const old = pattern.notes.get(channel) ?? [];
  pattern.notes.set(channel, [...old.filter((n) => !added.some((m) => same(n, m))), ...added].sort((a, b) => a.start - b.start));
}
