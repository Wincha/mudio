import {
  createEffect, EFFECTS, followsTempo, SLOTS, toDsp, type Effect, type EffectId, type EffectState, type ParamId,
} from './effects.ts';

/** Pistas, contando la general. Tiene que coincidir con `TRACKS` de `mixer.rs`. */
export const TRACKS = 126;
/** La pista general, por donde pasan las demás. */
export const MASTER = 0;
export const MAX_VOLUME = 1.25;

export interface MixerTrack {
  /** Vacío si es el automático. */
  name: string;
  color?: string;
  /** Recorrido del fader: 1 son 0 dB. */
  volume: number;
  pan: number;
  muted: boolean;
  /** Por ranuras, en el orden en que se aplican. Van antes del fader. */
  effects: (Effect | undefined)[];
}
/** Lo que se guarda de una pista. Las que siguen de fábrica no se guardan. */
export interface TrackState extends Omit<MixerTrack, 'effects'> { track: number; effects: EffectState[] }

export type ToMixer =
  | { type: 'track'; track: number; left: number; right: number }
  /** Deja una ranura así. Con `kind` 0, vacía; si ya está ese efecto, sigue sonando. */
  | { type: 'effect'; track: number; slot: number; kind: number; wet: number; params: number[] }
  | { type: 'swap'; track: number; a: number; b: number }
  /** Contesta 'pong' cuando ha recibido todo lo anterior. */
  | { type: 'ping' }
  /** Mandar también el nivel de cada pista, y no solo el general. */
  | { type: 'watch'; on: boolean };
/** Instante, los dos lados de la general y, de cada otra pista que suene, su número y sus dos lados. */
export type Levels = [time: number, left: number, right: number, ...tracks: number[]];

const plain = () => ({ name: '', color: undefined, volume: 1, pan: 0, muted: false });
const fresh = (): MixerTrack => ({ ...plain(), effects: Array.from({ length: SLOTS }, () => undefined) });
const isFresh = (t: MixerTrack) => t.name === '' && !t.color && t.volume === 1 && t.pan === 0 && !t.muted && !t.effects.some(Boolean);

/** Ganancia de una posición del fader. Con esta curva, arriba del todo son +5,6 dB. */
export const gainOf = (volume: number) => volume ** 2.89;

/** El mezclador: los ajustes de las pistas. El sonido lo hace su nodo, que tiene una entrada por pista. */
export class Mixer {
  readonly tracks = Array.from({ length: TRACKS }, fresh);
  /** Pista en solo y, para cuando se quite, cuáles estaban calladas. */
  private alone?: { track: number; muted: boolean[] };
  private tempo = 130;
  private readonly pings: (() => void)[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly levels = new Set<(levels: Levels) => void>();

  constructor(readonly node: AudioWorkletNode) {
    node.port.onmessage = ({ data }: MessageEvent<Levels | 'pong'>) => {
      if (data === 'pong') this.pings.shift()?.();
      else for (const listener of this.levels) listener(data);
    };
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

  /** Pide también el nivel de cada pista. Solo mientras se estén viendo. */
  watch(on: boolean): void { this.post({ type: 'watch', on }); }

  /** Tempo del proyecto, para los efectos que lo siguen. */
  set bpm(bpm: number) {
    if (bpm === this.tempo) return;
    this.tempo = bpm;
    this.tracks.forEach((t, i) => t.effects.forEach((e, slot) => { if (e && followsTempo(e)) this.sendEffect(i, slot); }));
  }

  /** Pone un efecto en una ranura, con sus ajustes de fábrica, o la vacía. */
  setEffect(track: number, slot: number, id: EffectId | undefined): void {
    this.tracks[track].effects[slot] = id && createEffect(id);
    this.sendEffect(track, slot);
    this.changed();
  }

  changeEffect(track: number, slot: number, { params, ...to }: Partial<Pick<Effect, 'on' | 'mix'>> & { params?: Partial<Record<ParamId, number>> }): void {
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
    }
    this.changed();
  }

  change(track: number, to: Partial<Omit<MixerTrack, 'effects'>>): void {
    Object.assign(this.tracks[track], to);
    if (to.muted !== undefined) this.alone = undefined;
    this.send(track);
    this.changed();
  }

  /** Calla las demás pistas, salvo la general. Repetirlo las deja como estaban. */
  solo(track: number): void {
    const before = this.alone?.muted ?? this.tracks.map((t) => t.muted);
    const off = this.alone?.track === track;
    this.alone = off ? undefined : { track, muted: before };
    this.tracks.forEach((t, i) => {
      if (i === MASTER) return;
      const muted = off ? before[i] : i !== track;
      if (t.muted === muted) return;
      t.muted = muted;
      this.send(i);
    });
    this.changed();
  }

  get state(): TrackState[] {
    return this.tracks.flatMap((t, track) => (isFresh(t) ? [] : [{
      track, ...t, effects: t.effects.flatMap((e, slot) => (e ? [{ slot, ...e, params: { ...e.params } }] : [])),
    }]));
  }

  restore(state: readonly TrackState[]): void {
    this.alone = undefined;
    this.tracks.forEach((t, i) => {
      const { track: _, effects, ...next } = state.find((s) => s.track === i) ?? { track: i, effects: [], ...plain() };
      const same = t.volume === next.volume && t.pan === next.pan && t.muted === next.muted;
      Object.assign(t, plain(), next);
      if (!same) this.send(i);
      for (let slot = 0; slot < SLOTS; slot++) this.restoreEffect(i, slot, effects.find((e) => e.slot === slot));
    });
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
      if (same && now.on === next.on && now.mix === next.mix
        && Object.entries(next.params).every(([id, value]) => now.params[id as ParamId] === value)) return;
      // El mismo objeto, para que su ventana siga abierta.
      effects[slot] = Object.assign(same ? now : createEffect(next.id), next, { params: { ...next.params } });
    }
    this.sendEffect(track, slot);
  }

  private sendEffect(track: number, slot: number): void {
    const e = this.tracks[track].effects[slot];
    this.post({
      type: 'effect', track, slot, kind: e ? EFFECTS[e.id].kind : 0, wet: e?.on ? e.mix : 0, params: e ? toDsp(e, this.tempo) : [],
    });
  }

  private send(track: number): void {
    const { volume, pan, muted } = this.tracks[track];
    const level = muted ? 0 : gainOf(volume);
    // Balance, como en los canales: girar hacia un lado solo baja el otro.
    this.post({ type: 'track', track, left: level * Math.min(1, 1 - pan), right: level * Math.min(1, 1 + pan) });
  }

  private post(message: ToMixer): void { this.node.port.postMessage(message); }
  private changed(): void { for (const listener of this.listeners) listener(); }
}
