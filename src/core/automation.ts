import { paramsOf, paramToDsp, positionOf, positionsOf, SLOTS, valueAt as valueOf, type Effect, type Range } from './effects.ts';
import { SHAPE_PARAMS, type SamplerShape } from './sampler-shape.ts';
import { inEngine, type SynthSpec } from './synth-spec.ts';
import { plugins, type PluginState } from './plugins.ts';
import type { SynthState } from './synth.ts';
import { SYNTHS } from './synth.ts';
import { gainsOf, MAX_VOLUME, TRACKS, type MixerTrack } from './mixer.ts';

/**
 * Los movimientos de los mandos, grabados como eventos. Cada mando tiene un identificador que se guarda en los
 * proyectos, y su valor va de 0 a 1, de un extremo a otro de su recorrido. Los toca el hilo de audio, ya convertidos
 * en números del motor, así que al exportar salen igual.
 */

/** Paso y valor. */
export type Point = readonly [step: number, value: number];
/** Los eventos de cada mando, en orden. */
export type Lanes = Map<string, Point[]>;
/** Los mismos, para guardarlos: paso, valor, paso, valor… */
export type PackedLanes = Record<string, number[]>;

/** Los mandos de la consola que no son de un canal ni de una pista. */
export const MAIN_PARAMS = ['volume', 'swing', 'tempo'] as const;
export type MainParam = (typeof MAIN_PARAMS)[number];
export type Target = { channel: number; param: string } | { track: number; slot?: number; param: string } | { main: true; param: MainParam };
/** El volumen general, el swing y el tempo de la canción (este último, de `TEMPO_MIN` a `TEMPO_MAX`, en `tempo.ts`). */
export const mainTarget = (param: MainParam) => `main.${param}`;
/**
 * `param`: `volume`, `pan`, `pitch`, `muted`, `synth.` o `sampler.` y el parámetro, o uno de lo que hace con sus notas
 * (`time.`, `arp.`, `echo.` o `tracking.`, que aplica la canción al compilar).
 */
export const channelTarget = (channel: number, param: string) => `c${channel}.${param}`;
/** `param`: `volume`, `pan`, `separation` o `muted`. */
export const trackTarget = (track: number, param: string) => `t${track}.${param}`;
/** `param`: `on` (si está encendido), `mix` o un parámetro del efecto. */
export const effectTarget = (track: number, slot: number, param: string) => `t${track}.fx${slot}.${param}`;

/** Los que solo están encendidos o apagados. */
export const isSwitch = (id: string) => /\.(?:muted|on)$/.test(id);

export function parseTarget(id: string): Target | undefined {
  const main = /^main\.(\w+)$/.exec(id)?.[1];
  if (main !== undefined) return MAIN_PARAMS.includes(main as MainParam) ? { main: true, param: main as MainParam } : undefined;
  const channel = /^c(\d{1,9})\.([\w.]+)$/.exec(id);
  if (channel) return { channel: Number(channel[1]), param: channel[2] };
  const [, track, slot, param] = /^t(\d{1,3})\.(?:fx(\d)\.)?(\w+)$/.exec(id) ?? [];
  if (!param || Number(track) >= TRACKS || Number(slot ?? 0) >= SLOTS) return undefined;
  return { track: Number(track), ...(slot !== undefined && { slot: Number(slot) }), param };
}

export const fractionOf = (p: Range, value: number) => positionOf(p, value) / positionsOf(p);
export const atFraction = (p: Range, fraction: number) => valueOf(p, Math.round(fraction * positionsOf(p)));

const round = (x: number, to: number) => Math.round(x * to) / to;

/** El último valor anterior o igual a ese paso. */
export function valueAt(points: readonly Point[], step: number): number | undefined {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle][0] <= step) low = middle + 1;
    else high = middle;
  }
  return points[low - 1]?.[1];
}

export const packLanes = (lanes: Lanes): PackedLanes => Object.fromEntries([...lanes].map(([id, points]) => [id, points.flat()]));
export const unpackLanes = (packed: PackedLanes): Lanes => new Map(Object.entries(packed).map(([id, flat]) => [id, pairs(flat)]));
const pairs = (flat: readonly unknown[]) => Array.from({ length: Math.floor(flat.length / 2) }, (_, i) => [flat[i * 2], flat[i * 2 + 1]] as unknown as Point);

/** Los separa por quien los toca: cada canal los suyos, por parámetro, y el resto el mezclador, con los generales. */
export function splitLanes(lanes: Lanes): { channels: Map<number, Map<string, Point[]>>; mixer: Lanes } {
  const channels = new Map<number, Map<string, Point[]>>();
  const mixer: Lanes = new Map();
  for (const [id, points] of lanes) {
    const target = parseTarget(id);
    if (!target) continue;
    if (!('channel' in target)) {
      mixer.set(id, points);
      continue;
    }
    const own = channels.get(target.channel);
    if (own) own.set(target.param, points);
    else channels.set(target.channel, new Map([[target.param, points]]));
  }
  return { channels, mixer };
}

/** Lee unos eventos que pueden venir de cualquier sitio. */
export function readLanes(raw: unknown): PackedLanes {
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([id, flat]) => {
    if (!parseTarget(id) || !Array.isArray(flat)) return [];
    const points = pairs(flat).filter(([step, value]) => Number.isFinite(step) && Number.isFinite(value) && step >= 0 && step <= 1e5)
      .map(([step, value]): Point => [step, Math.min(1, Math.max(0, value))]).sort((a, b) => a[0] - b[0]);
    return points.length > 0 ? [[id, points.flat()]] : [];
  }));
}

// --- para el motor ---

/** Números por orden: paso, qué, y sus datos. El mismo tamaño que una nota, para usar el mismo secuenciador. */
export const STRIDE = 5;
export const OPS = {
  /** Izquierda y derecha. */
  gains: 0,
  /** Semitonos de desvío. */
  bend: 1,
  /** Parámetro del instrumento y valor. */
  synth: 2,
  mute: 3,
  /** Pista, y lo que va a su lado izquierdo de cada uno. */
  trackLeft: 4,
  trackRight: 5,
  /** Pista y ranura, parámetro y valor. */
  effect: 6,
  /** Pista y ranura, y mezcla. */
  wet: 7,
  /** Parámetro del sampler y valor. */
  shape: 8,
  /** Volumen general, de 0 a 1. */
  volume: 9,
} as const;

type Command = [step: number, op: number, a: number, b: number, c: number];
const pack = (commands: Command[]) => Float64Array.from(commands.sort((a, b) => a[0] - b[0]).flat());

/** Recorre a la vez varios mandos que acaban en la misma orden. Empieza siempre por el principio de la vuelta. */
function together<K extends string>(lanes: ReadonlyMap<string, readonly Point[]>, base: Record<K, number>, visit: (step: number, now: Record<K, number>) => void): void {
  const keys = (Object.keys(base) as K[]).filter((k) => lanes.get(k)?.length);
  if (keys.length === 0) return;
  const all = keys.flatMap((key) => lanes.get(key)!.map(([step, value]) => ({ key, step, value }))).sort((a, b) => a.step - b.step);
  const now = { ...base };
  if (all[0].step > 0) visit(0, now);
  for (let i = 0; i < all.length; i++) {
    now[all[i].key] = all[i].value;
    if (all[i + 1]?.step !== all[i].step) visit(all[i].step, now);
  }
}

export interface ChannelBase { volume: number; pan: number; pitch: number; pitchRange: number; muted: boolean; synth?: SynthState; params?: { shape: SamplerShape } }

/** Ganancias de cada lado de un canal. Balance: girar hacia un lado solo baja el otro. */
export function channelGains(volume: number, pan: number): [number, number] {
  const level = volume ** 2;
  return [level * Math.min(1, 1 - pan), level * Math.min(1, 1 + pan)];
}

/** Un mando de un plugin: su número, detrás del del propio plugin, y su valor tal cual. */
function pluginMoves({ key }: PluginState, id: string, points: readonly Point[], put: (step: number, param: number, value: number) => void): void {
  const knob = Number(id);
  if (Number.isInteger(knob)) together(new Map([[id, points]]), { [id]: plugins.valueOf(key, knob) ?? points[0]?.[1] ?? 0 }, (step, now) => put(step, knob + 1, now[id]));
}

/** Las órdenes de un canal. `lanes`, por el parámetro. */
export function compileChannel(base: ChannelBase, lanes: ReadonlyMap<string, readonly Point[]>): Float64Array {
  const out: Command[] = [];
  together(lanes, { volume: base.volume, pan: (base.pan + 1) / 2 }, (step, { volume, pan }) => {
    out.push([step, OPS.gains, ...channelGains(volume, pan * 2 - 1), 0]);
  });
  together(lanes, { pitch: (base.pitch + 1) / 2 }, (step, { pitch }) => out.push([step, OPS.bend, (pitch * 2 - 1 - base.pitch) * base.pitchRange, 0, 0]));
  together(lanes, { muted: Number(base.muted) }, (step, { muted }) => out.push([step, OPS.mute, Number(muted >= 0.5), 0, 0]));
  const { synth } = base;
  const each = (prefix: string, op: number, specs: readonly SynthSpec[], values: Readonly<Record<string, number>>) => specs.forEach((p, index) => {
    const id = `${prefix}.${p.id}`;
    together(lanes, { [id]: fractionOf(p, values[p.id]) }, (step, now) => out.push([step, op, index, atFraction(p, now[id]), 0]));
  });
  if (synth?.plugin) {
    for (const [id, points] of lanes) if (id.startsWith('synth.')) pluginMoves(synth.plugin, id.slice(6), points, (step, param, value) => out.push([step, OPS.synth, param, value, 0]));
  } else if (synth) each('synth', OPS.synth, SYNTHS[synth.id].params.filter(inEngine), synth.params);
  else if (base.params) each('sampler', OPS.shape, SHAPE_PARAMS, base.params.shape);
  return pack(out);
}

/** Las órdenes del mezclador. `lanes`, por su identificador. `volume`, el general. */
export function compileMixer(tracks: readonly MixerTrack[], bpm: number, lanes: Lanes, volume = 1): Float64Array {
  const out: Command[] = [];
  const main = mainTarget('volume');
  together(lanes, { [main]: volume }, (step, now) => out.push([step, OPS.volume, now[main], 0, 0]));
  const byTrack = new Map<number, Map<string, readonly Point[]>>();
  const add = (track: number, param: string, points: readonly Point[]) => {
    const own = byTrack.get(track);
    if (own) own.set(param, points);
    else byTrack.set(track, new Map([[param, points]]));
  };
  const effects: (() => void)[] = [];
  /** De cada efecto, su mezcla y si está encendido, que acaban en la misma orden. */
  const wets = new Map<Effect, Map<string, readonly Point[]>>();
  for (const [id, points] of lanes) {
    const target = parseTarget(id);
    if (!target || !('track' in target) || !tracks[target.track]) continue;
    const { track, slot, param } = target;
    if (slot === undefined) add(track, param, points);
    else if (param === 'mix' || param === 'on') {
      const effect = tracks[track].effects[slot];
      if (!effect) continue;
      const own = wets.get(effect);
      if (own) own.set(param, points);
      else {
        const both = new Map([[param, points]]);
        wets.set(effect, both);
        effects.push(() => together(both, { mix: effect.mix, on: Number(effect.on) }, (step, { mix, on }) => out.push([step, OPS.wet, track * SLOTS + slot, on >= 0.5 && !tracks[track].bypassed ? mix : 0, 0])));
      }
    } else effects.push(() => compileEffect(out, tracks[track].effects[slot], track * SLOTS + slot, param, points, bpm));
  }
  for (const [track, own] of byTrack) {
    const t = tracks[track];
    together(own, { volume: t.volume / MAX_VOLUME, pan: (t.pan + 1) / 2, separation: (t.separation + 1) / 2, muted: Number(t.muted) }, (step, now) => {
      const [ll, lr, rl, rr] = gainsOf({ ...t, volume: now.volume * MAX_VOLUME, pan: now.pan * 2 - 1, separation: now.separation * 2 - 1, muted: now.muted >= 0.5 });
      out.push([step, OPS.trackLeft, track, ll, lr], [step, OPS.trackRight, track, rl, rr]);
    });
  }
  for (const compile of effects) compile();
  return pack(out);
}

function compileEffect(out: Command[], effect: Effect | undefined, place: number, param: string, points: readonly Point[], bpm: number): void {
  if (!effect) return;
  if (effect.plugin) return pluginMoves(effect.plugin, param, points, (step, index, value) => out.push([step, OPS.effect, place, index, value]));
  const one = new Map([[param, points]]);
  const params = paramsOf(effect.id);
  const index = params.findIndex((p) => p.id === param);
  if (index < 0) return;
  const p = params[index];
  together(one, { [param]: fractionOf(p, effect.params[p.id] ?? p.reset) }, (step, now) =>
    out.push([step, OPS.effect, place, index, paramToDsp(p, atFraction(p, now[param]), bpm)]));
}

/** Dibuja una línea entre dos pasos, con un punto cada `grid`. Lo de después sigue como estaba. */
export function paintLane(points: readonly Point[], from: number, to: number, start: number, end: number, grid: number, length: number): Point[] {
  if (from > to) return paintLane(points, to, from, end, start, grid, length);
  const after = to + grid;
  const then = valueAt(points, after);
  const line: Point[] = [];
  for (let at = from; at <= to; at += grid) line.push([at, round(to === from ? end : start + (end - start) * (at - from) / (to - from), 1e4)]);
  if (then !== undefined && after < length && !points.some(([step]) => step === after)) line.push([after, then]);
  return [...points.filter(([step]) => step < from), ...line, ...points.filter(([step]) => step >= after)];
}

// --- grabar ---

export interface KnobTake {
  /** Donde se apunta. */
  readonly lanes: Lanes;
  index(step: number): number;
  length(): number;
  /** Antes de cada movimiento, con el paso del transporte. */
  onWrite?(step: number): void;
}

/** Separación mínima entre dos eventos, en pasos. */
const GAP = 1 / 24;

/** Apunta los mandos que se mueven. Los tiempos van en pasos del transporte. */
export class KnobRecorder {
  private readonly held = new Map<string, { last: number; value: number }>();

  constructor(private readonly o: KnobTake) {}

  /** `before`: cómo estaba antes de tocarlo. */
  write(id: string, value: number, at: number, before: number): void {
    // El reloj de lo que se oye puede retroceder un pelo.
    const step = round(Math.max(at, this.held.get(id)?.last ?? at), 1e3);
    this.o.onWrite?.(step);
    if (!this.o.lanes.get(id)?.length) this.o.lanes.set(id, [[0, round(before, 1e4)]]);
    this.advance(id, step);
    const held = { last: step, value: round(value, 1e4) };
    this.held.set(id, held);
    this.put(id, this.o.index(step), held.value);
  }

  /** Lo que se sigue tocando borra lo que había por donde pasa. */
  tick(step: number): void {
    for (const id of this.held.keys()) this.advance(id, step);
  }

  release(id: string, step: number): void {
    this.advance(id, step);
    this.held.delete(id);
  }

  finish(step: number): void {
    for (const id of [...this.held.keys()]) this.release(id, step);
  }

  private advance(id: string, at: number): void {
    const step = round(at, 1e3);
    const held = this.held.get(id);
    const points = this.o.lanes.get(id);
    // Ya no están si se ha cambiado de patrón a medias.
    if (!held || !points || step <= held.last) return;
    // Redondeados como los puntos: si no, el que se acaba de apuntar podría quedar delante y borrarse.
    const [from, to] = [held.last, step].map((x) => round(this.o.index(x), 1e3));
    const whole = step - held.last >= this.o.length();
    held.last = step;
    const wraps = whole || to < from;
    const kept = points.filter(([at]) => !(whole || (wraps ? at > from || at <= to : at > from && at <= to)));
    if (kept.length !== points.length) points.splice(0, Infinity, ...kept);
    // Ha pasado por el principio: ahí tiene que quedar lo que había en la mano.
    if (wraps) this.put(id, 0, held.value);
  }

  private put(id: string, at: number, value: number): void {
    const points = this.o.lanes.get(id)!;
    const step = round(at, 1e3);
    const kept = points.filter(([p]) => Math.abs(p - step) >= GAP || (p === 0 && step > 0));
    const place = kept.findIndex(([p]) => p > step);
    kept.splice(place < 0 ? kept.length : place, 0, [step, value]);
    points.splice(0, Infinity, ...kept);
  }
}
