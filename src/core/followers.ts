import { compileChannel, compileMixer, parseTarget, STRIDE, type ChannelBase, type Target } from './automation.ts';
import { SLOTS } from './effects.ts';
import type { MixerTrack } from './mixer.ts';

/**
 * Mandos que siguen a un modulador del mixer (el efecto `controller`). El modulador da un valor de 0 a 1 y el mando va de `from` a
 * `to`, también de 0 a 1 de su recorrido. Mientras lo sigue, manda sobre su valor fijo y sobre lo grabado.
 */
export interface Follow {
  /** El modulador, con el identificador de su mezcla: así, si se mueve, cambia con los demás. */
  source: string;
  target: string;
  from: number;
  to: number;
}

const within = (x: unknown, reset: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : reset);
const slotOf = (source: string) => {
  const t = parseTarget(source);
  return t && 'track' in t && t.slot !== undefined && t.param === 'mix' ? t.track * SLOTS + t.slot : undefined;
};
/** Los que se aplican al compilar, y el tempo, no los toca el hilo de audio: no pueden seguir a nada. */
export function canFollow(id: string): boolean {
  const t: Target | undefined = parseTarget(id);
  if (!t) return false;
  if ('main' in t) return t.param === 'volume';
  if ('channel' in t) return /^(volume|pan|pitch|muted|synth\.\w+|sampler\.\w+)$/.test(t.param);
  return true;
}

/** Lee los que pueden venir de cualquier sitio. Un mando sigue a uno solo. */
export function readFollows(raw: unknown): Follow[] {
  const found = new Map<string, Follow>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const { source, target, from, to } = (item ?? {}) as Partial<Record<keyof Follow, unknown>>;
    if (typeof source !== 'string' || typeof target !== 'string' || slotOf(source) === undefined || !canFollow(target)) continue;
    found.set(target, { source, target, from: within(from, 0), to: within(to, 1) });
  }
  return [...found.values()];
}

/** Cómo cambian al cambiar unos identificadores: ver `Song.renameLanes`. */
export const renameFollows = (all: readonly Follow[], to: (id: string) => string | undefined): Follow[] => all.flatMap((f) => {
  const [source, target] = [to(f.source), to(f.target)];
  return source === undefined || target === undefined ? [] : [{ ...f, source, target }];
});

/**
 * Lo que tiene que hacer el hilo de audio: de qué ranura lee y, para cada una de las partes del recorrido, las órdenes del
 * motor (qué, y sus tres datos). Entre dos partes se va en línea recta.
 */
export interface FollowTable { place: number; orders: number; table: Float64Array<ArrayBuffer> }
export const PARTS = 64;

function tableOf({ source, from, to }: Follow, compile: (fraction: number) => Float64Array): FollowTable | undefined {
  const place = slotOf(source);
  if (place === undefined) return undefined;
  const each = Array.from({ length: PARTS + 1 }, (_, i) => compile(from + ((to - from) * i) / PARTS));
  const orders = each[0].length / STRIDE;
  if (orders === 0) return undefined;
  const table = new Float64Array((PARTS + 1) * orders * 4);
  each.forEach((events, i) => {
    for (let o = 0; o < orders; o++) table.set(events.subarray(o * STRIDE + 1, o * STRIDE + 5), (i * orders + o) * 4);
  });
  return { place, orders, table };
}

/** Las de un canal. `follows`, solo los suyos, con el parámetro de destino. */
export const channelTables = (base: ChannelBase, follows: readonly Follow[]): FollowTable[] =>
  follows.flatMap((f) => tableOf(f, (x) => compileChannel(base, new Map([[(parseTarget(f.target) as { param: string }).param, [[0, x]]]]))) ?? []);
export const mixerTables = (tracks: readonly MixerTrack[], bpm: number, volume: number, follows: readonly Follow[]): FollowTable[] =>
  follows.flatMap((f) => tableOf(f, (x) => compileMixer(tracks, bpm, new Map([[f.target, [[0, x]]]]), volume)) ?? []);

/** Los reparte: a cada canal los suyos, y el resto al mixer. */
export function splitFollows(all: readonly Follow[]): { channels: Map<number, Follow[]>; mixer: Follow[] } {
  const channels = new Map<number, Follow[]>();
  const mixer: Follow[] = [];
  for (const f of all) {
    const t = parseTarget(f.target);
    if (t && 'channel' in t) channels.set(t.channel, [...channels.get(t.channel) ?? [], f]);
    else mixer.push(f);
  }
  return { channels, mixer };
}

/** Mueve los mandos en el hilo de audio, con lo último que dio cada modulador. */
export class FollowPlayer {
  private tables: readonly FollowTable[] = [];
  private last: number[] = [];

  constructor(private readonly apply: (op: number, a: number, b: number, c: number) => void) {}

  set(tables: readonly FollowTable[]): void {
    this.tables = tables;
    this.last = tables.map(() => NaN);
  }

  /** `again`: también los que no hayan cambiado, porque alguien ha podido tocar esos mandos. */
  run(values: ReadonlyMap<number, number>, again: boolean): void {
    this.tables.forEach(({ place, orders, table }, i) => {
      const value = values.get(place);
      if (value === undefined || (!again && Math.abs(value - this.last[i]) < 1e-4)) return;
      this.last[i] = value;
      const at = Math.min(PARTS - 1, Math.floor(value * PARTS));
      const share = value * PARTS - at;
      for (let o = 0; o < orders; o++) {
        const [a, b] = [(at * orders + o) * 4, ((at + 1) * orders + o) * 4];
        const mix = (n: number) => table[a + n] + (table[b + n] - table[a + n]) * share;
        this.apply(table[a], mix(1), mix(2), mix(3));
      }
    });
  }
}
