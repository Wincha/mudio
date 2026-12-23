import type { Clip, Pattern, PatternClip } from './song.ts';

/**
 * Lanzador: patrones que entran y salen en directo, en vueltas, a compás. Una pista toca uno cada vez. Lo tocado queda
 * apuntado como clips, que es también como suena y lo que se lleva al playlist. Puro.
 */

/** Cada cuánto entra lo que se lanza, en pasos: un tiempo, uno, dos o cuatro compases. */
export const QUANTA = [4, 16, 32, 64] as const;

/** Con el número del patrón: al deshacer, los patrones son otros objetos. */
interface Turn { track: number; pattern: number; start: number; end: number }
export type PadState = 'playing' | 'queued' | 'leaving';

export class Launcher {
  private turns: Turn[] = [];

  /** Lanza ese patrón en su pista en el paso `at`: lo que suene en ella acaba ahí. */
  launch(track: number, pattern: Pattern, at: number): void {
    this.stop(track, at);
    this.turns.push({ track, pattern: pattern.id, start: at, end: Infinity });
  }

  /** Calla la pista en ese paso, y olvida lo que estuviera por entrar. */
  stop(track: number, at: number): void {
    this.turns = this.turns.filter((t) => t.track !== track || t.start < at);
    for (const t of this.turns) if (t.track === track) t.end = Math.min(t.end, at);
  }

  /** Pulsar uno: si no suena, entra; si suena, sale; y si iba a entrar o a salir, se arrepiente. */
  press(track: number, pattern: Pattern, now: number, at: number): void {
    const state = this.stateOf(track, pattern, now);
    if (state === 'playing') return this.stop(track, at);
    if (!state) return this.launch(track, pattern, at);
    // Sigue el que sonaba, si suena alguno.
    this.turns = this.turns.filter((t) => t.track !== track || t.start <= now);
    for (const t of this.turns) if (t.track === track && t.end > now) t.end = Infinity;
  }

  /** Calla todas las pistas en ese paso. */
  stopAll(at: number): void {
    for (const track of new Set(this.turns.map((t) => t.track))) this.stop(track, at);
  }

  stateOf(track: number, pattern: Pattern, now: number): PadState | undefined {
    const mine = this.turns.filter((t) => t.track === track && t.pattern === pattern.id && t.end > now);
    if (mine.some((t) => t.start > now)) return 'queued';
    return mine.length === 0 ? undefined : mine[0].end === Infinity ? 'playing' : 'leaving';
  }

  /** Si suena algo en ese paso, o va a sonar. */
  busy(now: number): boolean { return this.turns.some((t) => t.end > now); }
  /** Si se ha tocado algo. */
  get used(): boolean { return this.turns.length > 0; }

  /** Lo que suena entre esos dos pasos: cada vuelta, un clip. Los que ya no estén en `patterns`, no. */
  clips(patterns: readonly Pattern[], from: number, to: number, lengthOf: (pattern: Pattern) => number): PatternClip[] {
    return this.turns.flatMap(({ track, pattern: id, start, end }) => {
      const pattern = patterns.find((p) => p.id === id);
      if (!pattern) return [];
      const lap = Math.max(1, lengthOf(pattern));
      const last = Math.min(end, to);
      const out: PatternClip[] = [];
      for (let at = start + Math.max(0, Math.floor((from - start) / lap)) * lap; at < last; at += lap) {
        out.push({ pattern, track, start: at, ...(at + lap > end && { length: end - at }) });
      }
      return out;
    });
  }
}

/** El paso en el que entra lo que se lanza en `now`: el siguiente múltiplo de `every` al que le dé tiempo a llegar. */
export const boundary = (now: number, every: number, ahead: number): number => Math.max(0, Math.ceil((now + ahead) / every - 1e-9) * every);

export interface LaunchTrack { track: number; patterns: Pattern[] }

/** Las filas del lanzador: cada pista del playlist con sus patrones, en el orden en que salen. Los que no están en él, cada uno en una libre. */
export function launchTracks(clips: readonly Clip[], patterns: readonly Pattern[], tracks: number): LaunchTrack[] {
  const rows = new Map<number, Pattern[]>();
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    if (!c.pattern) continue;
    const row = rows.get(c.track) ?? [];
    if (!row.includes(c.pattern)) rows.set(c.track, [...row, c.pattern]);
  }
  const placed = new Set([...rows.values()].flat());
  // Donde no haya nada, tampoco de audio: lo tocado se puede llevar ahí.
  const taken = new Set(clips.map((c) => c.track));
  let track = 0;
  for (const p of patterns) {
    if (placed.has(p)) continue;
    while (taken.has(track)) track++;
    if (track >= tracks) break;
    taken.add(track);
    rows.set(track, [p]);
  }
  return [...rows].map(([track, list]) => ({ track, patterns: list })).sort((a, b) => a.track - b.track);
}

/** Lo que suena en cada pista en ese paso del playlist: una escena, para lanzarla entera. */
export function sceneAt(clips: readonly Clip[], step: number, lengthOf: (c: Clip) => number): Map<number, Pattern> {
  const scene = new Map<number, Pattern>();
  for (const c of clips) if (c.pattern && !c.muted && step >= c.start && step < c.start + lengthOf(c)) scene.set(c.track, c.pattern);
  return scene;
}
