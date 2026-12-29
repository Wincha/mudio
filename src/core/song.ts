import { mainTarget, parseTarget, splitLanes, valueAt, type Lanes, type Point } from './automation.ts';
import type { Channel } from './channel.ts';
import { MAX_STEPS, noteEvent, patternLength, STEPS, type PatternNote } from './notes.ts';
import type { Language } from './languages.ts';
import { lyricsOf, type LyricLine } from './lyrics.ts';
import { fillText, writtenText } from './speech.ts';
import { pack, type NoteEvent } from './step-sequencer.ts';
import { NO_NOTE_FX, NOTE_FX_KNOBS, noteFxEvents, type NoteFx } from './note-fx.ts';
import type { SongKey } from './song-key.ts';
import { barsUntil, beatSteps, hasMeter, loopRegion, sortMarkers, type Marker } from './markers.ts';
import { knobsOver, type NoteKnob } from './note-knobs.ts';
import { CLIP_CUT, packClips, type ClipEvent, type ClipSequence } from './audio-clip.ts';
import type { Laps, TakeLoop } from './audio-take.ts';
import { padKey, padsOf, type Launcher, type Pad } from './launcher.ts';
import { curveAt, sampleCurve, tidy, type Curve } from './curve.ts';
import type { LfoPoint } from './wave.ts';
import { secondsUntil, stepAfter, type TempoMap } from './tempo.ts';

/** Lo que la canción necesita de un canal. */
export type Player = Pick<Channel, 'notes' | 'length' | 'onNotesChange' | 'showNotes' | 'setSequence'> & {
  /** El de sus mandos grabados. Sin él, no tiene. */
  id?: number;
  time?: ChannelTime;
  /** En qué idioma canta. Si no canta, nada. */
  readonly language?: Language;
  noteFx?: NoteFx;
  /** El canal del que toca también las notas, por su `id`. */
  receives?: number;
  /** Segundos que dura su sample tal como suena, para ponerlo de clip de audio. Sin sample, nada. */
  readonly clipSeconds?: number;
  /** Si sus clips pueden durar más que eso: una foto. */
  readonly clipStretches?: boolean;
  /** Cuántas veces más dura lo que se oye que lo grabado, si está estirado. */
  readonly clipStretch?: number;
  /** Lo mismo que `clipSeconds` a la velocidad de la canción, aunque se esté practicando a otra: lo que se guarda. */
  readonly songSeconds?: number;
  /** Los clips de audio que toca. Sin ninguno en el playlist, nada. */
  setClips?(clips: ClipSequence | undefined): void;
};
/** Pasos de un tiempo. */
const BEAT = 4;
/** Los mandos de un canal que se mueven solos, por parámetro. */
type Moves = ReadonlyMap<string, readonly Point[]>;

/** Cómo toca un canal sus notas. */
export interface ChannelTime {
  /** Cuánto recibe del swing de la canción, de 0 a 1. */
  swing: number;
  /** Lo que se retrasa todo, de 0 a 1 paso. */
  shift: number;
  /** Lo más que dura una nota, en pasos. Sin él, lo suyo. */
  gate?: number;
}
export const STRAIGHT: ChannelTime = { swing: 1, shift: 0 };
/** Lo más corto y lo más largo que puede ser el gate, en pasos. */
export const [GATE_MIN, GATE_MAX] = [1 / 16, 8];
/** Posiciones del mando del gate. Al máximo, sin límite. */
const GATE_STEPS = 1000;
export const gateOf = (at: number) => (at >= GATE_STEPS ? undefined : GATE_MIN * (GATE_MAX / GATE_MIN) ** (at / GATE_STEPS));
export const gateAt = (gate?: number) =>
  (gate === undefined ? GATE_STEPS : Math.round((GATE_STEPS * Math.log(gate / GATE_MIN)) / Math.log(GATE_MAX / GATE_MIN)));
/** Con ese gate, o sin ninguno. */
export function withGate({ gate: _, ...time }: ChannelTime, gate: number | undefined): ChannelTime {
  return gate === undefined ? time : { ...time, gate };
}
/** Los mandos del tiempo de un canal, como los enseña su ventana. */
export const TIME_KNOBS: readonly NoteKnob<ChannelTime>[] = [
  { id: 'time.swing', min: 0, max: 100, get: (t) => Math.round(t.swing * 100), set: (t, v) => ({ ...t, swing: v / 100 }) },
  { id: 'time.shift', min: 0, max: 100, get: (t) => Math.round(t.shift * 100), set: (t, v) => ({ ...t, shift: v / 100 }) },
  { id: 'time.gate', min: 0, max: GATE_STEPS, get: (t) => gateAt(t.gate), set: (t, v) => withGate(t, gateOf(v)) },
];
/** Lo que se retrasa, con el swing al máximo, el segundo paso de cada pareja. */
const SWING = 0.5;
const onStep = (x: number) => Math.abs(x - Math.round(x)) < 1e-6;

/**
 * Las notas de un canal con su swing, su retraso y su duración máxima. `swing`, el de la canción, de 0 a 1.
 * El swing retrasa lo que cae justo en el segundo paso de cada pareja, contado en la vuelta. Lo que se sale de
 * la vuelta entra por el principio. `own`, lo que se mueve solo del canal, y `swings`, del swing de la canción:
 * cada nota lleva lo que tengan donde empieza.
 */
export function timeEvents(events: NoteEvent[], time: ChannelTime, swing: number, loop: number, own?: Moves, swings?: readonly Point[]): NoteEvent[] {
  const timeAt = knobsOver(TIME_KNOBS, time, own);
  if (!timeAt && !swings?.length) {
    if (swing * time.swing === 0 && time.shift === 0 && time.gate === undefined) return events;
    return events.map((e) => timed(e, time, swing, loop));
  }
  return events.map((e) => timed(e, timeAt?.(e.start) ?? time, (swings ? valueAt(swings, e.start) : undefined) ?? swing, loop));
}

function timed(e: NoteEvent, { swing: share, shift, gate }: ChannelTime, swing: number, loop: number): NoteEvent {
  const late = swing * share * SWING;
  let start = e.start + shift;
  if (late > 0 && onStep(e.start) && mod(Math.round(e.start), 2) === 1) start += late;
  if (start >= loop) start -= loop;
  let { length } = e;
  // Un paso del rack dura uno: solo se acorta.
  if (gate !== undefined) length = length === 0 ? (gate < 1 ? gate : 0) : Math.min(length, gate);
  return { ...e, start, length };
}

export interface Pattern {
  /** No se repite en el proyecto, aunque se eliminen patrones. */
  readonly id: number;
  /** Vacío mientras no se le ponga uno: la interfaz enseña «Patrón» y su número, en el idioma que toque. */
  name: string;
  /** Como `#rrggbb`. */
  color?: string;
  readonly notes: Map<Player, PatternNote[]>;
  /** Lo que canta cada canal de voz, tal como se escribió: con sus renglones, sus mayúsculas y lo que aún no tenga nota. */
  readonly words: Map<Player, string>;
  /** Los movimientos de los mandos. Tras cambiarlos hay que llamar a `edited`. */
  readonly lanes: Lanes;
  /** Duración fijada a mano, en pasos. Sin ella, llega hasta el compás de lo último que tiene. */
  length?: number;
  /** Si es un clip de automatización: el mando que mueve y su dibujo, a lo largo de lo que dura. */
  curve?: Curve;
}

/** Un patrón, o el sample de un canal, colocado en el playlist. Posición y duración, en pasos. */
export type Clip = PatternClip | AudioClip;
export interface PatternClip extends Placed {
  readonly pattern: Pattern;
  readonly audio?: undefined;
}
/** Un clip de audio: el sample de ese canal, a su tono. */
export interface AudioClip extends Placed {
  readonly audio: Player;
  readonly pattern?: undefined;
  /** Segundos que se salta, sin contar lo que esté estirado: los trozos de un clip cortado. */
  skip?: number;
  /** Las tomas de una misma grabación llevan el mismo número: se cortan juntas y suena una en cada sitio. */
  take?: number;
  /** Su volumen, en veces. Sin él, uno. */
  gain?: number;
  /** Pasos que tarda en entrar y en irse. */
  fadeIn?: number;
  fadeOut?: number;
}
interface Placed {
  track: number;
  start: number;
  /** Sin valor, dura lo que el patrón desde `offset`, o el sample desde `skip`, aunque cambien. */
  length?: number;
  /** Pasos del patrón que se salta: los trozos de un clip cortado. */
  offset?: number;
  /** Si dura más que su patrón, lo toca otra vez; si no, lo que sobra queda en silencio. Los de audio no lo usan. */
  repeats?: true;
  /** Silenciado: está, pero no suena. */
  muted?: boolean;
}

/** Nombre y color de una pista del playlist. */
export interface TrackLook {
  name: string;
  /** Como `#rrggbb`. */
  color?: string;
  /** Va en el grupo de la primera de más arriba que no lo lleve. */
  child?: true;
  /** Es la cabeza de un grupo y no enseña las suyas. */
  folded?: true;
}

/** Volver a grabar un tramo, y qué canales son los de antes. */
export interface Redo { range: readonly [from: number, to: number]; mine(channel: Player): boolean }

/** Una versión de la canción: lo que hay en el playlist. Los patrones son de todas. */
export interface Arrangement {
  /** Vacío mientras no se le ponga uno: la interfaz le da su número. */
  name: string;
  readonly clips: Clip[];
  /** Los movimientos de los mandos a lo largo de la canción. Mandan sobre los de los patrones. */
  readonly lanes: Lanes;
  readonly mutedTracks: Set<number>;
  /** Solo las pistas del playlist con nombre o color. */
  readonly tracks: Map<number, TrackLook>;
  markers: Marker[];
}
const emptyArrangement = (): Arrangement => ({ name: '', clips: [], lanes: new Map(), mutedTracks: new Set(), tracks: new Map(), markers: [] });

/** El contenido de una canción, para cambiarlo entero. */
export interface SongContent {
  /** Al menos uno, como las disposiciones. */
  patterns: Pattern[];
  arrangements: Arrangement[];
  arrangement: Arrangement;
  lastPattern: number;
  current: Pattern;
}

/** Los movimientos de la parte de la canción que empieza en `from`, contados desde ahí, con el valor que traían. */
function inLoop(lanes: Lanes, from: number, length: number): Lanes {
  const out: Lanes = new Map();
  for (const [id, points] of lanes) {
    const before = valueAt(points, from);
    const inside = points.filter(([step]) => step >= from && step < from + length).map(([step, v]): Point => [step - from, v]);
    const all = before !== undefined && inside[0]?.[0] !== 0 ? [[0, before] as Point, ...inside] : inside;
    if (all.length > 0) out.set(id, all);
  }
  return out;
}

/** Lo que se calcula por delante de lo lanzado en directo, y cuándo toca calcular más, en pasos. */
const [LIVE_AHEAD, LIVE_MORE] = [256, 64];

/** Vuelta que nunca llega a repetirse, en pasos. */
const ENDLESS = 1e9;
/** Los pasos de sus fundidos, que entre los dos no pueden pasar de lo que dura. */
export function fadesOf({ fadeIn = 0, fadeOut = 0 }: Pick<AudioClip, 'fadeIn' | 'fadeOut'>, length: number): [number, number] {
  const both = Math.max(1, (fadeIn + fadeOut) / Math.max(length, 1e-9));
  return [fadeIn / both, fadeOut / both];
}
const ofPattern = (c: Clip): c is PatternClip => !c.audio;

const mod = (a: number, b: number) => ((a % b) + b) % b;

/** Si de ese mando depende cuándo o cómo se tocan las notas: moverlo obliga a volver a calcularlas. */
function movesNotes(id: string): boolean {
  const target = parseTarget(id);
  if (!target) return false;
  if ('main' in target) return target.param !== 'volume';
  return 'channel' in target && (TIME_KNOBS.some((k) => k.id === target.param) || NOTE_FX_KNOBS.some((k) => k.id === target.param));
}

/** Lo que dura un clip de automatización nuevo: cuatro compases. */
const CURVE_STEPS = 64;
/** Lo que se tarda en retomar los clips de audio tras un cambio, en segundos: que le dé tiempo a llegar. */
const RESUME = 0.1;
/** Qué hacer con lo que ya había empezado: tocarlo desde donde se arranca, retomarlo donde va, o no tocarlo. */
type Resume = 'start' | 'edit' | 'keep';

/**
 * Patrones y playlist. Compila para cada canal la lista de notas que tiene que tocar: el hilo de
 * audio no sabe de patrones ni de clips, así que una canción le cuesta lo mismo que un compás.
 */
export class Song {
  readonly patterns: Pattern[] = [];
  /** Siempre hay una, por lo menos. */
  readonly arrangements: Arrangement[] = [emptyArrangement()];
  private shown = this.arrangements[0];
  /** La disposición que se ve y que suena. Lo que sigue es suyo. */
  get arrangement(): Arrangement { return this.shown; }
  get clips(): Clip[] { return this.shown.clips; }
  get lanes(): Lanes { return this.shown.lanes; }
  get mutedTracks(): Set<number> { return this.shown.mutedTracks; }
  get tracks(): Map<number, TrackLook> { return this.shown.tracks; }
  current: Pattern;
  /** Paso desde el que se reproduce la canción. */
  get start(): number { return this.begin; }
  set start(step: number) {
    if (step === this.begin) return;
    this.begin = step;
    // Con varios bucles, suena el de donde se empieza.
    if (this.marks.some((m) => m.kind === 'loop')) this.update();
  }
  /**
   * El tramo elegido en la regla, en pasos. Mientras esté, la canción suena en bucle dentro de él. No se guarda.
   */
  private picked?: readonly [number, number];
  get range(): readonly [number, number] | undefined { return this.picked; }
  set range(range: readonly [number, number] | undefined) {
    const next = range && range[1] > range[0] ? range : undefined;
    if (next?.[0] === this.picked?.[0] && next?.[1] === this.picked?.[1]) return;
    this.picked = next;
    this.update();
  }
  private taking?: readonly [number, number];
  /** La vuelta en la que se está grabando audio, en pasos: manda sobre cualquier bucle, aunque ahí todavía no haya nada. */
  set takeLap(lap: readonly [number, number] | undefined) {
    if (lap === this.taking) return;
    this.taking = lap;
    this.update();
  }
  private redoing?: Redo;
  /** Un tramo que se está volviendo a grabar: la canción no da la vuelta, y en él calla lo que se va a sustituir. */
  set redo(redo: Redo | undefined) {
    if (redo === this.redoing) return;
    this.redoing = redo;
    this.update();
  }
  /** Lo que dura la canción, si no es hasta el último compás con algo: un tramo que se exporta. */
  exact?: number;
  private tonality?: SongKey;
  /** La tonalidad. Es una guía: no cambia lo que suena. */
  get key(): SongKey | undefined { return this.tonality; }
  set key(key: SongKey | undefined) {
    this.tonality = key;
    this.onChange();
  }
  /** Si un marcador de bucle hace que se repita solo su parte. Al exportar, no. */
  useLoop = true;
  /** Pasos que dura una vuelta de lo que suena, sea el patrón o la canción. */
  length = STEPS;
  /** Si vuelve a empezar al acabar. Para exportar, no. Hay que llamar a `rewind` tras cambiarlo. */
  loops = true;
  onChange: () => void = () => {};
  /** Los movimientos que tocan ahora, los pasos que dura la vuelta y el del transporte en el que empieza. */
  onAutomation: (lanes: Lanes, length: number, offset: number) => void = () => {};
  /** Paso por el que va el transporte, contado desde que se pulsó play; `null` si está parado. */
  position: () => number | null = () => null;
  private offset = 0;
  private begin = 0;
  /** Donde empieza la vuelta, en pasos de la canción: el principio del bucle, si lo hay. */
  private from = 0;
  /** Pasos de todo lo que suena, con bucle o sin él. */
  private whole = STEPS;
  private get marks(): Marker[] { return this.shown.markers; }
  /** El bucle de marcadores que suena, si lo hay. */
  private looping?: [number, number];
  private tempo: readonly Point[] = [];
  private speed = 1;
  private beats = 130;
  /** Los canales a los que se han mandado clips de audio. */
  private readonly placed = new Set<Player>();
  private shortest = 0;
  private only?: Player;
  private swung = 0;
  private playing: 'pattern' | 'song' = 'pattern';
  private created = 0;
  /** Los mandos que se están tocando: mientras, no los mueve nadie más. */
  private readonly suspended = new Set<string>();
  private readonly channels = new Set<Player>();
  private launcher?: Launcher;
  /** Hasta qué paso está calculado lo de `live`. */
  private reached = 0;

  constructor() {
    this.current = this.newPattern();
    this.patterns.push(this.current);
  }

  /** Identificador del último patrón creado. */
  get lastPattern(): number { return this.created; }

  get mode(): 'pattern' | 'song' { return this.playing; }
  set mode(v: 'pattern' | 'song') {
    this.playing = v;
    this.update();
  }

  /** Si está, suena lo que se lanza en él y no el patrón ni el playlist. Se cambia con el transporte parado. */
  get live(): Launcher | undefined { return this.launcher; }
  set live(launcher: Launcher | undefined) {
    if (launcher === this.launcher) return;
    this.launcher = launcher;
    this.update();
  }
  /** Hay que llamarlo a menudo mientras suena: lo lanzado no tiene final, y se calcula por partes. */
  ahead(): void {
    if (this.launcher && (this.position() ?? 0) > this.reached - LIVE_MORE) this.compile();
  }

  /** Pasos que dura como poco la vuelta, mientras se graba. */
  get least(): number { return this.shortest; }
  set least(v: number) {
    if (v === this.shortest) return;
    this.shortest = v;
    this.update();
  }

  /** Si está, solo suena ese canal. */
  get alone(): Player | undefined { return this.only; }
  set alone(v: Player | undefined) {
    if (v === this.only) return;
    this.only = v;
    this.compile();
  }

  /** Paso del transporte en el que empieza una vuelta. */
  get lapStart(): number { return this.offset; }

  /** Pasos de toda la canción (o del patrón), aunque suene solo un bucle. */
  get end(): number { return this.whole; }

  /** Paso de la canción en el que empieza la vuelta: el del bucle, o el principio. */
  get loopStart(): number { return this.base; }

  /** Los cambios del tempo (`main.tempo`) de lo que suena, en pasos de la canción, sin bucle. */
  get tempoPoints(): readonly Point[] { return this.tempo; }

  get markers(): readonly Marker[] { return this.marks; }
  set markers(markers: readonly Marker[]) {
    this.shown.markers = sortMarkers(markers);
    this.update();
  }

  /**
   * Los golpes del metrónomo en la vuelta, si la canción cambia de compás (`accent`, el primero de cada compás). Sin
   * cambios, o en el patrón, nada: van de 4 en 4.
   */
  clicks(): { start: number; accent: boolean }[] | undefined {
    if (this.live || this.mode !== 'song' || !hasMeter(this.marks)) return undefined;
    const [from, end] = [this.from, this.from + this.length];
    return barsUntil(this.marks, end).flatMap((b) => Array.from({ length: b.beats }, (_, k) => ({ start: b.step + k * beatSteps(b), accent: k === 0 })))
      .filter(({ start }) => start >= from && start < end)
      .map(({ start, accent }) => ({ start: start - from, accent }));
  }

  /** De dónde se empieza a tocar si se pide `index`: con un bucle, dentro de él. */
  playFrom(index: number): number {
    return index >= this.from && index < this.from + this.length ? index : this.from;
  }

  /** El tempo de la canción, donde no cambia: con él se sabe lo que ocupa un clip de audio. */
  get bpm(): number { return this.beats; }
  set bpm(bpm: number) {
    if (bpm === this.beats) return;
    this.beats = bpm;
    if (this.clips.some((c) => c.audio)) this.update('keep');
  }

  /** A qué velocidad se toca, para practicar: con ella, los canales con clips de audio llegan ya estirados. No se guarda. */
  get rate(): number { return this.speed; }
  set rate(rate: number) {
    if (rate === this.speed) return;
    this.speed = rate;
    if (this.clips.some((c) => c.audio)) this.update('keep');
  }

  addChannel(channel: Player): void {
    this.channels.add(channel);
    channel.showNotes(this.notesOf(this.current, channel));
    channel.onNotesChange = () => {
      const words = channel.language && this.current.words.get(channel);
      if (words) fillText(this.notesOf(this.current, channel), words, channel.language);
      this.update();
    };
    this.update();
  }

  removeChannel(channel: Player): void {
    this.channels.delete(channel);
    for (const p of this.patterns) {
      p.notes.delete(channel);
      p.words.delete(channel);
    }
    this.dropClips((c) => c.audio === channel);
    this.placed.delete(channel);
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
    pattern.length = from.length;
    pattern.curve = from.curve;
    for (const [channel, notes] of from.notes) pattern.notes.set(channel, notes.map((n) => ({ ...n })));
    for (const [channel, words] of from.words) pattern.words.set(channel, words);
    for (const [id, points] of from.lanes) pattern.lanes.set(id, [...points]);
    this.patterns.splice(this.patterns.indexOf(from) + 1, 0, pattern);
    this.update();
    return pattern;
  }

  /**
   * Los patrones de esos clips pasan a ser copias solo suyas: cambiarlas no toca a los demás clips. Los que ya lo sean se
   * quedan igual. Devuelve los clips que los sustituyen, en el mismo orden.
   */
  makeUnique(chosen: readonly Clip[]): Clip[] {
    const mine = new Set(chosen);
    const copies = new Map<Pattern, Pattern>();
    for (const { pattern } of chosen) {
      const shared = pattern && this.arrangements.some((a) => a.clips.some((c) => c.pattern === pattern && !mine.has(c)));
      if (shared && !copies.has(pattern)) copies.set(pattern, this.clonePattern(pattern));
    }
    if (copies.size === 0) return [...chosen];
    const changed = new Map(chosen.map((c): [Clip, Clip] => [c, c.pattern && copies.has(c.pattern) ? { ...c, pattern: copies.get(c.pattern)! } : c]));
    for (const { clips } of this.arrangements) clips.splice(0, Infinity, ...clips.map((c) => changed.get(c) ?? c));
    this.update();
    return chosen.map((c) => changed.get(c)!);
  }

  /**
   * Reparte un patrón: el primer canal con notas se queda en él, con los mandos que se muevan, y cada uno de los demás se va a
   * uno suyo. Donde estaba en el playlist, quedan todos, uno debajo de otro. Devuelve los nuevos.
   */
  splitByChannel(from: Pattern, nameOf: (channel: Player) => { name: string; color?: string }): Pattern[] {
    const playing = [...this.channels].filter((c) => (from.notes.get(c)?.length ?? 0) > 0);
    if (playing.length < 2) return [];
    const length = this.patternLength(from);
    const made = playing.slice(1).map((channel) => {
      const pattern = this.newPattern();
      Object.assign(pattern, nameOf(channel), from.length !== undefined && { length: from.length });
      pattern.notes.set(channel, from.notes.get(channel)!);
      from.notes.delete(channel);
      if (from.words.has(channel)) pattern.words.set(channel, from.words.get(channel)!);
      from.words.delete(channel);
      return pattern;
    });
    this.patterns.splice(this.patterns.indexOf(from) + 1, 0, ...made);
    for (const { clips } of this.arrangements) {
      for (const clip of clips.filter((c) => c.pattern === from)) {
        // Duran lo de antes, aunque lo que les ha quedado sea más corto.
        clip.length ??= Math.max(1, length - (clip.offset ?? 0));
        let track = clip.track;
        // Y dan las mismas vueltas.
        if (clip.repeats) for (const pattern of [from, ...made]) pattern.length ??= length;
        for (const pattern of made) {
          const free = (t: number) => clips.every((c) => c.track !== t || c.start + this.clipLength(c) <= clip.start || c.start >= clip.start + clip.length!);
          do track++; while (track < 99 && !free(track));
          clips.push({ ...clip, pattern, track: Math.min(99, track) } as PatternClip);
        }
      }
    }
    this.select(this.current);
    return made;
  }

  /** Lo cambia de sitio en la lista. */
  movePattern(pattern: Pattern, by: number): void {
    const from = this.patterns.indexOf(pattern);
    const to = from + by;
    if (from < 0 || to < 0 || to >= this.patterns.length) return;
    this.patterns.splice(from, 1);
    this.patterns.splice(to, 0, pattern);
    this.update();
  }

  /** Los que no se tocan en ninguna disposición. Con el playlist vacío se trabaja solo con patrones: no sobra ninguno. */
  unusedPatterns(): Pattern[] {
    const used = new Set(this.arrangements.flatMap((a) => a.clips.flatMap((c) => c.pattern ?? [])));
    return used.size === 0 ? [] : this.patterns.filter((p) => !used.has(p));
  }

  /**
   * Junta unos clips en un patrón nuevo, que suena igual y se queda en su sitio. Los de audio, los de
   * automatización y los callados se quedan como están. Si no hay qué unir o no cabe en un patrón, nada.
   */
  joinClips(chosen: readonly Clip[]): PatternClip | undefined {
    const clips = chosen.filter((c): c is PatternClip => c.pattern !== undefined && !c.pattern.curve && !c.muted && !this.mutedTracks.has(c.track));
    const start = Math.min(...clips.map((c) => c.start));
    const length = Math.max(...clips.map((c) => c.start + this.clipLength(c))) - start;
    if (clips.length === 0 || (clips.length === 1 && !clips[0].repeats) || length > MAX_STEPS) return undefined;
    const pattern = this.newPattern();
    Object.assign(pattern, { color: clips[0].pattern.color, length: Math.ceil(length) });
    for (const turn of clips.flatMap((c) => this.turnsOf(c))) {
      const [skip, by] = [turn.offset ?? 0, turn.start - start];
      const inside = (at: number) => at >= skip && at < skip + turn.length;
      for (const [channel, notes] of turn.pattern.notes) {
        const moved = notes.filter((n) => inside(n.start)).map((n) => ({ ...n, start: n.start - skip + by, length: Math.min(n.length, skip + turn.length - n.start) }));
        if (moved.length > 0) pattern.notes.set(channel, [...pattern.notes.get(channel) ?? [], ...moved].sort((a, b) => a.start - b.start));
      }
      for (const [id, points] of turn.pattern.lanes) {
        const moved = points.filter(([at]) => inside(at)).map(([at, value]): Point => [at - skip + by, value]);
        if (moved.length > 0) pattern.lanes.set(id, [...pattern.lanes.get(id) ?? [], ...moved].sort((a, b) => a[0] - b[0]));
      }
    }
    this.patterns.splice(Math.max(...clips.map((c) => this.patterns.indexOf(c.pattern))) + 1, 0, pattern);
    const gone = new Set<Clip>(clips);
    this.clips.splice(0, Infinity, ...this.clips.filter((c) => !gone.has(c)));
    // En la de más arriba de las suyas que tenga sitio.
    const busy = (track: number) => this.clips.some((c) => c.track === track && c.start < start + length && c.start + this.clipLength(c) > start);
    const track = [...new Set(clips.map((c) => c.track))].sort((a, b) => a - b).find((x) => !busy(x)) ?? Math.min(99, this.freeTrack(start, length));
    const made: PatternClip = { pattern, track, start, ...(length !== pattern.length && { length }) };
    this.clips.push(made);
    this.select(pattern);
    return made;
  }

  /** Lo quita también del playlist. El último no se puede quitar. */
  removePattern(pattern: Pattern): void {
    const at = this.patterns.indexOf(pattern);
    if (at < 0 || this.patterns.length === 1) return;
    this.patterns.splice(at, 1);
    this.dropClips((c) => c.pattern === pattern);
    if (this.current === pattern) this.select(this.patterns[Math.max(0, at - 1)]);
    else this.update();
  }

  /** Un clip de automatización para ese mando: un patrón con su curva, plana en `value`, colocado donde haya sitio. */
  addCurve(target: string, value: number, name: string, start: number): PatternClip {
    const pattern = this.newPattern();
    Object.assign(pattern, { name, length: CURVE_STEPS, curve: { target, points: [[0, value], [1, value]] } satisfies Curve });
    this.patterns.push(pattern);
    return this.place(pattern, Math.min(99, this.freeTrack(start, CURVE_STEPS)), start);
  }

  setCurve(pattern: Pattern, points: readonly LfoPoint[]): void {
    if (!pattern.curve) return;
    pattern.curve = { target: pattern.curve.target, points: points.map(tidy) };
    if (movesNotes(pattern.curve.target)) return this.update();
    // Se llama en cada paso de un arrastre: ni las notas ni lo que duran las cosas han cambiado.
    this.compile('keep', false);
    this.onChange();
  }

  /** Fija lo que dura, en pasos, o la deja automática con `undefined`. */
  setLength(pattern: Pattern, length: number | undefined): void {
    pattern.length = length === undefined ? undefined : Math.max(1, Math.min(MAX_STEPS, Math.round(length)));
    this.update();
  }

  describe(pattern: Pattern, name: string, color: string | undefined): void {
    pattern.name = name;
    pattern.color = color;
    this.onChange();
  }

  /** Elige el patrón que se edita y que suena en modo patrón. */
  select(pattern: Pattern): void {
    this.current = pattern;
    for (const c of this.channels) c.showNotes(this.notesOf(pattern, c));
    this.update();
  }

  /** Quita esos clips de todas las disposiciones. */
  private dropClips(gone: (c: Clip) => boolean): void {
    for (const { clips } of this.arrangements) clips.splice(0, Infinity, ...clips.filter((c) => !gone(c)));
  }

  /** Una disposición nueva, vacía o copia de otra, detrás de ella. Queda elegida. */
  addArrangement(from?: Arrangement): Arrangement {
    const made = from ? {
      name: '', clips: from.clips.map((c) => ({ ...c })), lanes: new Map([...from.lanes].map(([id, points]) => [id, [...points]])),
      mutedTracks: new Set(from.mutedTracks), tracks: new Map(from.tracks), markers: from.markers.map((m) => ({ ...m })),
    } : emptyArrangement();
    this.arrangements.splice(from ? this.arrangements.indexOf(from) + 1 : this.arrangements.length, 0, made);
    this.selectArrangement(made);
    return made;
  }

  selectArrangement(arrangement: Arrangement): void {
    this.shown = arrangement;
    this.picked = undefined;
    this.update();
  }

  nameArrangement(arrangement: Arrangement, name: string): void {
    arrangement.name = name;
    this.onChange();
  }

  /** La última no se puede quitar. */
  removeArrangement(arrangement: Arrangement): void {
    const at = this.arrangements.indexOf(arrangement);
    if (at < 0 || this.arrangements.length === 1) return;
    this.arrangements.splice(at, 1);
    if (this.shown === arrangement) this.shown = this.arrangements[Math.max(0, at - 1)];
    this.update();
  }

  /** Cambia todo el contenido. Si está sonando, sigue por donde iba. */
  restore({ patterns, arrangements, arrangement, lastPattern, current }: SongContent): void {
    this.patterns.splice(0, Infinity, ...patterns);
    this.arrangements.splice(0, Infinity, ...arrangements);
    this.shown = arrangement;
    this.picked = undefined;
    this.created = lastPattern;
    this.select(current);
  }

  /** El canal con ese identificador, si está. */
  playerOf(id: number | undefined): Player | undefined { return [...this.channels].find((c) => c.id === id); }

  /** La primera pista sin nada en ese hueco, de `from` en adelante. */
  freeTrack(start: number, length: number, from = 0): number {
    const busy = new Set(this.clips.filter((c) => c.start + this.clipLength(c) > start && c.start < start + length).map((c) => c.track));
    // En una plegada no se vería.
    const shown = new Set(this.shownTracks(100));
    let track = from;
    while (busy.has(track) || (track < 100 && !shown.has(track))) track++;
    return track;
  }

  /** Pone de clip el sample de ese canal. */
  placeAudio(audio: Player, track: number, start: number): AudioClip {
    const clip: AudioClip = { audio, track, start };
    this.clips.push(clip);
    this.update();
    return clip;
  }

  /** Pone las vueltas de una grabación, cada una en su pista. Suena solo la mejor. */
  placeTakes(audio: Player, { clips, best }: Laps): void {
    const take = clips.length > 1 ? Math.max(0, ...this.clips.map((c) => (c.audio && c.take) || 0)) + 1 : undefined;
    clips.forEach(({ start, skip, length }, i) => {
      const clip: AudioClip = {
        audio, track: 0, start, ...(length !== undefined && { length }), ...(skip > 0 && { skip }), ...(take && { take }), ...(i !== best && { muted: true }),
      };
      clip.track = Math.min(99, this.freeTrack(start, this.clipLength(clip)));
      this.clips.push(clip);
    });
    this.update();
  }

  /** Pone lo que se ha vuelto a grabar de un tramo, y calla ahí lo de antes: lo que sonara de los canales de `mine`. */
  placeRedo(audio: Player, clip: Laps['clips'][number], mine: Redo['mine']): void {
    const end = clip.start + this.clipLength({ audio, track: 0, ...clip });
    for (const c of [...this.clips]) {
      if (!c.audio || c.muted || !mine(c.audio) || c.start >= end || c.start + this.clipLength(c) <= clip.start) continue;
      const inside = this.cutClip(c, clip.start) ?? c;
      this.cutClip(inside, end);
      inside.muted = true;
    }
    this.placeTakes(audio, { clips: [clip], best: 0 });
  }

  /**
   * Pone a otros canales a tocar lo mismo que uno: sus notas, en todos los patrones, y sus clips, en todas las disposiciones,
   * cada canal en una pista donde quepan los suyos. Devuelve si tocaba algo.
   */
  follow(first: Player, others: readonly Player[]): boolean {
    let some = false;
    for (const pattern of this.patterns) {
      const notes = pattern.notes.get(first) ?? [];
      if (notes.length === 0) continue;
      some = true;
      for (const other of others) pattern.notes.set(other, notes.map((n) => ({ ...n })));
    }
    // Los grupos de tomas son de cada canal.
    let takes = Math.max(0, ...this.arrangements.flatMap((a) => a.clips.map((c) => (c.audio && c.take) || 0)));
    for (const { clips } of this.arrangements) {
      const own = clips.filter((c) => c.audio === first) as AudioClip[];
      if (own.length === 0) continue;
      some = true;
      for (const other of others) {
        const groups = new Map<number, number>();
        const copies = own.map((c) => {
          if (c.take && !groups.has(c.take)) groups.set(c.take, ++takes);
          return { ...c, audio: other, ...(c.take && { take: groups.get(c.take) }) };
        });
        // Se quedan como estaban entre ellos, más abajo.
        const top = Math.min(...own.map((c) => c.track));
        const free = (by: number) => copies.every((n) => clips.every((c) => c.track !== n.track - top + by
          || c.start + this.clipLength(c) <= n.start || c.start >= n.start + this.clipLength(n)));
        let by = top + 1;
        while (by < 99 && !free(by)) by++;
        for (const c of copies) c.track = Math.min(99, c.track - top + by);
        clips.push(...copies);
      }
    }
    if (some) {
      for (const c of others) c.showNotes(this.notesOf(this.current, c));
      this.update();
    }
    return some;
  }

  /** Las demás tomas de la misma grabación. */
  private siblings(clip: Clip): Clip[] {
    return clip.audio && clip.take ? this.clips.filter((c) => c !== clip && c.audio && c.take === clip.take) : [];
  }

  /** Corta el clip y, si es una toma, las demás por el mismo sitio. */
  splitTakes(clip: Clip, at: number): void {
    for (const c of [clip, ...this.siblings(clip)]) this.split(c, at);
  }

  /** Hace sonar esa toma, y calla las demás donde coinciden con ella. */
  chooseTake(clip: Clip): void {
    const end = clip.start + this.clipLength(clip);
    for (const c of this.siblings(clip)) if (c.start < end && c.start + this.clipLength(c) > clip.start) c.muted = true;
    delete clip.muted;
    this.update();
  }

  /** El bucle en el que suena la canción, con lo que duran la vuelta que empieza en ese paso y las demás. Sin bucle, nada. */
  takeLoop(from: number): TakeLoop | undefined {
    if (!this.looping) return undefined;
    const [start, end] = this.looping;
    return { start, end, first: this.seconds(from, end), lap: this.seconds(start, end) };
  }

  place(pattern: Pattern, track: number, start: number): PatternClip {
    const clip: PatternClip = { pattern, track, start };
    this.clips.push(clip);
    this.update();
    return clip;
  }

  /**
   * Para grabar en la canción: devuelve cómo apuntar una nota, con su inicio en pasos de la canción. Va a un
   * patrón nuevo, colocado en el compás de la primera. Hacen falta más si no caben todas en uno.
   */
  recordClips(): (channel: Player, note: PatternNote) => void {
    const taken: PatternClip[] = [];
    return (channel, note) => {
      let clip = taken.find((c) => note.start >= c.start && note.start < c.start + MAX_STEPS);
      if (!clip) {
        const start = Math.floor(note.start / STEPS) * STEPS;
        const track = this.freeTrack(start, MAX_STEPS);
        const pattern = this.newPattern();
        this.patterns.push(pattern);
        taken.push(clip = { pattern, track, start });
        this.clips.push(clip);
      }
      this.notesOf(clip.pattern, channel).push({ ...note, start: note.start - clip.start });
      this.update();
    };
  }

  /**
   * Cambia lo que dura un clip, sin avisar. Con su duración natural vuelve a seguir al patrón, o al sample, del que no puede
   * pasar. Un patrón que pasa de lo que dura empieza a repetirse; una curva, no: se queda donde acaba.
   */
  resize(clip: Clip, length: number): void {
    const natural = this.naturalLength(clip);
    if (clip.audio) {
      clip.length = clip.audio.clipStretches || length < natural - 1e-6 ? length : undefined;
      return;
    }
    const before = this.clipLength(clip);
    if (length <= natural) delete clip.repeats;
    else if (before <= natural && !clip.pattern.curve) clip.repeats = true;
    if (length === natural) delete clip.length;
    else clip.length = length;
  }
  /** Lo repite, vueltas enteras, hasta llegar a ese paso de la canción. */
  repeatUntil(clip: PatternClip, step: number): void {
    const lap = this.naturalLength(clip);
    this.resize(clip, Math.max(1, Math.ceil((step - clip.start) / lap - 1e-6)) * lap);
    this.update();
  }
  change(clip: Clip, to: Partial<Omit<PatternClip, 'pattern' | 'audio'>>): void {
    Object.assign(clip, to);
    this.update();
  }

  /**
   * Corta el clip en ese paso de la canción: él se queda con lo de antes y devuelve el que sigue, que empieza
   * dentro del patrón. Nada si el paso no cae dentro.
   */
  split(clip: Clip, at: number): Clip | undefined {
    const rest = this.cutClip(clip, at);
    if (rest) this.update();
    return rest;
  }
  private cutClip(clip: Clip, at: number): Clip | undefined {
    const length = this.clipLength(clip);
    const by = at - clip.start;
    if (by <= 0 || by >= length) return undefined;
    const rest: Clip = clip.audio ? this.restOf(clip, at)
      : { ...clip, start: at, offset: clip.repeats ? ((clip.offset ?? 0) + by) % this.patternLength(clip.pattern) : (clip.offset ?? 0) + by, length: length - by };
    clip.length = by;
    // Cada trozo se queda el fundido de su lado.
    if (clip.audio) delete clip.fadeOut;
    this.clips.splice(this.clips.indexOf(clip) + 1, 0, rest);
    return rest;
  }
  /** Lo que queda de un clip de audio desde ese paso. En segundos: así, aunque cambie el tempo, sigue por el mismo sitio. Si llegaba al final, sigue llegando. */
  private restOf({ fadeIn: _, ...clip }: AudioClip, at: number): AudioClip {
    return {
      ...clip, start: at, skip: (clip.skip ?? 0) + this.seconds(clip.start, at) / (clip.audio.clipStretch ?? 1),
      ...(clip.length !== undefined && { length: this.clipLength(clip) - (at - clip.start) }),
    };
  }
  /** Un clip de audio sin ese tramo: lo de antes y lo de después. */
  private around(clip: AudioClip, [from, to]: Redo['range']): AudioClip[] {
    const end = clip.start + this.clipLength(clip);
    if (end <= from || clip.start >= to) return [clip];
    const { fadeOut: _, ...before } = clip;
    return [...(clip.start < from ? [{ ...before, length: from - clip.start }] : []), ...(end > to ? [this.restOf(clip, to)] : [])];
  }

  /**
   * De los clips de ese canal, deja solo esos trozos del sample (en segundos de `skip`, en orden). Con `close`, juntos y
   * trayendo lo que venga detrás en su pista; si no, cada uno donde sonaba.
   */
  keepParts(audio: Player, parts: readonly (readonly [from: number, to: number])[], close: boolean): void {
    const stretch = audio.clipStretch ?? 1;
    for (const clip of this.clips.filter((c): c is AudioClip => c.audio === audio).sort((a, b) => a.start - b.start)) {
      const skip = clip.skip ?? 0;
      const end = clip.start + this.clipLength(clip);
      const last = skip + this.seconds(clip.start, end) / stretch;
      const kept: (AudioClip & { length: number })[] = [];
      let reached = clip.start;
      for (const [from, to] of parts) {
        let [a, b] = [Math.max(from, skip), Math.min(to, last)];
        if (b <= a) continue;
        // Los clips se guardan en pasos justos: juntos, se deja hasta el siguiente; en su sitio, se coge desde el anterior.
        const start = close ? Math.ceil(reached - 1e-6) : Math.floor(clip.start + this.stepsIn((a - skip) * stretch, clip.start) + 1e-6);
        if (!close) a = skip + this.seconds(clip.start, start) / stretch;
        const before = kept.at(-1);
        if (before && start <= before.start) {
          before.length = Math.max(before.length, start + this.stepsIn((b - a) * stretch, start) - before.start);
          continue;
        }
        if (before) before.length = Math.min(before.length, start - before.start);
        const { fadeIn: _in, fadeOut: _out, ...rest } = clip;
        kept.push({ ...rest, start, skip: a, length: Math.max(1, this.stepsIn((b - a) * stretch, start)) });
        reached = start + kept.at(-1)!.length;
      }
      if (kept.length > 0) {
        if (clip.fadeIn) kept[0].fadeIn = clip.fadeIn;
        if (clip.fadeOut) kept.at(-1)!.fadeOut = clip.fadeOut;
      }
      this.clips.splice(this.clips.indexOf(clip), 1, ...kept);
      const by = Math.floor(end - reached);
      if (close && by > 0) for (const c of this.clips) if (c.track === clip.track && c.start >= end - 1e-6 && !(kept as Clip[]).includes(c)) c.start -= by;
    }
    this.update();
  }

  removeClip(clip: Clip): void {
    const at = this.clips.indexOf(clip);
    if (at < 0) return;
    this.clips.splice(at, 1);
    this.update();
  }

  /** Los mandos que se mueven solos en lo que se edita: el patrón o la canción. */
  get editedLanes(): Lanes { return this.mode === 'song' ? this.lanes : this.current.lanes; }

  /** Deja un mando en la mano del usuario, o lo devuelve. */
  suspend(id: string, on: boolean): void {
    if (this.suspended.has(id) === on) return;
    if (on) this.suspended.add(id);
    else this.suspended.delete(id);
    this.compile('keep', movesNotes(id));
  }

  /** Cambia el identificador de los mandos, por ejemplo al mover un efecto. Sin uno nuevo, lo suyo se borra. */
  renameLanes(to: (id: string) => string | undefined): void {
    let any = false;
    for (const lanes of [...this.arrangements.map((a) => a.lanes), ...this.patterns.map((p) => p.lanes)]) {
      const all = [...lanes];
      lanes.clear();
      for (const [id, points] of all) {
        const next = to(id);
        any ||= next !== id;
        if (next !== undefined) lanes.set(next, points);
      }
    }
    const gone: Pattern[] = [];
    for (const p of this.patterns) {
      if (!p.curve) continue;
      const next = to(p.curve.target);
      any ||= next !== p.curve.target;
      if (next === undefined) gone.push(p);
      p.curve = next === undefined ? undefined : { ...p.curve, target: next };
    }
    if (any) this.update();
    // Sin mando no son nada, salvo que alguien les haya puesto notas.
    for (const p of gone) if (p.lanes.size === 0 && [...p.notes.values()].every((n) => n.length === 0)) this.removePattern(p);
  }

  /** Swing de la canción, de 0 a 1: cuánto se retrasa el segundo paso de cada pareja. Cada canal recibe su parte. */
  private crossed = false;
  /** Los clips de audio que se pisan en una pista se funden solos uno con otro. */
  get crossfade(): boolean { return this.crossed; }
  set crossfade(on: boolean) {
    if (on === this.crossed) return;
    this.crossed = on;
    this.update();
  }
  /** Los fundidos de un clip, en pasos: los suyos y, si se funden solos, lo que se pise con el de antes o el de después. */
  fades(c: AudioClip): [number, number] {
    const length = this.clipLength(c);
    let { fadeIn = 0, fadeOut = 0 } = c;
    if (this.crossed && !c.muted) {
      const end = c.start + length;
      for (const x of this.clips) {
        if (x === c || !x.audio || x.track !== c.track || x.muted) continue;
        const last = x.start + this.clipLength(x);
        // Uno entero dentro de otro no es un cruce.
        if (!c.fadeOut && x.start > c.start && x.start < end && last > end) fadeOut = Math.max(fadeOut, end - x.start);
        if (!c.fadeIn && x.start < c.start && last > c.start && last < end) fadeIn = Math.max(fadeIn, last - c.start);
      }
    }
    return fadesOf({ fadeIn, fadeOut }, length);
  }

  get swing(): number { return this.swung; }
  set swing(swing: number) {
    if (swing === this.swung) return;
    this.swung = swing;
    this.update();
  }

  /** Hay que llamarlo tras cambiar directamente `clips` o los movimientos de los mandos. */
  edited(): void { this.update(); }
  /** Ha cambiado lo que se lanza en directo, y nada más: solo se vuelve a calcular lo que suena. */
  launched(): void { if (this.live) this.compile(); }

  toggleTrack(track: number): void {
    const on = this.mutedTracks.has(track);
    // Con un grupo, van todas.
    for (const t of [track, ...this.group(track)]) {
      if (on) this.mutedTracks.delete(t);
      else this.mutedTracks.add(t);
    }
    this.update();
  }

  /** Sin nombre ni color, la pista vuelve a ser una cualquiera. No cambia lo que suena. */
  nameTrack(track: number, look: TrackLook): void {
    if (look.name || look.color || look.child || look.folded) this.tracks.set(track, look);
    else this.tracks.delete(track);
    this.onChange();
  }

  private look(track: number, change: Partial<TrackLook>): void {
    const { name = '', ...look } = { ...this.tracks.get(track), ...change };
    for (const key of ['child', 'folded'] as const) if (!look[key]) delete look[key];
    this.nameTrack(track, { name, ...look });
  }
  /** Las pistas del grupo que empieza en esa, sin ella. Si no es cabeza de ninguno, nada. */
  group(track: number): number[] {
    if (this.tracks.get(track)?.child) return [];
    const inside: number[] = [];
    for (let at = track + 1; this.tracks.get(at)?.child; at++) inside.push(at);
    return inside;
  }
  /** La mete en el grupo de la de arriba o, si `on` es falso, la saca con las que lleve debajo: el orden no cambia. */
  groupTrack(track: number, on: boolean): void {
    if (track === 0) return;
    if (on) {
      // Lo que se mete tiene que verse.
      let head = track - 1;
      while (this.tracks.get(head)?.child) head--;
      if (this.tracks.get(head)?.folded) this.look(head, { folded: undefined });
      this.look(track, { child: true, folded: undefined });
      return;
    }
    for (let at = track; this.tracks.get(at)?.child; at++) this.look(at, { child: undefined });
  }
  foldTrack(track: number, on: boolean): void {
    this.look(track, { folded: on && this.group(track).length > 0 ? true : undefined });
  }
  /** Las que se ven, de las `count` que hay. */
  shownTracks(count: number): number[] {
    let folded = false;
    return Array.from({ length: count }, (_, i) => i).filter((track) => {
      const look = this.tracks.get(track);
      if (look?.child) return !folded;
      folded = look?.folded === true;
      return true;
    });
  }

  patternLength(pattern: Pattern): number {
    if (pattern.length !== undefined) return pattern.length;
    let last = 0;
    for (const points of pattern.lanes.values()) last = Math.max(last, points.at(-1)?.[0] ?? 0);
    return Math.max(patternLength(pattern.notes.values()), (Math.floor(last / STEPS) + 1) * STEPS);
  }
  clipLength(clip: Clip): number { return clip.length ?? this.naturalLength(clip); }
  /** Lo que dura sin recortar: hasta el final de su patrón o de su sample. */
  naturalLength(clip: Clip): number {
    if (!clip.audio) return Math.max(1, this.patternLength(clip.pattern) - (clip.offset ?? 0));
    const left = Math.max(0, (clip.audio.clipSeconds ?? 0) - (clip.skip ?? 0) * (clip.audio.clipStretch ?? 1));
    return Math.max(1, stepAfter(this.tempoMap, secondsUntil(this.tempoMap, clip.start) + left) - clip.start);
  }
  /** Lo que toca un clip de patrón: una vez, o vuelta a vuelta si se repite. */
  turnsOf(clip: PatternClip): (PatternClip & { length: number })[] {
    const length = this.clipLength(clip);
    const whole = this.patternLength(clip.pattern);
    const offset = clip.repeats ? (clip.offset ?? 0) % whole : clip.offset;
    const first = whole - (offset ?? 0);
    if (!clip.repeats || length <= first) return [{ ...clip, offset, length }];
    const turns = [{ ...clip, offset, length: first }];
    for (let at = first; at < length; at += whole) turns.push({ ...clip, start: clip.start + at, offset: 0, length: Math.min(whole, length - at) });
    return turns;
  }
  /** Qué parte de lo que suena de su sample toca un clip de audio, de 0 a 1. */
  shareOf(pad: Pad): [number, number] {
    const clip = { ...pad, track: 0, start: (pad as Clip).start ?? 0 } as Clip;
    const { clipSeconds, clipStretch = 1 } = pad.audio ?? {};
    const from = Math.min(1, (pad.audio ? pad.skip ?? 0 : 0) * clipStretch / (clipSeconds || 1));
    return [from, from + (1 - from) * Math.min(1, this.clipLength(clip) / this.naturalLength(clip))];
  }
  private get tempoMap(): TempoMap { return { bpm: this.beats, points: this.tempo, length: Infinity, offset: 0, rate: this.speed }; }
  /** Segundos entre dos pasos de la canción. */
  private seconds(from: number, to: number): number { return secondsUntil(this.tempoMap, to) - secondsUntil(this.tempoMap, from); }

  /** Lugar dentro de la vuelta de un paso contado desde que se pulsó play. */
  indexAt(step: number): number { return this.live ? step : this.from + mod(step - this.offset - this.from, this.length); }

  /** Vuelve a contar desde el principio. Hay que llamarlo antes de arrancar el transporte, con el paso en el que va a hacerlo. */
  rewind(at = 0): void {
    this.starting = at;
    this.update('start');
  }

  private newPattern(): Pattern {
    return { id: ++this.created, name: '', notes: new Map(), words: new Map(), lanes: new Map() };
  }

  /** La letra de un canal en el patrón elegido, como se escribió. */
  wordsOf(channel: Player): string | undefined { return this.current.words.get(channel); }
  /** La cambia, sin repartirla en las notas. */
  write(channel: Player, words: string): void {
    if (words) this.current.words.set(channel, words);
    else this.current.words.delete(channel);
    this.onChange();
  }

  /** La letra de la canción, según lo que cantan los canales de voz en los patrones del playlist, y dónde. */
  sung(): LyricLine[] {
    return [...this.channels].flatMap(({ language }, i) => {
      const channel = [...this.channels][i];
      if (!language) return [];
      return this.patterns.flatMap((p) => {
        const notes = p.notes.get(channel) ?? [];
        const text = writtenText(notes, p.words.get(channel), language);
        const places = this.clips.filter((c) => c.pattern === p && !c.muted && !this.mutedTracks.has(c.track))
          .flatMap((c) => this.turnsOf(c as PatternClip)).map((c) => ({ at: c.start - (c.offset ?? 0), from: c.offset ?? 0, to: (c.offset ?? 0) + c.length }));
        return text && places.length > 0 ? lyricsOf(text, notes, language, places) : [];
      });
    }).sort((a, b) => a.step! - b.step!);
  }

  private notesOf(pattern: Pattern, channel: Player): PatternNote[] {
    let notes = pattern.notes.get(channel);
    if (!notes) pattern.notes.set(channel, notes = []);
    return notes;
  }

  private starting = 0;

  private update(resume: Resume = 'edit'): void {
    // Lo que ocupa un clip de audio depende del tempo, que puede cambiar en la canción o en sus patrones.
    if (this.clips.some((c) => c.audio)) this.tempo = this.movesOf(this.heardClips().filter(ofPattern), Infinity).get(mainTarget('tempo')) ?? [];
    let length = this.patternLength(this.current);
    let from = 0;
    if (this.mode === 'song') {
      const end = this.clips.reduce((m, c) => Math.max(m, c.start + this.clipLength(c)), 1);
      length = this.exact ?? Math.ceil(end / STEPS) * STEPS;
      this.whole = length;
      const region = this.taking ? [...this.taking] as [number, number] : this.loops && this.useLoop && !this.redoing ? this.rangeLoop(length) ?? loopRegion(this.marks, this.begin, length) : undefined;
      this.looping = region;
      if (region) [from, length] = [region[0], region[1] - region[0]];
    }
    length = Math.max(length, this.shortest);
    if (this.mode === 'pattern') this.whole = length;
    const at = this.position();
    this.from = from;
    if (at === null || resume === 'start' || this.live) {
      this.offset = 0;
    } else if (length !== this.length) {
      // La vuelta cambia de tamaño, pero lo que suena sigue en su sitio.
      const step = Math.floor(at);
      this.offset = step - this.indexAt(step);
    }
    this.length = length;
    this.compile(resume);
    this.onChange();
  }

  /** El tramo elegido, si queda algo que suene en él. */
  private rangeLoop(length: number): [number, number] | undefined {
    const [from, to] = this.picked ?? [0, 0];
    return from < length && to > from ? [from, Math.min(to, length)] : undefined;
  }

  // --- tiempo: solo en la disposición que se ve ---
  /** Parte por ahí lo que lo cruce. */
  private cutAt(step: number): void {
    for (const c of [...this.clips]) if (c.start < step && c.start + this.clipLength(c) > step + 1e-6) this.cutClip(c, step);
  }
  /** Mete pasos vacíos en `at`: lo de después se retrasa. Los mandos siguen donde estuvieran. */
  insertTime(at: number, steps: number): void {
    this.cutAt(at);
    for (const c of this.clips) if (c.start >= at) c.start += steps;
    for (const [id, points] of this.lanes) this.lanes.set(id, points.map(([step, v]): Point => [step >= at ? step + steps : step, v]));
    this.shown.markers = this.marks.map((m) => (m.step >= at && m.step > 0 ? { ...m, step: m.step + steps } : m));
    this.update();
  }
  /** Quita ese tramo: lo de después se adelanta. El compás, el acorde y los mandos siguen como estarían al llegar ahí. */
  removeTime(from: number, to: number): void {
    const by = to - from;
    this.cutAt(from);
    this.cutAt(to);
    this.clips.splice(0, Infinity, ...this.clips.filter((c) => c.start < from || c.start >= to));
    for (const c of this.clips) if (c.start >= to) c.start -= by;
    for (const [id, points] of this.lanes) {
      const now = valueAt(points, to);
      const kept: Point[] = points.filter(([step]) => step < from);
      if (now !== undefined && valueAt(kept, from) !== now) kept.push([from, now]);
      kept.push(...points.filter(([step]) => step >= to && !(step === to && kept.at(-1)?.[0] === from)).map(([step, v]): Point => [step - by, v]));
      if (kept.length > 0) this.lanes.set(id, kept);
      else this.lanes.delete(id);
    }
    const lasting = (['meter', 'chord'] as const).flatMap((kind) => {
      const last = this.marks.findLast((m) => m.kind === kind && m.step >= from && m.step < to);
      return last && !this.marks.some((m) => m.kind === kind && m.step === to) ? [{ ...last, step: from }] : [];
    });
    this.shown.markers = sortMarkers([...this.marks.filter((m) => m.step < from), ...lasting, ...this.marks.filter((m) => m.step >= to).map((m) => ({ ...m, step: m.step - by }))]);
    this.update();
  }
  /** Copia ese tramo detrás de sí mismo. */
  duplicateTime(from: number, to: number): void {
    const by = to - from;
    this.cutAt(from);
    this.cutAt(to);
    const clips = this.clips.filter((c) => c.start >= from && c.start < to).map((c) => ({ ...c, start: c.start + by }));
    const lanes = [...this.lanes].map(([id, points]): [string, Point[]] => {
      const first = valueAt(points, from);
      const inside = points.filter(([step]) => step >= from && step < to).map(([step, v]): Point => [step + by, v]);
      return [id, first !== undefined && inside[0]?.[0] !== to ? [[to, first], ...inside] : inside];
    });
    const markers = this.marks.filter((m) => m.step >= from && m.step < to).map((m) => ({ ...m, step: m.step + by }));
    this.insertTime(to, by);
    this.clips.push(...clips);
    for (const [id, points] of lanes) if (points.length > 0) this.lanes.set(id, [...this.lanes.get(id)!, ...points].sort((a, b) => a[0] - b[0]));
    this.shown.markers = sortMarkers([...this.marks, ...markers]);
    this.update();
  }

  /** Los movimientos de lo que suena, ya colocados en la vuelta. */
  private movesOf(clips: readonly PatternClip[], end = this.live ? Infinity : this.length): Lanes {
    const moves: Lanes = new Map();
    const add = (id: string, points: readonly Point[], start: number, length: number, offset = 0) => {
      if (this.suspended.has(id)) return;
      const inside = points.filter(([step]) => step >= offset && step < offset + length && step - offset + start < end)
        .map(([step, value]): Point => [step - offset + start, value]);
      if (inside.length > 0) moves.set(id, [...moves.get(id) ?? [], ...inside].sort((a, b) => a[0] - b[0]));
    };
    if (this.inPattern) {
      for (const [id, points] of this.current.lanes) add(id, points, 0, Infinity);
    } else {
      const lanes = this.live ? new Map() as Lanes : this.lanes;
      for (const c of clips) for (const [id, points] of c.pattern.lanes) if (!lanes.has(id)) add(id, points, c.start, this.clipLength(c), c.offset);
      for (const [id, points] of lanes) add(id, points, 0, Infinity);
    }
    const curves = this.inPattern
      ? [{ pattern: this.current, start: 0, length: this.patternLength(this.current), offset: 0 }]
      : clips.map((c) => ({ pattern: c.pattern, start: c.start, length: this.clipLength(c), offset: c.offset ?? 0 })).sort((a, b) => a.start - b.start);
    // Lo que había sin las curvas: es lo que vuelve cuando acaba una.
    const base = new Map(moves);
    for (const { pattern: { curve }, pattern, start, length, offset } of curves) {
      if (!curve || this.suspended.has(curve.target)) continue;
      const whole = this.patternLength(pattern);
      const last = Math.min(length, whole - offset);
      if (last <= 0) continue;
      const from = (step: number) => Math.min(1, (offset + step) / whole);
      const drawn: Point[] = [[start, curveAt(curve.points, from(0))],
        ...sampleCurve(curve.points, whole).filter(([step]) => step > offset && step < offset + last).map(([step, value]): Point => [step - offset + start, value])];
      const after = start + last;
      drawn.push([after, valueAt(base.get(curve.target) ?? [], after) ?? curveAt(curve.points, from(last))]);
      const rest = (moves.get(curve.target) ?? []).filter(([step]) => step < start || step > after);
      moves.set(curve.target, [...rest, ...drawn].filter(([step]) => step < end).sort((a, b) => a[0] - b[0]));
    }
    return moves;
  }

  /** Todo lo que se puede lanzar, de cualquier disposición, y lo que dura cada cosa. */
  private get pads(): Pad[] { return padsOf(this.arrangements.flatMap((a) => a.clips), this.patterns); }
  readonly padLength = (pad: Pad): number => this.clipLength({ ...pad, track: 0, start: 0 } as Clip);

  /** Los clips que suenan, de los patrones y de audio. */
  private heardClips(): Clip[] {
    if (this.live) {
      const now = this.position() ?? 0;
      this.reached = now + LIVE_AHEAD;
      // Algo de lo de antes, por los mandos que se quedaron donde estaban y las notas que empiezan tarde.
      return this.live.clips(this.pads, now - LIVE_MORE, this.reached, this.padLength);
    }
    return this.clips.filter((c) => !c.muted && !this.mutedTracks.has(c.track));
  }

  /** Manda a cada canal los clips de audio que le tocan. */
  private compileClips(heard: readonly Clip[], resume: Resume): void {
    if (this.live) return this.compileLive(heard);
    const mine = new Map<Player, AudioClip[]>();
    for (const c of this.clips) if (c.audio) mine.set(c.audio, [...mine.get(c.audio) ?? [], c]);
    const { from } = this;
    const now = this.position();
    // El paso del transporte en el que entra lo que ya había empezado, y el de la canción que le toca.
    const at = resume === 'start' ? this.starting : resume === 'edit' && now !== null ? now + this.stepsIn(RESUME, this.indexAt(now)) : undefined;
    const index = at === undefined ? 0 : this.indexAt(at);
    const lap = { length: this.loops ? this.length : ENDLESS, offset: this.offset + from };
    const cut: ClipEvent[] = resume === 'edit' && at !== undefined ? [[at, CLIP_CUT, 0]] : [];
    // Los que se han quedado sin clips, que callen.
    for (const channel of this.placed) {
      if (!mine.has(channel)) channel.setClips?.(cut.length > 0 ? { ...lap, events: packClips([]), resume: packClips(cut) } : undefined);
    }
    this.placed.clear();
    for (const [channel, clips] of mine) {
      this.placed.add(channel);
      const events: ClipEvent[] = [];
      const started = [...cut];
      const silent = this.mode === 'pattern' || (this.only && channel !== this.only) || !channel.clipSeconds;
      for (const c of silent ? [] : this.redoing?.mine(channel) ? clips.flatMap((c) => this.around(c, this.redoing!.range)) : clips) {
        if (c.muted || this.mutedTracks.has(c.track)) continue;
        const end = c.start + this.clipLength(c);
        const last = from + this.length;
        /** Desde ese paso de la canción hasta que acaba el clip, o la vuelta. */
        const part = (start: number): [number, number, ...number[]] => [
          (c.skip ?? 0) * (channel.clipStretch ?? 1) + this.seconds(c.start, start),
          c.length === undefined && end <= last ? Infinity : this.seconds(start, Math.min(end, last)),
          ...this.envelopeOf(c, start),
        ];
        const start = Math.max(c.start, from);
        if (start < Math.min(end, last)) events.push([start - from, ...part(start)]);
        if (at !== undefined && c.start < index && start < index && index < Math.min(end, last)) started.push([at, ...part(index)]);
      }
      channel.setClips?.({ ...lap, events: packClips(events), resume: packClips(started) });
    }
  }
  /** Los clips de audio que se han lanzado. Cada uno calla al que hubiera en su canal, y al acabar no queda nada. */
  private compileLive(heard: readonly Clip[]): void {
    const mine = new Map<Player, ClipEvent[]>();
    for (const c of heard) {
      if (!c.audio?.clipSeconds) continue;
      const events = mine.get(c.audio) ?? [];
      const end = c.start + this.clipLength(c);
      events.push([c.start, CLIP_CUT, 0], [c.start, (c.skip ?? 0) * (c.audio.clipStretch ?? 1), c.length === undefined ? Infinity : this.seconds(c.start, end), ...this.envelopeOf(c, c.start)], [end, CLIP_CUT, 0]);
      mine.set(c.audio, events);
    }
    // Lo que se calla de golpe, también en sus canales de notas, si nada más los está usando.
    const now = this.position() ?? 0;
    for (const { at, key, track } of this.live!.cuts(now - LIVE_MORE, this.reached)) {
      const cut = this.patterns.find((p) => padKey({ pattern: p }) === key);
      for (const [channel, notes] of cut?.notes ?? []) {
        const busy = heard.some((c) => c.track !== track && c.pattern?.notes.get(channel)?.length && c.start < at && c.start + this.clipLength(c) > at);
        if (notes.length > 0 && !busy) mine.set(channel, [...mine.get(channel) ?? [], [at, CLIP_CUT, 0]]);
      }
    }
    for (const channel of this.placed) if (!mine.has(channel)) channel.setClips?.(undefined);
    this.placed.clear();
    for (const [channel, events] of mine) {
      this.placed.add(channel);
      // A la vez, primero lo que calla.
      events.sort((a, b) => a[0] - b[0] || Number(b[1] < 0) - Number(a[1] < 0));
      channel.setClips?.({ length: ENDLESS, offset: 0, events: packClips(events), resume: packClips([]) });
    }
  }
  /** Volumen y fundidos de un clip que empieza a sonar en ese paso, como los quiere `ClipSequence`. Sin nada de eso, nada. */
  private envelopeOf(c: AudioClip, from: number): number[] {
    const [fadeIn, fadeOut] = this.fades(c);
    if (c.gain === undefined && fadeIn === 0 && fadeOut === 0) return [];
    const end = c.start + this.clipLength(c);
    return [c.gain ?? 1, this.seconds(c.start, c.start + fadeIn), this.seconds(end - fadeOut, end), this.seconds(c.start, from), this.seconds(c.start, end)];
  }
  private stepsIn(seconds: number, from: number): number {
    return stepAfter(this.tempoMap, secondsUntil(this.tempoMap, from) + seconds) - from;
  }

  /** Si lo que suena es el patrón elegido. */
  private get inPattern(): boolean { return this.mode === 'pattern' && !this.live; }
  /** Lo que dura la vuelta que se manda, y dónde empieza. */
  private get lap(): number { return this.loops && !this.live ? this.length : ENDLESS; }
  private get base(): number { return this.live ? 0 : this.from; }

  /** `notes`, si también hay que volver a calcular las notas y los clips de audio, o solo los mandos. */
  private compile(resume: Resume = 'keep', notes = true): void {
    const { offset } = this;
    const heard = this.heardClips();
    const clips = heard.filter(ofPattern).flatMap((c) => this.turnsOf(c));
    const whole = this.movesOf(clips);
    this.tempo = whole.get(mainTarget('tempo')) ?? [];
    const moves = this.mode === 'pattern' || this.live ? whole : inLoop(whole, this.from, this.length);
    if (notes) {
      this.compileNotes(clips, moves);
      this.compileClips(heard, resume);
    }
    this.onAutomation(moves, this.lap, offset + this.base);
  }

  /** Dónde empieza cada nota, en orden, por lista de notas. Se rehace al cambiar algo. */
  private readonly onsets = new Map<readonly PatternNote[], number[]>();
  /** Si en el patrón empieza algo entre esos dos pasos suyos. */
  strikes(pattern: Pattern, from: number, to: number, heard: (channel: Player) => boolean = () => true): boolean {
    for (const [channel, notes] of pattern.notes) {
      if (notes.length === 0 || !heard(channel)) continue;
      let starts = this.onsets.get(notes);
      if (!starts) this.onsets.set(notes, starts = notes.map((n) => n.start).sort((a, b) => a - b));
      let [low, high] = [0, starts.length];
      while (low < high) {
        const half = (low + high) >> 1;
        if (starts[half] < from) low = half + 1;
        else high = half;
      }
      if (starts[low] < to) return true;
    }
    return false;
  }
  /** Los clips que suenan en los que empieza algo entre esos dos pasos de la canción. Los de audio, mientras duran, cada tiempo. */
  struck(from: number, to: number, heard: (channel: Player) => boolean = () => true): Clip[] {
    return this.clips.filter((c) => {
      if (c.muted || c.start >= to || this.mutedTracks.has(c.track) || c.start + this.clipLength(c) <= from) return false;
      if (c.audio) return heard(c.audio) && (c.start >= from || Math.ceil(from / BEAT) * BEAT < to);
      return this.turnsOf(c).some((x) => {
        const by = (x.offset ?? 0) - x.start;
        return x.start < to && x.start + x.length > from && this.strikes(c.pattern, Math.max(from, x.start) + by, Math.min(to, x.start + x.length) + by, heard);
      });
    });
  }

  private compileNotes(clips: (PatternClip & { length: number })[], moves: Lanes): void {
    this.onsets.clear();
    const { offset, base: from, lap: loop } = this;
    const span = this.live ? ENDLESS : this.length;
    // Lo que se retrasa hasta pasar del final de la canción se pierde: por el principio sonaría suelto, ya en la primera vuelta.
    const around = this.inPattern || this.looping || !this.useLoop ? loop : Infinity;
    const patternSteps = this.patternLength(this.current);
    const { channels: own } = splitLanes(moves);
    const swings = moves.get(mainTarget('swing'));
    for (const channel of this.channels) {
      channel.length = patternSteps;
      const events: NoteEvent[] = [];
      // Solo las escritas en el otro, no las que él reciba: así dos que se escuchan no dan vueltas.
      const other = channel.receives === undefined ? undefined : [...this.channels].find((c) => c.id === channel.receives && c !== channel);
      const heard = other ? [channel, other] : [channel];
      if (this.only && channel !== this.only) {
        // Callado mientras se graba otro.
      } else if (this.inPattern) {
        // Con la duración fijada, lo que se sale no suena.
        const fixed = this.current.length !== undefined;
        for (const n of heard.flatMap((c) => c.notes)) {
          if (!fixed) events.push(noteEvent(n));
          else if (n.start < patternSteps) events.push({ ...noteEvent(n), length: n.length && Math.min(n.length, patternSteps - n.start) });
        }
      } else {
        for (const c of clips) {
          const skip = c.offset ?? 0;
          for (const n of heard.flatMap((x) => c.pattern.notes.get(x) ?? [])) {
            // Lo que empieza fuera del clip no suena, y lo que se sale se corta.
            const at = n.start - skip;
            if (at < 0 || at >= c.length) continue;
            // Con un bucle, solo lo de dentro, contado desde su principio.
            const start = c.start + at - from;
            if (start < 0 || start >= span) continue;
            const e = noteEvent(n);
            e.start = start;
            e.length = Math.min(n.length, c.length - at, span - start);
            events.push(e);
          }
        }
      }
      const mine = channel.id === undefined ? undefined : own.get(channel.id);
      const played = noteFxEvents(events, channel.noteFx ?? NO_NOTE_FX, around, mine);
      const words = [''];
      const packed = pack(timeEvents(played, channel.time ?? STRAIGHT, this.swung, around, mine, swings).filter((e) => e.start < loop), words);
      channel.setSequence({ events: packed, ...(words.length > 1 && { words }), length: loop, offset: offset + from, seed: channel.id ?? 0 });
    }
  }
}
