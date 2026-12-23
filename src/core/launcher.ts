import type { AudioClip, Clip, Pattern, PatternClip } from './song.ts';

/**
 * Lanzador: patrones y clips de audio que entran y salen en directo, en vueltas, a compás. Una pista toca uno cada vez. Lo tocado queda
 * apuntado como clips, que es también como suena y lo que se lleva al playlist. Puro.
 */

/** Cada cuánto entra lo que se lanza, en pasos: un tiempo, uno, dos o cuatro compases. */
export const QUANTA = [4, 16, 32, 64] as const;

/** Lo que lanza un botón: un patrón, o lo que un clip de audio toca de su sample. */
export type Pad = Pick<PatternClip, 'pattern' | 'audio'> | Pick<AudioClip, 'audio' | 'pattern' | 'skip' | 'length' | 'gain' | 'fadeIn' | 'fadeOut'>;
/** Con números: al deshacer, los patrones son otros objetos. */
export const padKey = (p: Pad): string => (p.audio ? `a${p.audio.id} ${p.skip ?? 0} ${p.length ?? ''}` : `p${p.pattern.id}`);

interface Turn { track: number; key: string; start: number; end: number }
export type PadState = 'playing' | 'queued' | 'leaving';
/** Pasos de un tiempo. */
const BEAT = 4;

export class Launcher {
  private turns: Turn[] = [];

  /** Lanza eso en su pista en el paso `at`: lo que suene en ella acaba ahí. */
  launch(track: number, pad: Pad, at: number): void {
    this.stop(track, at);
    this.turns.push({ track, key: padKey(pad), start: at, end: Infinity });
  }

  /** Calla la pista en ese paso, y olvida lo que estuviera por entrar. */
  stop(track: number, at: number): void {
    this.turns = this.turns.filter((t) => t.track !== track || t.start < at);
    for (const t of this.turns) if (t.track === track) t.end = Math.min(t.end, at);
  }

  /** Pulsar uno: si no suena, entra; si suena, sale; y si iba a entrar o a salir, se arrepiente. */
  press(track: number, pad: Pad, now: number, at: number): void {
    const state = this.stateOf(track, pad, now);
    if (state === 'playing') return this.stop(track, at);
    if (!state) return this.launch(track, pad, at);
    // Sigue el que sonaba, si suena alguno.
    this.turns = this.turns.filter((t) => t.track !== track || t.start <= now);
    for (const t of this.turns) if (t.track === track && t.end > now) t.end = Infinity;
  }

  /** Calla todas las pistas en ese paso. */
  stopAll(at: number): void {
    for (const track of new Set(this.turns.map((t) => t.track))) this.stop(track, at);
  }

  stateOf(track: number, pad: Pad, now: number): PadState | undefined {
    const mine = this.turns.filter((t) => t.track === track && t.key === padKey(pad) && t.end > now);
    if (mine.some((t) => t.start > now)) return 'queued';
    return mine.length === 0 ? undefined : mine[0].end === Infinity ? 'playing' : 'leaving';
  }

  /** Si suena algo en ese paso, o va a sonar. */
  busy(now: number): boolean { return this.turns.some((t) => t.end > now); }
  /** Si se ha tocado algo. */
  get used(): boolean { return this.turns.length > 0; }

  /**
   * Lo que suena entre esos dos pasos: cada vuelta, un clip. Los que ya no estén en `pads`, no. `lengthOf`, lo que dura cada
   * uno: los de audio dan la vuelta en tiempos enteros, para no perder el compás.
   */
  clips(pads: readonly Pad[], from: number, to: number, lengthOf: (pad: Pad) => number): Clip[] {
    return this.turns.flatMap(({ track, key, start, end }) => {
      const pad = pads.find((p) => padKey(p) === key);
      if (!pad) return [];
      const long = lengthOf(pad);
      const lap = pad.audio ? Math.max(BEAT, Math.round(long / BEAT) * BEAT) : Math.max(1, long);
      const last = Math.min(end, to);
      const out: Clip[] = [];
      for (let at = start + Math.max(0, Math.floor((from - start) / lap)) * lap; at < last; at += lap) {
        const cut = Math.min(end - at, lap);
        out.push({ ...pad, track, start: at, ...((at + lap > end || (pad.audio && long > lap)) && { length: Math.min(cut, long) }) });
      }
      return out;
    });
  }
}

/** El paso en el que entra lo que se lanza en `now`: el siguiente múltiplo de `every` al que le dé tiempo a llegar. */
export const boundary = (now: number, every: number, ahead: number): number => Math.max(0, Math.ceil((now + ahead) / every - 1e-9) * every);

export interface LaunchTrack { track: number; pads: Pad[] }

const padOf = (c: Clip): Pad => (c.audio ? { audio: c.audio, ...(c.skip && { skip: c.skip }), ...(c.length !== undefined && { length: c.length }),
  ...(c.gain !== undefined && { gain: c.gain }), ...(c.fadeIn && { fadeIn: c.fadeIn }), ...(c.fadeOut && { fadeOut: c.fadeOut }) } : { pattern: c.pattern });

/** Todo lo que se puede lanzar: los patrones y lo que toque cada clip de audio. */
export function padsOf(clips: readonly Clip[], patterns: readonly Pattern[]): Pad[] {
  const audio = new Map(clips.filter((c) => c.audio).map(padOf).map((p) => [padKey(p), p]));
  return [...patterns.map((pattern) => ({ pattern })), ...audio.values()];
}

/** Las filas del lanzador: cada pista del playlist con lo suyo, en el orden en que sale. Los patrones que no están en él, cada uno en una libre. */
export function launchTracks(clips: readonly Clip[], patterns: readonly Pattern[], tracks: number): LaunchTrack[] {
  const rows = new Map<number, Pad[]>();
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    const [row, pad] = [rows.get(c.track) ?? [], padOf(c)];
    if (!row.some((p) => padKey(p) === padKey(pad))) rows.set(c.track, [...row, pad]);
  }
  const placed = new Set(clips.map((c) => c.pattern));
  let track = 0;
  for (const pattern of patterns) {
    if (placed.has(pattern)) continue;
    while (rows.has(track)) track++;
    if (track >= tracks) break;
    rows.set(track, [{ pattern }]);
  }
  return [...rows].map(([track, pads]) => ({ track, pads })).sort((a, b) => a.track - b.track);
}

/** Lo que suena en cada pista en ese paso del playlist: una escena, para lanzarla entera. */
export function sceneAt(clips: readonly Clip[], step: number, lengthOf: (c: Clip) => number): Map<number, Pad> {
  const scene = new Map<number, Pad>();
  for (const c of clips) if (!c.muted && step >= c.start && step < c.start + lengthOf(c)) scene.set(c.track, padOf(c));
  return scene;
}
