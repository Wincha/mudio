import { LIVE_PRECISION, type Precision } from './precision.ts';
import type { InputChunk } from './audio-take.ts';
import {
  createEffect, EFFECTS, followsTempo, number, readEffects, SLOTS, toDsp, impulseShape, type Effect, type EffectId, type EffectState, type ImpulseFile, type ParamId,
} from './effects.ts';
import type { PluginState } from './plugins.ts';
import { impulseOf } from './impulse.ts';
import type { SampleData } from './types.ts';
import { color, text } from './read.ts';
import { mixerTables, splitFollows, type Follow, type FollowTable } from './followers.ts';
import { REPORT } from '../engines/mail.ts';
import { compileMixer, effectTarget, parseTarget, type Lanes } from './automation.ts';
import type { Segment, Sequence } from './step-sequencer.ts';

/** Pistas, contando la general. Tiene que coincidir con `TRACKS` de `mixer.rs`. */
export const TRACKS = 126;
/** Un canal que va aquí no es de la canción: solo suena con `listenAside`, en su lugar. */
export const ASIDE = TRACKS;
/** Y aquí, la claqueta cuando va por su lado (`splitClick`). */
export const CLICK = TRACKS + 1;
/** La pista general, por donde pasan las demás. */
export const MASTER = 0;
export const MAX_VOLUME = 1.25;

/**
 * Qué escucha una pista de la entrada de audio (el micro o la de la tarjeta): los dos lados o uno, que suena en los dos.
 * Se guarda por nombre: solo se añade.
 */
export const INPUTS = ['stereo', 'left', 'right'] as const;
export type TrackInput = typeof INPUTS[number];

/** A qué pista va otra, y con qué nivel. 1 son 0 dB. */
export interface Send { track: number; level: number }

export interface MixerTrack {
  /** Vacío si es el automático. */
  name: string;
  color?: string;
  /** Recorrido del fader: 1 son 0 dB. */
  volume: number;
  pan: number;
  muted: boolean;
  /** Separación entre los dos lados: -1 es mono, 0 tal cual y 1, el doble. */
  separation: number;
  /** Con los lados cambiados. */
  swapped: boolean;
  /** Con la fase invertida. */
  inverted: boolean;
  /** Lo que entra en ella de la entrada de audio, con sus efectos; sin nada, ninguna. */
  input?: TrackInput;
  /** Con todos sus efectos apagados a la vez, sin tocar cuáles lo estaban: para oírla con ellos y sin ellos. */
  bypassed?: boolean;
  /** Pistas a las que va, después del fader. De fábrica, solo la general. Nunca forman un círculo. */
  sends: Send[];
  /** Por ranuras, en el orden en que se aplican. Van antes del fader. */
  effects: (Effect | undefined)[];
}
/** Lo que se guarda de una pista. Las que siguen de fábrica no se guardan. */
/** Los archivos que usan los efectos de esas pistas. */
export const impulsesOf = (tracks: readonly { track: number; effects: readonly EffectState[] }[]) =>
  tracks.flatMap(({ track, effects }) => effects.flatMap((e) => (e.impulse ? [{ ...e.impulse, track }] : [])));
export interface TrackState extends Omit<MixerTrack, 'effects'> { track: number; effects: EffectState[] }

export type ToMixer =
  /** Cuánto va de cada lado a cada lado: izquierda de izquierda, izquierda de derecha, y lo mismo a la derecha. */
  | { type: 'track'; track: number; gains: number[] }
  | { type: 'sends'; track: number; sends: { track: number; gain: number }[] }
  /** Deja una ranura así. Con `kind` 0, vacía; si ya está ese efecto, sigue sonando. */
  | { type: 'effect'; track: number; slot: number; kind: number; wet: number; params: number[] }
  /** La respuesta al impulso del efecto de esa ranura, los dos lados. */
  | { type: 'impulse'; track: number; slot: number; sides: Float32Array<ArrayBuffer>[] }
  | { type: 'swap'; track: number; a: number; b: number }
  /** Lo que se mueve solo. Ver `automation.ts`. */
  | { type: 'automation'; sequence: Sequence }
  | { type: 'transport'; segment: Segment | null }
  /** Contesta 'pong' cuando ha recibido todo lo anterior. */
  | { type: 'ping' }
  /** Mandar también el nivel de cada pista, y no solo el general. */
  | { type: 'watch'; on: boolean }
  /** Los medidores de efectos que se ven: pista y ranura de cada uno, seguidas. */
  | { type: 'meters'; slots: number[] }
  /** Los analizadores que se ven, igual. */
  | { type: 'scopes'; slots: number[] }
  /** Volumen general, de 0 a 1. */
  | { type: 'volume'; volume: number }
  /** Las pistas que escuchan la entrada de audio: de cada una, su número y el lado (1 los dos, 2 el izquierdo, 3 el derecho). */
  | { type: 'inputs'; inputs: number[] }
  /** Los mandos del mixer que siguen a un modulador, y todas las ranuras que hay que leer, también para los canales. */
  | { type: 'follow'; tables: readonly FollowTable[]; places: readonly number[] }
  /** Mandar lo que entra, tal cual, para grabarlo. Al acabar manda lo que quede y contesta 'captured'. */
  | { type: 'capture'; on: boolean }
  /** Mandar lo que sale, ya con el limitador, para grabarlo. Al acabar, lo mismo: lo que quede y 'taped'. */
  | { type: 'tape'; on: boolean }
  /** Que se oiga lo que va a `ASIDE`, en vez de la canción. */
  | { type: 'aside'; on: boolean }
  /** Lo que va a `CLICK`, por la izquierda, y la canción, por la derecha. */
  | { type: 'split'; on: boolean }
  /** Cómo se leen los samples: vale para todo el motor. */
  | { type: 'precision'; precision: Precision };
/** Instante, los dos lados de la general y, de cada otra pista que suene, su número y sus dos lados. */
export type Levels = [time: number, left: number, right: number, ...tracks: number[]];
/** Lo que hace falta de quien toca: ver `Link`, en `engines/link.ts`. */
export interface MixerNode {
  readonly link: { post(message: ToMixer): void; onReport(kind: number, numbers: ArrayLike<number>, samples: Float32Array<ArrayBuffer>): void };
  readonly context: { readonly sampleRate: number };
}
/** Los dos lados de un trozo de audio, uno detrás de otro. */
const halves = (x: Float32Array<ArrayBuffer>): InputChunk['sides'] => [x.subarray(0, x.length / 2), x.subarray(x.length / 2)];

const plain = (track: number) => ({
  name: '', color: undefined, volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, input: undefined, bypassed: undefined,
  sends: track === MASTER ? [] : [{ track: MASTER, level: 1 }] as Send[],
});
const fresh = (_: unknown, track: number): MixerTrack => ({ ...plain(track), effects: Array.from({ length: SLOTS }, () => undefined) });
const sameSends = (a: readonly Send[], b: readonly Send[]) =>
  a.length === b.length && a.every((s, i) => s.track === b[i].track && s.level === b[i].level);
/** Si su salida está como de fábrica. */
export const isPlainOutput = (t: MixerTrack, track: number) =>
  t.separation === 0 && !t.swapped && !t.inverted && sameSends(t.sends, plain(track).sends);
const isFresh = (t: MixerTrack, track: number) => t.name === '' && !t.color && t.volume === 1 && t.pan === 0 && !t.muted
  && isPlainOutput(t, track) && !t.input && !t.bypassed && !t.effects.some(Boolean);

/** Lee los envíos de una pista, que pueden venir de cualquier sitio. Sin ellos, va a la general. */
export function readSends(track: number, raw: unknown): Send[] {
  if (track === MASTER || !Array.isArray(raw)) return plain(track).sends;
  const found = new Map<number, Send>();
  for (const item of raw) {
    const { track: to, level = 1 } = (item ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(to) || (to as number) < 0 || (to as number) >= TRACKS || to === track || found.has(to as number)) continue;
    found.set(to as number, { track: to as number, level: typeof level === 'number' ? Math.min(1, Math.max(0, level)) : 1 });
  }
  return [...found.values()];
}

/** Lee una pista guardada, que puede venir de cualquier sitio. */
export function readTrack(raw: object): TrackState {
  const t = raw as Record<string, unknown>;
  const track = Math.round(number(t.track, 0, TRACKS - 1, 0));
  return {
    track, name: text(t.name ?? ''), color: color(t.color),
    volume: number(t.volume, 0, MAX_VOLUME, 1), pan: number(t.pan, -1, 1, 0), muted: t.muted === true,
    separation: number(t.separation, -1, 1, 0), swapped: t.swapped === true, inverted: t.inverted === true,
    ...(INPUTS.includes(t.input as TrackInput) && { input: t.input as TrackInput }),
    ...(t.bypassed === true && { bypassed: true }),
    sends: readSends(track, t.sends), effects: readEffects(t.effects),
  };
}

/** Cuánto va de cada lado a cada lado con los ajustes de una pista. */
export function gainsOf({ volume, pan, muted, separation, swapped, inverted }: Omit<MixerTrack, 'sends' | 'effects'>): number[] {
  const level = muted ? 0 : gainOf(volume) * (inverted ? -1 : 1);
  // Lo común a los dos lados no cambia; lo que los distingue crece o desaparece.
  const own = 1 + separation / 2;
  const other = 0 - separation / 2;
  const [a, b] = swapped ? [other, own] : [own, other];
  // Balance, como en los canales: girar hacia un lado solo baja el otro.
  const left = level * Math.min(1, 1 - pan);
  const right = level * Math.min(1, 1 + pan);
  return [left * a, left * b, right * b, right * a];
}

/** Ganancia de una posición del fader. Con esta curva, arriba del todo son +5,6 dB. */
export const gainOf = (volume: number) => volume ** 2.89;

/** El mezclador: los ajustes de las pistas. El sonido lo hace su nodo, que tiene una entrada por pista. */
export class Mixer {
  readonly tracks = Array.from({ length: TRACKS }, fresh);
  /** Las pistas en solo y, para cuando se quite, cuáles estaban calladas. */
  private alone?: { tracks: string; muted: boolean[] };
  private tempo = 130;
  private main = 1;
  private reading: Precision = LIVE_PRECISION;
  private moves: { lanes: Lanes; length: number; offset: number } = { lanes: new Map(), length: 16, offset: 0 };
  private automated: Float64Array = new Float64Array();
  /** Avisa de que unos mandos han cambiado de identificador, por mover o quitar un efecto. */
  onRename: (to: (id: string) => string | undefined) => void = () => {};
  private readonly pings: (() => void)[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly levels = new Set<(levels: Levels) => void>();
  private readonly loads = new Set<(load: number) => void>();
  /** Por pista y ranura (`track * SLOTS + slot`). */
  private readonly meters = new Map<number, Set<(db: number) => void>>();
  private readonly scopes = new Map<number, Set<(samples: Float32Array, frame: number) => void>>();

  /** De dónde salen los archivos de las respuestas al impulso. */
  samples: (id: string) => Promise<SampleData> = () => Promise.reject(new Error('Sin biblioteca'));
  /** Mete un archivo en la biblioteca de la canción. */
  addSample: (file: File) => Promise<{ id: string; seconds: number }> = () => Promise.reject(new Error('Sin biblioteca'));
  /** Lo que cada reverb por convolución tiene ya en el motor, y las que esperan a que se deje de mover un mando. */
  private readonly impulses = new WeakMap<Effect, string>();
  private readonly waiting = new Map<Effect, ReturnType<typeof setTimeout>>();
  private preparing = Promise.resolve();

  constructor(readonly node: MixerNode) {
    node.link.onReport = (kind, x, samples) => {
      const places = (all: Map<number, Set<(...now: never[]) => void>>, at: number) => all.get(x[at] * SLOTS + x[at + 1]) ?? [];
      switch (kind) {
        case REPORT.levels: return this.levels.forEach((listener) => listener(Array.from(x) as Levels));
        case REPORT.meters:
          for (let i = 0; i < x.length; i += 3) for (const listener of places(this.meters, i)) (listener as (db: number) => void)(x[i + 2]);
          return;
        case REPORT.scope:
          for (const listener of places(this.scopes, 0)) (listener as (samples: Float32Array, frame: number) => void)(samples, x[2]);
          return;
        case REPORT.load: return this.loads.forEach((listener) => listener(x[0]));
        case REPORT.latency:
          this.late = x[0];
          return this.onLatency();
        case REPORT.input: return this.taking({ frame: x[0], sides: halves(samples) });
        case REPORT.output: {
          const sides = halves(samples);
          for (const listener of this.taping.keys()) listener(sides);
          return;
        }
        case REPORT.captured: return this.captured();
        case REPORT.taped: return this.taped.shift()?.();
        case REPORT.pong: return this.pings.shift()?.();
      }
    };
  }

  private late = 0;
  /** Muestras que tarda en salir lo que toca un canal, por los efectos que retrasan: las demás pistas los esperan. */
  get latency(): number { return this.late; }
  onLatency: () => void = () => {};

  /** Espera a que estén mandadas las respuestas al impulso, que pueden venir de un archivo. */
  settled(): Promise<void> { return this.preparing; }

  /** Calcula la respuesta de una reverb por convolución y la manda, si ha cambiado. */
  private sendImpulse(track: number, e: Effect): void {
    const shape = impulseShape(e);
    const key = JSON.stringify([shape, shape.space === 'file' && e.impulse?.id]);
    if (this.impulses.get(e) === key) return;
    const first = !this.impulses.has(e);
    this.impulses.set(e, key);
    const put = (own?: SampleData) => {
      const slot = this.tracks[track].effects.indexOf(e);
      // Se ha podido quitar, o cambiar otra vez, mientras se preparaba.
      if (slot >= 0 && this.impulses.get(e) === key) this.post({ type: 'impulse', track, slot, sides: impulseOf(shape, this.node.context.sampleRate, own) });
    };
    const prepare = () => {
      this.waiting.delete(e);
      if (shape.space !== 'file') return put();
      this.preparing = Promise.all([this.preparing, this.samples(e.impulse!.id).then(put, console.error)]).then(() => {});
    };
    clearTimeout(this.waiting.get(e));
    // Al girar un mando, solo la última.
    if (first) prepare();
    else this.waiting.set(e, setTimeout(prepare, 120));
  }

  /** Le pone un archivo a una reverb por convolución, y la pasa a él. */
  setImpulse(track: number, slot: number, impulse: ImpulseFile): void {
    const effect = this.tracks[track].effects[slot];
    if (!effect) return;
    effect.impulse = impulse;
    this.changeEffect(track, slot, { params: { space: 0 } });
  }

  /** Espera a que el hilo de audio tenga todos los ajustes. */
  flush(): Promise<void> {
    return new Promise((resolve) => {
      this.pings.push(resolve);
      this.post({ type: 'ping' });
    });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Niveles, unas 60 veces por segundo mientras suena algo. */
  onLevels(listener: (levels: Levels) => void): () => void {
    this.levels.add(listener);
    return () => this.levels.delete(listener);
  }

  /** Quién recibe lo que sale, y si ya ha pedido parar. */
  private readonly taping = new Map<(sides: InputChunk['sides']) => void, boolean>();
  /** Los que esperan a que llegue lo último, por orden. */
  private readonly taped: (() => void)[] = [];
  /** Recibe lo que sale, tal como se oye. Devuelve cómo parar, que espera a lo último. */
  tape(listener: (sides: InputChunk['sides']) => void): () => Promise<void> {
    const wanted = () => [...this.taping.values()].some((leaving) => !leaving);
    if (!wanted()) this.post({ type: 'tape', on: true });
    this.taping.set(listener, false);
    let last: Promise<void> | undefined;
    return () => (last ??= new Promise((done) => {
      this.taped.push(() => {
        this.taping.delete(listener);
        done();
      });
      // Si otro lo sigue escuchando, solo se pide lo que haya hasta ahora.
      this.taping.set(listener, true);
      this.post({ type: 'tape', on: wanted() });
    }));
  }

  /** Que suene lo que va a `ASIDE` en vez de la canción, que sigue su curso. No se guarda ni se exporta. */
  listenAside(on: boolean): void { this.post({ type: 'aside', on }); }
  /** La claqueta por la izquierda y la canción entera por la derecha: para un batería, o para mandar cada lado a un sitio de la mesa. */
  splitClick(on: boolean): void { this.post({ type: 'split', on }); }

  private taking: (chunk: InputChunk) => void = () => {};
  private captured: () => void = () => {};
  /** Recibe lo que entra por la entrada de audio, sin pasar por los efectos. Devuelve cómo parar, que espera a lo último. De uno en uno. */
  capture(listener: (chunk: InputChunk) => void): () => Promise<void> {
    this.taking = listener;
    this.post({ type: 'capture', on: true });
    return () => new Promise((done) => {
      this.captured = done;
      this.post({ type: 'capture', on: false });
    });
  }

  /**
   * Cuánto baja la señal el efecto de esa ranura, unas 60 veces por segundo mientras alguien escuche. Si el efecto
   * cambia de ranura, hay que escuchar la nueva.
   */
  onMeter(track: number, slot: number, listener: (db: number) => void): () => void {
    return this.listen(this.meters, 'meters', track, slot, listener);
  }

  /** Lo último que ha pasado por el analizador de esa ranura, unas 60 veces por segundo mientras alguien escuche. */
  onScope(track: number, slot: number, listener: (samples: Float32Array, frame: number) => void): () => void {
    return this.listen(this.scopes, 'scopes', track, slot, listener);
  }

  /** Apunta lo que escucha alguien en una ranura, y le dice al hilo de audio todas las que tiene que mandar. */
  private listen<T>(all: Map<number, Set<T>>, type: 'meters' | 'scopes', track: number, slot: number, listener: T): () => void {
    const key = track * SLOTS + slot;
    const these = all.get(key) ?? new Set();
    all.set(key, these.add(listener));
    const send = () => this.post({ type, slots: [...all.keys()].flatMap((key) => [Math.floor(key / SLOTS), key % SLOTS]) });
    send();
    return () => {
      these.delete(listener);
      if (these.size === 0) all.delete(key);
      send();
    };
  }

  /** Lo que tarda en calcularse el audio, sobre lo que tiene, cada medio segundo. */
  onLoad(listener: (load: number) => void): () => void {
    this.loads.add(listener);
    return () => this.loads.delete(listener);
  }

  /** Pide también el nivel de cada pista. Solo mientras se estén viendo. */
  watch(on: boolean): void { this.post({ type: 'watch', on }); }

  /** Con qué precisión se leen los samples. No es de la canción: una al componer y otra al exportar. */
  set precision(precision: Precision) {
    if (precision === this.reading) return;
    this.reading = precision;
    this.post({ type: 'precision', precision });
  }

  /** Volumen general, de 0 a 1: el último paso antes de la salida, también al exportar. Va con el proyecto. */
  get volume(): number { return this.main; }
  set volume(volume: number) {
    if (volume === this.main) return;
    this.main = volume;
    this.post({ type: 'volume', volume });
    // Si se mueve solo, desde donde empieza a moverse.
    this.automate();
    for (const listener of this.listeners) listener();
  }

  /** Tempo del proyecto, para los efectos que lo siguen. */
  set bpm(bpm: number) {
    if (bpm === this.tempo) return;
    this.tempo = bpm;
    this.tracks.forEach((t, i) => t.effects.forEach((e, slot) => { if (e && followsTempo(e)) this.sendEffect(i, slot); }));
    this.automate();
  }

  /** Los mandos que se mueven solos mientras suena, en vueltas de esos pasos. */
  setAutomation(lanes: Lanes, length: number, offset: number): void {
    const before = this.moves;
    this.moves = { lanes, length, offset };
    if (before.length !== length || before.offset !== offset) this.automate(true);
    else this.automate();
    // Lo que ya no se mueve solo vuelve a su sitio.
    this.sendBase([...before.lanes.keys()].filter((id) => !lanes.has(id)));
  }

  /** Sigue al transporte, o para con `null`. */
  follow(segment: Segment | null): void {
    this.post({ type: 'transport', segment });
    if (!segment) this.sendBase(this.moves.lanes.keys());
  }

  private followed: readonly Follow[] = [];
  private sentFollows = '';
  /** Reparte a los canales los suyos: solo los que tienen su modulador encendido. */
  onFollows: (channels: ReadonlyMap<number, Follow[]>) => void = () => {};
  /** Los mandos de cualquier sitio que siguen a un modulador de aquí. */
  get follows(): readonly Follow[] { return this.followed; }
  set follows(all: readonly Follow[]) {
    const gone = this.followed.filter((f) => !all.some((x) => x.target === f.target));
    this.followed = all;
    this.sendFollows();
    this.sendBase(gone.map((f) => f.target));
    for (const listener of this.listeners) listener();
  }
  /** El sitio de un modulador, si lo hay ahí y está encendido. */
  private placeOf(source: string): number | undefined {
    const t = parseTarget(source);
    if (!t || !('track' in t) || t.slot === undefined) return undefined;
    const e = this.tracks[t.track].effects[t.slot];
    return e?.id === 'controller' && e.on && !this.tracks[t.track].bypassed ? t.track * SLOTS + t.slot : undefined;
  }
  private sendFollows(): void {
    if (this.followed.length === 0 && this.sentFollows === '') return;
    const live = this.followed.filter((f) => this.placeOf(f.source) !== undefined);
    const { channels, mixer } = splitFollows(live);
    const tables = mixerTables(this.tracks, this.tempo, this.main, mixer);
    const places = [...new Set(live.map((f) => this.placeOf(f.source)!))];
    // Con cada mando que se mueve se vuelve a mirar: solo se manda si cambia algo.
    const now = live.length === 0 ? '' : JSON.stringify([live, places, tables.map((x) => [x.place, ...x.table])]);
    if (now === this.sentFollows) return;
    this.sentFollows = now;
    this.post({ type: 'follow', tables, places });
    this.onFollows(channels);
  }

  private automate(moved = false): void {
    this.sendFollows();
    const { lanes, length, offset } = this.moves;
    if (lanes.size === 0 && this.automated.length === 0) return;
    const events = compileMixer(this.tracks, this.tempo, lanes, this.main);
    if (!moved && events.length === this.automated.length && events.every((n, i) => n === this.automated[i])) return;
    this.automated = events;
    this.post({ type: 'automation', sequence: { events, length, offset } });
  }

  private sendBase(ids: Iterable<string>): void {
    const done = new Set<string>();
    for (const id of ids) {
      const target = parseTarget(id);
      if (target && 'main' in target && target.param === 'volume') this.post({ type: 'volume', volume: this.main });
      if (!target || !('track' in target)) continue;
      const { track, slot } = target;
      const place = `${track}.${slot}`;
      if (done.has(place)) continue;
      done.add(place);
      if (slot === undefined) this.send(track);
      else this.sendEffect(track, slot);
    }
  }

  /** Pone un efecto en una ranura, con sus ajustes de fábrica, o la vacía. */
  setEffect(track: number, slot: number, id: EffectId | undefined, plugin?: PluginState): void {
    this.tracks[track].effects[slot] = id && createEffect(id, plugin);
    this.sendEffect(track, slot);
    this.forget(track, slot);
    this.changed();
  }

  changeEffect(track: number, slot: number, { params, ...to }: Partial<Pick<Effect, 'on' | 'mix' | 'plugin'>> & { params?: Partial<Record<ParamId, number>> }): void {
    const effect = this.tracks[track].effects[slot];
    if (!effect) return;
    Object.assign(effect, to);
    Object.assign(effect.params, params);
    this.sendEffect(track, slot);
    this.changed();
  }

  /** Lleva un efecto a otra ranura. Los que hay en medio se corren una, y todos siguen sonando. */
  moveEffect(track: number, from: number, to: number): void {
    if (from === to) return;
    const { effects } = this.tracks[track];
    const by = Math.sign(to - from);
    for (let a = from; a !== to; a += by) {
      const b = a + by;
      [effects[a], effects[b]] = [effects[b], effects[a]];
      this.post({ type: 'swap', track, a, b });
      this.onRename((id) => {
        const target = parseTarget(id);
        if (!target || !('track' in target) || target.track !== track || (target.slot !== a && target.slot !== b)) return id;
        return effectTarget(track, target.slot === a ? b : a, target.param);
      });
    }
    this.changed();
  }

  /** Los movimientos de lo que había en esa ranura ya no son de nadie. */
  private forget(track: number, slot: number): void {
    const prefix = effectTarget(track, slot, '');
    this.onRename((id) => (id.startsWith(prefix) ? undefined : id));
  }

  /** Si esa pista puede ir a la otra sin que el sonido vuelva a ella. */
  canSend(track: number, to: number): boolean { return track !== MASTER && !this.reach(to).has(track); }

  /** Las pistas que van a esta. */
  sourcesOf(track: number): number[] {
    return this.tracks.flatMap((t, i) => (t.sends.some((s) => s.track === track) ? [i] : []));
  }

  /** Manda una pista a otra con ese nivel. Sin él, deja de ir. */
  setSend(track: number, to: number, level: number | undefined): void {
    const t = this.tracks[track];
    const at = t.sends.findIndex((s) => s.track === to);
    if (level === undefined) t.sends = t.sends.filter((_, i) => i !== at);
    else if (at >= 0) t.sends = t.sends.with(at, { track: to, level });
    else if (this.canSend(track, to)) t.sends = [...t.sends, { track: to, level }];
    else return;
    this.sendSends(track);
    this.changed();
  }

  /** Lleva una pista a otra y a ningún sitio más, como para hacer un grupo. */
  sendOnly(track: number, to: number): void {
    if (!this.canSend(track, to)) return;
    this.tracks[track].sends = [{ track: to, level: 1 }];
    this.sendSends(track);
    this.changed();
  }

  /**
   * Junta varias pistas en otra libre, que pasa a ir a donde iban ellas: a la general o, si no iban ahí, a la primera a la que
   * fuera la primera. Los demás envíos, como el de una reverb, se quedan.
   */
  group(tracks: readonly number[], to: number): void {
    const main = (track: number) => {
      const { sends } = this.tracks[track];
      return (sends.find((s) => s.track === MASTER) ?? sends[0])?.track;
    };
    const out = main(tracks[0]) ?? MASTER;
    for (const i of tracks) {
      if (i === MASTER || i === to) continue;
      const from = main(i);
      const { sends } = this.tracks[i];
      const level = sends.find((s) => s.track === from)?.level ?? 1;
      this.tracks[i].sends = [...sends.filter((s) => s.track !== from), { track: to, level }];
      this.sendSends(i);
    }
    this.tracks[to].sends = [{ track: this.canSend(to, out) ? out : MASTER, level: 1 }];
    this.sendSends(to);
    this.changed();
  }

  /** La pista y todas a las que llega, directamente o a través de otras. */
  private reach(track: number, found = new Set<number>()): Set<number> {
    if (found.has(track)) return found;
    found.add(track);
    for (const s of this.tracks[track].sends) this.reach(s.track, found);
    return found;
  }

  change(track: number, to: Partial<Omit<MixerTrack, 'effects' | 'sends'>>): void {
    const input = this.inputs();
    Object.assign(this.tracks[track], to);
    if (to.muted !== undefined) this.alone = undefined;
    this.send(track);
    if ('bypassed' in to) this.sendEffects(track);
    this.sendInputs(input);
    this.changed();
  }

  /**
   * Lleva el fader de una pista a `volume`, y los de las demás de `before` con él: suben o bajan los mismos dB. `before` es lo que
   * tenía cada una al empezar a moverlo, para que llegar a un tope y volver no las descuadre.
   */
  shift(before: ReadonlyMap<number, number>, track: number, volume: number): void {
    const from = before.get(track) ?? 0;
    for (const [i, own] of before) {
      // Desde el silencio no hay de dónde medir: se mueve ella sola.
      if (i !== track && from === 0) continue;
      this.tracks[i].volume = i === track ? volume : Math.min(MAX_VOLUME, own * (volume / from));
      this.send(i);
    }
    this.changed();
  }

  /** Pone en una pista los efectos copiados de otra, en vez de los suyos. Lo demás no cambia. */
  pasteEffects(track: number, effects: readonly EffectState[]): void {
    this.loadTrack(track, { ...this.trackState(track), effects: effects.map((e) => ({ ...e, params: { ...e.params } })) });
  }

  /** Si alguna pista escucha la entrada de audio: hace falta abrirla. */
  get usesInput(): boolean { return this.tracks.some((t) => t.input); }

  /** Pista y lado de las que escuchan la entrada, como las recibe el hilo de audio. */
  private inputs(): number[] {
    return this.tracks.flatMap((t, track) => (t.input ? [track, INPUTS.indexOf(t.input) + 1] : []));
  }

  /** Avisa al hilo de audio si han cambiado las que escuchan la entrada desde `before`. */
  private sendInputs(before: number[]): void {
    const now = this.inputs();
    if (now.length !== before.length || now.some((x, i) => x !== before[i])) this.post({ type: 'inputs', inputs: now });
  }

  /** Calla las demás pistas, salvo las que les llegan, las que las llevan fuera y la general. Repetirlo las deja como estaban. */
  solo(which: number | readonly number[]): void {
    const alone = new Set([which].flat());
    const tracks = [...alone].sort((a, b) => a - b).join();
    const before = this.alone?.muted ?? this.tracks.map((t) => t.muted);
    const off = this.alone?.tracks === tracks;
    this.alone = off ? undefined : { tracks, muted: before };
    const out = new Set([...alone].flatMap((track) => [...this.reach(track)]));
    this.tracks.forEach((t, i) => {
      if (i === MASTER) return;
      const linked = !alone.has(i) && (out.has(i) || [...this.reach(i)].some((x) => alone.has(x)));
      const muted = off || linked ? before[i] : !alone.has(i);
      if (t.muted === muted) return;
      t.muted = muted;
      this.send(i);
    });
    this.changed();
  }

  /**
   * Deja que se oiga solo lo que sale por una pista, con las que le llegan y las que la llevan fuera, como con `solo`. Pero las
   * demás siguen sonando sin salir a ningún sitio: puede que un compresor o un modulador de esta las escuche. No se deshace.
   */
  isolate(track: number): void {
    const out = this.reach(track);
    const linked = this.tracks.map((_, i) => out.has(i) || this.reach(i).has(track));
    this.tracks.forEach((t, i) => {
      if (linked[i] || t.sends.every((s) => !linked[s.track])) return;
      // Entre ellas se siguen mandando lo suyo: a la que se escucha puede llegarle de otra.
      t.sends = t.sends.filter((s) => !linked[s.track]);
      this.sendSends(i);
    });
  }

  get state(): TrackState[] {
    return this.tracks.flatMap((t, track) => (isFresh(t, track) ? [] : [this.trackState(track)]));
  }

  /** Una copia de los ajustes de una pista, también si está de fábrica. */
  trackState(track: number): TrackState {
    const t = this.tracks[track];
    return {
      track, ...t, sends: t.sends.map((s) => ({ ...s })), effects: t.effects.flatMap((e, slot) => (e ? [{ slot, ...e, params: { ...e.params } }] : [])),
    };
  }

  /**
   * Pone en una pista los ajustes y los efectos de otra, que puede ser de otra canción. Conserva a dónde
   * va, porque los números de las demás pistas solo valen en la suya, y si está apagada.
   */
  loadTrack(track: number, from: TrackState): void {
    const { muted, sends } = this.tracks[track];
    const before = this.tracks[track].effects.map((e) => e?.id);
    const { alone } = this;
    this.restore([...this.state.filter((t) => t.track !== track), { ...from, track, muted, sends }]);
    this.alone = alone;
    this.tracks[track].effects.forEach((e, slot) => { if (before[slot] && before[slot] !== e?.id) this.forget(track, slot); });
  }

  restore(state: readonly TrackState[]): void {
    this.alone = undefined;
    const input = this.inputs();
    const before = this.tracks.map((t) => t.sends);
    for (const t of this.tracks) t.sends = [];
    this.tracks.forEach((t, i) => {
      const { track: _, effects, sends, ...next } = state.find((s) => s.track === i) ?? { track: i, effects: [], ...plain(i) };
      const gains = gainsOf(t);
      const { bypassed } = t;
      Object.assign(t, plain(i), { sends: [] }, next);
      if (gainsOf(t).some((x, at) => x !== gains[at])) this.send(i);
      // De uno en uno: un archivo retocado podría traer un círculo.
      for (const s of sends) if (this.canSend(i, s.track)) t.sends.push({ ...s });
      if (!sameSends(t.sends, before[i])) this.sendSends(i);
      if (t.bypassed !== bypassed) this.sendEffects(i);
      for (let slot = 0; slot < SLOTS; slot++) this.restoreEffect(i, slot, effects.find((e) => e.slot === slot));
    });
    this.sendInputs(input);
    this.changed();
  }

  private restoreEffect(track: number, slot: number, state: EffectState | undefined): void {
    const { effects } = this.tracks[track];
    const now = effects[slot];
    if (!now && !state) return;
    if (!state) {
      effects[slot] = undefined;
    } else {
      const { slot: _, ...next } = state;
      const same = now?.id === next.id;
      if (same && now.on === next.on && now.mix === next.mix && now.impulse?.id === next.impulse?.id && now.preset?.id === next.preset?.id
        && now.plugin?.key === next.plugin?.key && now.plugin?.state === next.plugin?.state
        && Object.entries(next.params).every(([id, value]) => now.params[id as ParamId] === value)) return;
      // El mismo objeto, para que su ventana siga abierta.
      effects[slot] = Object.assign(same ? now : createEffect(next.id), { impulse: undefined, preset: undefined }, next, { params: { ...next.params } });
    }
    this.sendEffect(track, slot);
  }

  private sendEffects(track: number): void {
    this.tracks[track].effects.forEach((e, slot) => { if (e) this.sendEffect(track, slot); });
  }

  private sendEffect(track: number, slot: number): void {
    const { effects, bypassed } = this.tracks[track];
    const e = effects[slot];
    this.post({
      type: 'effect', track, slot, kind: e ? EFFECTS[e.id].kind : 0, wet: e?.on && !bypassed ? e.mix : 0, params: e ? toDsp(e, this.tempo) : [],
    });
    if (e?.id === 'convolver') this.sendImpulse(track, e);
  }

  private send(track: number): void {
    this.post({ type: 'track', track, gains: gainsOf(this.tracks[track]) });
  }

  private sendSends(track: number): void {
    this.post({ type: 'sends', track, sends: this.tracks[track].sends.map((s) => ({ track: s.track, gain: gainOf(s.level) })) });
  }

  private post(message: ToMixer): void { this.node.link.post(message); }
  private changed(): void {
    this.automate();
    for (const listener of this.listeners) listener();
  }
}
