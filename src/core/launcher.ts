import type { Lanes } from './automation.ts';
import type { Arrangement, AudioClip, Clip, Pattern, PatternClip, Song } from './song.ts';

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

/** Lo que hace un botón. Se guardan por nombre: solo se añade. */
export const PRESS_MODES = ['toggle', 'hold', 'once', 'again'] as const;
export type PressMode = (typeof PRESS_MODES)[number];
export interface Press {
  /** `toggle`, entra y sale; `hold`, mientras se pulsa; `once`, una vuelta; `again`, vuelve a su principio. */
  mode?: PressMode;
  /** Lo que dura una vuelta, para la de `once`. */
  lap?: number;
  /** Dónde empieza su vuelta, si entra ya empezada. */
  phase?: number;
}

interface Turn {
  track: number;
  key: string;
  start: number;
  end: number;
  phase: number;
  /** Acaba solo, al cumplir su vuelta. */
  once?: true;
  /** Al acabar, calla también lo que le siga sonando. */
  cut?: true;
}
export type PadState = 'playing' | 'queued' | 'leaving';
/** Pasos de un tiempo. */
const BEAT = 4;

export class Launcher {
  private turns: Turn[] = [];
  /** Los mandos que se han movido mientras tanto, en los mismos pasos. Los apunta `Knobs`. */
  readonly moves: Lanes = new Map();

  /** Lanza eso en su pista en el paso `at`: lo que suene en ella acaba ahí. */
  launch(track: number, pad: Pad, at: number, { mode, lap = Infinity, phase = at }: Press = {}): void {
    this.stop(track, at);
    const once = mode === 'once';
    this.turns.push({ track, key: padKey(pad), start: at, end: once ? phase + lap : Infinity, phase, ...(once && { once }) });
  }

  /** Calla la pista en ese paso, y olvida lo que estuviera por entrar. Con `cut`, de golpe: tampoco siguen sus notas largas. */
  stop(track: number, at: number, cut = false): void {
    this.turns = this.turns.filter((t) => t.track !== track || t.start < at);
    for (const t of this.turns) {
      if (t.track !== track || t.end <= at) continue;
      t.end = at;
      if (cut) t.cut = true;
    }
  }

  /** Pulsar uno. En `toggle`: si no suena, entra; si suena, sale; y si iba a entrar o a salir, se arrepiente. */
  press(track: number, pad: Pad, now: number, at: number, how: Press = {}): void {
    const { mode = 'toggle' } = how;
    const state = this.stateOf(track, pad, now);
    if (mode === 'toggle' && state === 'playing') return this.stop(track, at);
    if (!state || mode === 'hold' || (mode !== 'toggle' && state !== 'queued')) return this.launch(track, pad, at, how);
    this.regret(track, now);
  }

  /** Soltar uno de los que suenan mientras se pulsan. Si aún no había entrado, ya no entra. */
  release(track: number, pad: Pad, now: number, at: number): void {
    const next = this.turns.find((t) => t.track === track && t.key === padKey(pad) && t.start > now);
    // Un toque corto que ya está entrando suena al menos un paso.
    if (next && next.start > at) this.regret(track, now);
    else this.stop(track, Math.max(at, next ? next.start + 1 : 0), true);
  }

  /** Olvida lo último que se pidió en esa pista: sigue el que sonaba, si suena alguno. */
  private regret(track: number, now: number): void {
    this.turns = this.turns.filter((t) => t.track !== track || t.start <= now);
    for (const t of this.turns) if (t.track === track && t.end > now && !t.once) t.end = Infinity;
  }

  /** Calla todas las pistas en ese paso. */
  stopAll(at: number, cut = false): void {
    for (const track of new Set(this.turns.map((t) => t.track))) this.stop(track, at, cut);
  }

  /** Por dónde va su vuelta, de 0 a 1. Sin sonar, 0. */
  placeOf(track: number, pad: Pad, now: number, lap: number): number {
    const t = this.playing(track, pad, now);
    const long = lapOf(pad, lap);
    return t ? ((now - t.phase) % long) / long : 0;
  }
  /** Lo que suena de ese botón: desde qué paso, y dónde empezó su vuelta. */
  playing(track: number, pad: Pad, now: number): { start: number; phase: number } | undefined {
    return this.turns.find((t) => t.track === track && t.key === padKey(pad) && t.start <= now && t.end > now);
  }

  /** Lo que ha dejado de sonar entre esos dos pasos. */
  ended(from: number, to: number): { key: string; start: number; end: number; phase: number }[] {
    return this.turns.filter((t) => t.end > from && t.end <= to);
  }

  /** Dónde se calla algo de golpe entre esos dos pasos. */
  cuts(from: number, to: number): { at: number; key: string; track: number }[] {
    return this.turns.flatMap((t) => (t.cut && t.end >= from && t.end < to ? [{ at: t.end, key: t.key, track: t.track }] : []));
  }

  stateOf(track: number, pad: Pad, now: number): PadState | undefined {
    const mine = this.turns.filter((t) => t.track === track && t.key === padKey(pad) && t.end > now);
    if (mine.some((t) => t.start > now)) return 'queued';
    return mine.length === 0 ? undefined : mine[0].end === Infinity || mine[0].once ? 'playing' : 'leaving';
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
    return this.turns.flatMap(({ track, key, start, end, phase }) => {
      const pad = pads.find((p) => padKey(p) === key);
      if (!pad) return [];
      const long = lengthOf(pad);
      const lap = lapOf(pad, long);
      const last = Math.min(end, to);
      const out: Clip[] = [];
      for (let at = phase + Math.max(0, Math.floor((Math.max(from, start) - phase) / lap)) * lap; at < last; at += lap) {
        const cut = Math.min(end - at, lap);
        // La primera, si entró ya empezada.
        const offset = Math.max(0, start - at);
        out.push({ ...pad, track, start: at + offset, ...(offset > 0 && !pad.audio && { offset }),
          ...((offset > 0 || at + lap > end || (pad.audio && long > lap)) && { length: Math.min(cut, long) - offset }) } as Clip);
      }
      return out;
    });
  }
}

/** Lo que dura una vuelta: los clips de audio la dan en tiempos enteros. */
const lapOf = (pad: Pad, long: number) => (pad.audio ? Math.max(BEAT, Math.round(long / BEAT) * BEAT) : Math.max(1, long));

/**
 * Dónde entra lo que se pulsa: con `every` a 0, al momento; si no, en el siguiente múltiplo, o ya si se ha pulsado como mucho
 * `late` pasos tarde: entonces entra por donde iría si hubiera llegado a tiempo.
 */
export function entry(now: number, every: number, ahead: number, late: number): { at: number; phase: number } {
  const soon = Math.max(0, Math.ceil(now + ahead - 1e-9));
  if (every === 0) return { at: soon, phase: soon };
  const last = Math.floor(now / every) * every;
  if (now - last <= late && last >= 0) return { at: Math.max(last, soon), phase: last };
  const at = boundary(now, every, ahead);
  return { at, phase: at };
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

/** Lo tocado, con los mandos que se movieron, como una disposición nueva: lo que había en el playlist se queda en la suya. */
export function toPlaylist(song: Song, launcher: Launcher, end: number): Arrangement {
  // Antes de cambiar de disposición: lo que suena sale de ella.
  const clips = launcher.clips(padsOf(song.arrangements.flatMap((a) => a.clips), song.patterns), 0, end, song.padLength)
    .map((c) => (c.start + song.clipLength(c) > end ? { ...c, length: end - c.start } : c));
  const made = song.addArrangement();
  song.clips.push(...clips);
  for (const [id, points] of launcher.moves) {
    const heard = points.filter(([step]) => step < end);
    if (heard.some(([step]) => step > 0)) made.lanes.set(id, heard);
  }
  song.edited();
  return made;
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

/** La nota del primer pad: los demás, seguidos. */
export const FIRST_PAD = 36;
