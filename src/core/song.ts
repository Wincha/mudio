import type { Channel } from './channel.ts';
import { MAX_STEPS, patternLength, STEPS } from './step-sequencer.ts';

/** Lo que la canción necesita de un canal. */
export type Player = Pick<Channel, 'steps' | 'length' | 'onStepsChange' | 'showSteps' | 'setSequence'>;

export interface Pattern {
  name: string;
  /** Como `#rrggbb`. */
  color?: string;
  readonly steps: Map<Player, boolean[]>;
}

/** Un patrón colocado en el playlist. Posición y duración, en pasos. */
export interface Clip {
  readonly pattern: Pattern;
  track: number;
  start: number;
  /** Sin valor, dura lo que el patrón, aunque este cambie. */
  length?: number;
}

const mod = (a: number, b: number) => ((a % b) + b) % b;

/**
 * Patrones y playlist. Compila para cada canal la lista de pasos que tiene que tocar: el hilo de
 * audio no sabe de patrones ni de clips, así que una canción le cuesta lo mismo que un compás.
 */
export class Song {
  readonly patterns: Pattern[] = [];
  readonly clips: Clip[] = [];
  readonly mutedTracks = new Set<number>();
  current: Pattern;
  /** Paso desde el que se reproduce la canción. */
  start = 0;
  /** Pasos que dura una vuelta de lo que suena, sea el patrón o la canción. */
  length = STEPS;
  onChange: () => void = () => {};
  /** Paso por el que va el transporte, contado desde que se pulsó play; `null` si está parado. */
  position: () => number | null = () => null;
  private offset = 0;
  private playing: 'pattern' | 'song' = 'pattern';
  private created = 0;
  private readonly channels = new Set<Player>();

  constructor() {
    this.current = this.newPattern();
    this.patterns.push(this.current);
  }

  get mode(): 'pattern' | 'song' { return this.playing; }
  set mode(v: 'pattern' | 'song') {
    this.playing = v;
    this.update();
  }

  addChannel(channel: Player): void {
    this.channels.add(channel);
    channel.showSteps(this.stepsOf(this.current, channel));
    channel.onStepsChange = () => this.update();
    this.update();
  }

  removeChannel(channel: Player): void {
    this.channels.delete(channel);
    for (const p of this.patterns) p.steps.delete(channel);
    this.update();
  }

  /** Crea un patrón vacío, sin elegirlo. */
  addPattern(): Pattern {
    const pattern = this.newPattern();
    this.patterns.push(pattern);
    this.update();
    return pattern;
  }

  clonePattern(from: Pattern): Pattern {
    const pattern = this.newPattern();
    pattern.color = from.color;
    for (const [channel, steps] of from.steps) pattern.steps.set(channel, [...steps]);
    this.patterns.splice(this.patterns.indexOf(from) + 1, 0, pattern);
    this.update();
    return pattern;
  }

  /** Lo quita también del playlist. El último no se puede quitar. */
  removePattern(pattern: Pattern): void {
    const at = this.patterns.indexOf(pattern);
    if (at < 0 || this.patterns.length === 1) return;
    this.patterns.splice(at, 1);
    this.clips.splice(0, Infinity, ...this.clips.filter((c) => c.pattern !== pattern));
    if (this.current === pattern) this.select(this.patterns[Math.max(0, at - 1)]);
    else this.update();
  }

  describe(pattern: Pattern, name: string, color: string | undefined): void {
    pattern.name = name;
    pattern.color = color;
    this.onChange();
  }

  /** Elige el patrón que se edita y que suena en modo patrón. */
  select(pattern: Pattern): void {
    this.current = pattern;
    for (const c of this.channels) c.showSteps(this.stepsOf(pattern, c));
    this.update();
  }

  place(pattern: Pattern, track: number, start: number): Clip {
    const clip: Clip = { pattern, track, start };
    this.clips.push(clip);
    this.update();
    return clip;
  }

  change(clip: Clip, to: Partial<Omit<Clip, 'pattern'>>): void {
    Object.assign(clip, to);
    this.update();
  }

  removeClip(clip: Clip): void {
    const at = this.clips.indexOf(clip);
    if (at < 0) return;
    this.clips.splice(at, 1);
    this.update();
  }

  toggleTrack(track: number): void {
    if (!this.mutedTracks.delete(track)) this.mutedTracks.add(track);
    this.update();
  }

  patternLength(pattern: Pattern): number { return patternLength(pattern.steps.values()); }
  clipLength(clip: Clip): number { return clip.length ?? this.patternLength(clip.pattern); }

  /** Lugar dentro de la vuelta de un paso contado desde que se pulsó play. */
  indexAt(step: number): number { return mod(step - this.offset, this.length); }

  /** Vuelve a contar desde el principio. Hay que llamarlo antes de arrancar el transporte. */
  rewind(): void {
    this.offset = 0;
    this.compile();
  }

  private newPattern(): Pattern {
    return { name: `Patrón ${++this.created}`, steps: new Map() };
  }

  private stepsOf(pattern: Pattern, channel: Player): boolean[] {
    let steps = pattern.steps.get(channel);
    if (!steps) pattern.steps.set(channel, steps = Array<boolean>(MAX_STEPS).fill(false));
    return steps;
  }

  private update(): void {
    let length = this.patternLength(this.current);
    if (this.mode === 'song') {
      const end = this.clips.reduce((m, c) => Math.max(m, c.start + this.clipLength(c)), 1);
      length = Math.ceil(end / STEPS) * STEPS;
    }
    const at = this.position();
    if (at === null) {
      this.offset = 0;
    } else if (length !== this.length) {
      // La vuelta cambia de tamaño, pero lo que suena sigue en su sitio.
      const step = Math.floor(at);
      this.offset = step - this.indexAt(step);
    }
    this.length = length;
    this.compile();
    this.onChange();
  }

  private compile(): void {
    const { offset } = this;
    const patternSteps = this.patternLength(this.current);
    const clips = this.clips
      .filter((c) => !this.mutedTracks.has(c.track))
      .map((c) => ({ ...c, length: this.clipLength(c) }));
    for (const channel of this.channels) {
      channel.length = patternSteps;
      const steps = new Uint8Array(this.length);
      const add = (from: readonly boolean[] | undefined, start: number, length: number) => {
        if (!from) return;
        for (let i = 0; i < Math.min(length, MAX_STEPS); i++) if (from[i]) steps[start + i]++;
      };
      if (this.mode === 'pattern') add(channel.steps, 0, this.length);
      else for (const c of clips) add(c.pattern.steps.get(channel), c.start, c.length);
      channel.setSequence({ steps, offset });
    }
  }
}
