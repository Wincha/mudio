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
}
/** Lo que se guarda de una pista. Las que siguen de fábrica no se guardan. */
export interface TrackState extends MixerTrack { track: number }

export type ToMixer =
  | { type: 'track'; track: number; left: number; right: number }
  /** Mandar también el nivel de cada pista, y no solo el general. */
  | { type: 'watch'; on: boolean };
/** Instante, los dos lados de la general y, de cada otra pista que suene, su número y sus dos lados. */
export type Levels = [time: number, left: number, right: number, ...tracks: number[]];

const fresh = (): MixerTrack => ({ name: '', color: undefined, volume: 1, pan: 0, muted: false });
const isFresh = (t: MixerTrack) => t.name === '' && !t.color && t.volume === 1 && t.pan === 0 && !t.muted;

/** Ganancia de una posición del fader. Con esta curva, arriba del todo son +5,6 dB. */
export const gainOf = (volume: number) => volume ** 2.89;

/** El mezclador: los ajustes de las pistas. El sonido lo hace su nodo, que tiene una entrada por pista. */
export class Mixer {
  readonly tracks = Array.from({ length: TRACKS }, fresh);
  /** Pista en solo y, para cuando se quite, cuáles estaban calladas. */
  private alone?: { track: number; muted: boolean[] };
  private readonly listeners = new Set<() => void>();
  private readonly levels = new Set<(levels: Levels) => void>();

  constructor(readonly node: AudioWorkletNode) {
    node.port.onmessage = ({ data }: MessageEvent<Levels>) => { for (const listener of this.levels) listener(data); };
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

  change(track: number, to: Partial<MixerTrack>): void {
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
    return this.tracks.flatMap((t, track) => (isFresh(t) ? [] : [{ track, ...t }]));
  }

  restore(state: readonly TrackState[]): void {
    this.alone = undefined;
    this.tracks.forEach((t, i) => {
      const { track: _, ...next } = state.find((s) => s.track === i) ?? { track: i, ...fresh() };
      const same = t.volume === next.volume && t.pan === next.pan && t.muted === next.muted;
      Object.assign(t, fresh(), next);
      if (!same) this.send(i);
    });
    this.changed();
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
