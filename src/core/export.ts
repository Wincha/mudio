import type { Precision } from './precision.ts';
import type { Master } from '../engines/audio-system.ts';
import { Link } from '../engines/link.ts';
import { NativeRender } from '../engines/native-render.ts';
import { createMaster } from '../engines/worklet.ts';
import { atFraction, mainTarget, parseTarget, splitLanes, type Lanes, type Point } from './automation.ts';
import { Channel, type ChannelSettings } from './channel.ts';
import { bankSeconds } from './multi.ts';
import { EFFECTS, impulseTime, paramsOf, toDsp, type Effect } from './effects.ts';
import { gainOf, MASTER, Mixer } from './mixer.ts';
import { MAX_STEPS, STEPS, type PatternNote } from './notes.ts';
import { shiftLyrics } from './lyrics.ts';
import { packArrangement, restoreSong, settingsOf, type ProjectState } from './project-state.ts';
import { defaultSampleFx } from './sample-fx.ts';
import { ratioOf } from './stretch.ts';
import { renderSample } from './sample-renderer.ts';
import { Song, type ChannelTime, type Player } from './song.ts';
import { NO_CLIPS, type ClipSequence } from './audio-clip.ts';
import type { NoteFx } from './note-fx.ts';
import { inSeconds } from './envelope.ts';
import { deepest } from './sampler-shape.ts';
import { plugins, type PluginState } from './plugins.ts';
import { shell } from './shell.ts';
import { SYNTHS, synthSeconds } from './synth.ts';
import { eventsIn, STRIDE, type Segment, type Sequence } from './step-sequencer.ts';
import { bpmOf, secondsUntil, stepAfter, stepSecondsOf, tempoAt, tempoSegments, type TempoMap } from './tempo.ts';
import { clickTrack, type ClickTrack } from './click-track.ts';
import { loopRegion } from './markers.ts';
import type { SampleData } from './types.ts';
import type { LoopPoints } from './wav.ts';
import type { VisualState } from './visual.ts';
import type { SungNote } from './singer.ts';

export const ENDINGS = ['tail', 'cut', 'loop', 'intro'] as const;
/**
 * Qué pasa con lo que aún suena al llegar al final: dejarlo acabar, cortarlo, o que siga al
 * principio, para que el archivo se pueda repetir sin que se note. Con `intro`, solo se repite desde el marcador de
 * bucle de la canción, y el archivo dice desde dónde.
 */
export type Ending = (typeof ENDINGS)[number];

/** Cómo seguir y cancelar un cálculo. */
export type Watch = Pick<RenderOptions, 'signal' | 'progress' | 'precision'>;
export interface RenderOptions {
  /** Lo más alto que ha llegado a la salida, antes de su limitador: por encima de 1, ha tenido que bajarlo. */
  onPeak?: (peak: number) => void;
  /** El patrón de ese identificador; sin él, la canción entera. */
  pattern?: number;
  ending: Ending;
  sampleRate: number;
  /** Cómo se leen los samples. Sin ella, como al componer. */
  precision?: Precision;
  /** De 0 a 1. */
  progress?(done: number): void;
  signal?: AbortSignal;
  /** Solo lo que sale por esa pista del mixer: para sacar las pistas sueltas. Las demás suenan sin que se oigan, por si las escucha. */
  solo?: number;
  /** Muestras que tiene que durar. Las pistas sueltas, todas las de la mezcla: si no, no cuadran al juntarlas. */
  length?: number;
  /** Por dónde se repite, con `intro`: las pistas sueltas, por donde la mezcla. */
  loop?: LoopPoints;
  /** Para el vídeo: lo que pintan los canales de vídeo y cuándo, antes de calcular el audio. */
  plan?(plan: VideoPlan): void;
}

/** Lo que necesita el vídeo de lo exportado: las capas, en el orden del rack, y los tramos del tempo. */
export interface VideoPlan {
  layers: { visual: VisualState; sequence: Sequence; clips: ClipSequence }[];
  /** Segundos desde el principio de la vuelta hasta ese paso. */
  seconds(step: number): number;
  segments: Segment[];
  /** Pasos que dura una vuelta de la canción o del patrón. */
  length: number;
  /** Segundos del cálculo donde empieza lo que se devuelve (en bucle, no es el principio). */
  start: number;
}

/** Las pistas que salen sueltas: las que reciben un canal que suena y las que reciben de ellas. Sin la general. */
export function stemTracks({ channels, mixer }: Pick<ProjectState, 'channels' | 'mixer'>): number[] {
  const sends = new Map(mixer.map((t) => [t.track, t.sends.map((s) => s.track)]));
  const found = new Set<number>();
  const visit = (track: number) => {
    if (track === MASTER || found.has(track)) return;
    found.add(track);
    for (const to of sends.get(track) ?? []) visit(to);
  };
  for (const c of channels) if (!c.muted && !c.visual) visit(c.mixerTrack);
  return [...found].sort((a, b) => a - b);
}

/** Lo que baja lo demás en una pista de ensayo: 12 dB. */
const BEHIND = 10 ** (-12 / 20);
/** Una pista de ensayo: esa pista como suena en la mezcla, y lo demás detrás. No puede pasarse del techo si ellas no se pasan. */
export const rehearse = (stem: SampleData, mix: SampleData): SampleData => ({
  ...mix, channels: mix.channels.map((all, side) => all.map((x, i) => x * BEHIND + (stem.channels[side][i] ?? 0) * (1 - BEHIND))),
});

/** Los plugins que se oirían en ese proyecto. */
export const pluginsIn = ({ channels, mixer }: Pick<ProjectState, 'channels' | 'mixer'>): PluginState[] => [
  ...channels.flatMap((c) => (c.synth?.plugin && !c.muted ? [c.synth.plugin] : [])),
  ...mixer.flatMap((t) => t.effects.flatMap((e) => (e.plugin && e.on ? [e.plugin] : []))),
];

/** Por debajo se da por silencio: -100 dB. */
const SILENCE = 1e-5;
/** Lo que pueden diferir dos vueltas sin que se oiga: 80 dB por debajo. */
const SAME = 1e-4;
export const isSilent = (x: Float32Array): boolean => x.every((v) => Math.abs(v) < SILENCE);
/** Lo más que se espera a que acabe lo que suena, en segundos. */
const LONGEST_TAIL = 120;
/** Lo más que pueden retrasarla los efectos. */
const LATEST = 0.25;

/** Segundos que un efecto puede seguir sonando después de callarse lo que entra. */
function tailOf(e: Effect, bpm: number): number {
  if (!e.on) return 0;
  const p = toDsp(e, bpm);
  // Con la duración de la reverb se bajan 60 dB; aquí hacen falta 100.
  if (EFFECTS[e.id].kind === EFFECTS.reverb.kind) {
    const [, seconds, predelay, , , back, gate] = p;
    return predelay + back + (gate > 0 ? Math.min(seconds * 1.7, gate + 0.1) : seconds * 1.7);
  }
  // No se sabe: lo que dejaría sonar un delay o una reverb suyos.
  if (e.id === 'plugin') return 10;
  if (e.id === 'convolver') return impulseTime(e) + (e.params.predelay ?? 0);
  if (EFFECTS[e.id].kind === EFFECTS.delay.kind) return (p[5] >= 0.5 ? p[6] : p[0]) * (2 + Math.log(SILENCE) / Math.log(Math.min(0.99, Math.max(0.01, p[1]))));
  return 0;
}

/** Segundos que puede seguir sonando el mezclador, por el camino más largo que haya hasta la salida. */
export function mixerTail({ mixer, bpm }: Pick<ProjectState, 'mixer' | 'bpm'>): number {
  const known = new Map<number, number>();
  const from = (track: number): number => {
    const before = known.get(track);
    if (before !== undefined) return before;
    const t = mixer.find((x) => x.track === track);
    const next = t ? t.sends.map((s) => s.track) : track === MASTER ? [] : [MASTER];
    const seconds = (t?.effects.reduce((sum, e) => sum + tailOf(e, bpm), 0) ?? 0) + Math.max(0, ...next.map(from));
    known.set(track, seconds);
    return seconds;
  };
  return Math.max(from(MASTER), ...mixer.map((t) => from(t.track)));
}

/** Lo que va a tocar un canal, sin el canal. */
class Part implements Player {
  id?: number;
  notes: PatternNote[] = [];
  length = STEPS;
  sequence!: Sequence;
  time?: ChannelTime;
  noteFx?: NoteFx;
  receives?: number;
  clipSeconds = 0;
  clipStretch = 1;
  clips = NO_CLIPS;
  onNotesChange = () => {};
  showNotes(notes: PatternNote[]): void { this.notes = notes; }
  setSequence(sequence: Sequence): void { this.sequence = sequence; }
  setClips(clips: ClipSequence | undefined): void { this.clips = clips ?? NO_CLIPS; }
}

type Moves = ReadonlyMap<string, readonly Point[]>;
const highest = (points: readonly Point[]) => points.reduce((m, [, value]) => Math.max(m, value), 0);

/** Los ajustes de un canal con los que más dura lo que toca, contando lo que se muevan solos. */
function longestSettings(settings: ChannelSettings, moves: Moves): ChannelSettings {
  const { synth, params, pitch, pitchRange } = settings;
  const bend = Math.min(0, ...(moves.get('pitch') ?? []).map(([, value]) => value * 2 - 1 - pitch)) * pitchRange;
  const higher = synth && Object.fromEntries(SYNTHS[synth.id].params.flatMap((p) => {
    const points = moves.get(`synth.${p.id}`);
    return points ? [[p.id, Math.max(synth.params[p.id], atFraction(p, highest(points)))]] : [];
  }));
  const down = synth ? 0 : deepest(params.shape, (id, p) => (moves.get(`sampler.${id}`) ?? []).map(([, value]) => atFraction(p, value)));
  return { ...settings, params: { ...params, tune: params.tune + bend - down }, ...(synth && { synth: { id: synth.id, params: { ...synth.params, ...higher } } }) };
}

/** El mezclador con los ajustes que más lo dejan sonar. */
function longestMixer(state: Pick<ProjectState, 'mixer' | 'bpm'>, lanes: Lanes): Pick<ProjectState, 'mixer' | 'bpm'> {
  const mixer = structuredClone(state.mixer);
  for (const [id, points] of lanes) {
    const target = parseTarget(id);
    if (!target || !('track' in target)) continue;
    const effect = mixer.find((x) => x.track === target.track)?.effects.find((e) => e.slot === target.slot);
    const p = effect && paramsOf(effect.id).find((x) => x.id === target.param);
    if (effect && p) effect.params[p.id] = Math.max(effect.params[p.id] ?? p.reset, atFraction(p, highest(points)));
  }
  return { ...state, mixer };
}

/** Segundos que puede durar la nota más larga. */
function longestVoice({ events }: Sequence, { params, synth, stretch }: ChannelSettings, sample: SampleData, step: number, bpm: number): number {
  let longest = 0;
  for (let i = 0; i < events.length; i += STRIDE) longest = Math.max(longest, events[i + 1] || 1);
  let lowest = Infinity;
  for (let i = 0; i < events.length; i += STRIDE) lowest = Math.min(lowest, events[i + 2]);
  if (synth?.id === 'multi' && sample.bank) return bankSeconds(sample.bank, synth.params, longest * step, lowest, params.tune + 60 - params.root);
  if (synth) return synthSeconds(synth, longest * step);
  // Solo clips de audio, que caben en la canción: queda, si acaso, lo que tarda en soltarse la envolvente.
  if (lowest === Infinity) return params.envelopeOn ? inSeconds(params.envelope, step).release : 0;
  const whole = (sample.channels[0].length / sample.sampleRate) * ratioOf(stretch, bpm) * 2 ** ((params.root - params.tune - lowest) / 12);
  if (params.loop === 'off') return whole;
  // Da vueltas mientras dura la tecla. Después sale, quizá volviendo antes al inicio, o se apaga con la envolvente.
  return longest * step + (params.envelopeOn ? inSeconds(params.envelope, step).release : whole * 2);
}

/** Segundos de una vuelta de ese patrón o de la canción. */
export function lapSeconds(state: ProjectState, pattern?: number): number {
  const { song, moves } = arrange(state, pattern, true);
  return secondsUntil(tempoMap(state, moves), song.length);
}

/** La claqueta de la canción o de un patrón, con su compás de entrada. */
export function clicksOf(state: ProjectState, pattern?: number): ClickTrack {
  const { song, moves } = arrange(state, pattern, false);
  const map = tempoMap(state, moves);
  return clickTrack(pattern === undefined ? state.markers ?? [] : [], song.length, (step) => secondsUntil(map, step), stepSecondsOf(tempoAt(map, 0)));
}

/** El tempo de la canción con sus cambios. */
const tempoMap = ({ bpm }: ProjectState, { lanes, length }: { lanes: Lanes; length: number }): TempoMap =>
  ({ bpm, points: lanes.get(mainTarget('tempo')) ?? [], length, offset: 0 });
/** Lo más que dura un paso, con el tempo más lento. */
const slowest = (map: TempoMap) => Math.max(stepSecondsOf(map.bpm), ...map.points.map(([, v]) => stepSecondsOf(Math.round(bpmOf(v)))));
/** Todos los tramos del tempo hasta ese segundo, desde el principio. */
function timeline(map: TempoMap, seconds: number): Segment[] {
  const first: Segment = { time: 0, step: 0, stepSeconds: stepSecondsOf(tempoAt(map, 0)) };
  return [first, ...tempoSegments(map, first, 1, { time: seconds }).segments];
}

/** A lo que se baja un canal para pasarlo a audio: así ni el limitador lo toca. Después se sube lo mismo. */
const HEADROOM = 0.3;

/**
 * Lo que suena de un canal en la canción (o en un patrón), solo y sin pasar por el mixer: con sus notas, sus mandos y
 * sus ajustes. Va del tiempo en el que empieza a sonar (`step`) al final de su cola. Si no suena, nada.
 */
export async function freezeChannel(
  state: ProjectState, id: number, sampleOf: (id: string) => Promise<SampleData>, sampleRate: number, pattern?: number, watch?: Watch,
): Promise<{ sample: SampleData; step: number } | undefined> {
  const only = (lanes: Record<string, number[]> = {}) => Object.fromEntries(Object.entries(lanes).filter(([key]) => {
    const target = parseTarget(key);
    if (!target || 'track' in target) return false;
    return 'main' in target ? target.param !== 'volume' : target.channel === id && target.param !== 'muted';
  }));
  // Los demás siguen, callados: la canción dura lo mismo.
  const alone: ProjectState = {
    ...state, volume: 1, lanes: only(state.lanes), patterns: state.patterns.map((p) => ({ ...p, lanes: only(p.lanes), curve: p.curve && Object.keys(only({ [p.curve.target]: [] })).length > 0 ? p.curve : undefined })),
    channels: state.channels.map((c) => ({ ...c, mixerTrack: 1, muted: c.id !== id })),
    mixer: [{ track: 1, name: '', volume: HEADROOM, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: MASTER, level: 1 }], effects: [] }],
  };
  return frozen(alone, sampleOf, sampleRate, pattern, watch);
}

/**
 * Lo mismo, de una pista del mixer: todos sus canales, con los efectos, el fader y los mandos de la pista, y sin nada de
 * por dónde pasa después. Lo que le llega de otras pistas no entra: sigue llegando.
 */
export async function freezeTrack(
  state: ProjectState, track: number, sampleOf: (id: string) => Promise<SampleData>, sampleRate: number, pattern?: number, watch?: Watch,
): Promise<{ sample: SampleData; step: number } | undefined> {
  const plain = { name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [], effects: [] };
  const keep = (key: string) => {
    const target = parseTarget(key);
    return target !== undefined && !('main' in target && target.param === 'volume') && !('track' in target && target.track === MASTER);
  };
  const only = (lanes: Record<string, number[]> = {}) => Object.fromEntries(Object.entries(lanes).filter(([key]) => keep(key)));
  const mixer = state.mixer.some((m) => m.track === track) ? state.mixer : [...state.mixer, { ...plain, track }];
  const tracks = new Set(state.channels.map((c) => c.mixerTrack));
  return frozen({
    ...state, volume: 1, lanes: only(state.lanes), patterns: state.patterns.map((p) => ({ ...p, lanes: only(p.lanes), curve: p.curve && keep(p.curve.target) ? p.curve : undefined })),
    // Los de la general sonarían encima.
    channels: state.channels.map((c) => (c.mixerTrack === MASTER ? { ...c, muted: true } : c)),
    mixer: [
      { ...plain, track: MASTER, volume: HEADROOM },
      // Las demás suenan sin salir a ningún sitio: puede que un compresor de esta las escuche.
      ...[...tracks].filter((t) => t !== MASTER && !mixer.some((m) => m.track === t)).map((t) => ({ ...plain, track: t })),
      ...mixer.filter((m) => m.track !== MASTER).map((m) => ({ ...m, sends: m.track === track ? [{ track: MASTER, level: 1 }] : [] })),
    ],
  }, sampleOf, sampleRate, pattern, watch);
}

/**
 * Unas notas a la vez, tocadas por el único canal de ese proyecto, tal como suenan: con sus ajustes y, con `effects`, por sus pistas
 * del mixer. Si no suena, nada.
 */
export async function renderNote(
  alone: ProjectState, { notes, seconds, effects = true }: { notes: readonly number[]; seconds: number; effects?: boolean },
  sampleOf: (id: string) => Promise<SampleData>, sampleRate: number, watch?: Watch,
): Promise<SampleData | undefined> {
  const plain = { name: '', volume: 1, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [], effects: [] };
  const [channel] = alone.channels;
  const steps = Math.min(MAX_STEPS, seconds / stepSecondsOf(alone.bpm));
  const made = await frozen({
    ...alone, volume: 1, channels: [effects ? channel : { ...channel, mixerTrack: 1 }],
    patterns: [{ id: 1, name: '', notes: { [channel.id]: notes.map((note) => [0, steps, note, 0, 1, 0]) }, length: Math.min(MAX_STEPS, Math.ceil(steps / STEPS) * STEPS) }],
    mixer: effects ? [{ ...plain, track: MASTER, volume: HEADROOM }, ...alone.mixer.filter((m) => m.track !== MASTER)]
      : [{ ...plain, track: 1, volume: HEADROOM, sends: [{ track: MASTER, level: 1 }] }],
  }, sampleOf, sampleRate, 1, watch);
  return made?.sample;
}

/**
 * Las notas de un canal, en segundos desde `step`, para cantarlas fuera del motor: ya con su tiempo, su swing y sus efectos de
 * nota, en toda la canción o en el patrón. Las que solo deslizan, no. `step`, a tiempo y con sitio para la primera consonante.
 */
export function sungNotes(state: ProjectState, id: number, pattern?: number): { notes: SungNote[]; step: number } | undefined {
  const { song, parts, moves } = arrange(state, pattern, false);
  const map = tempoMap(state, moves);
  const { sequence } = parts[state.channels.findIndex((c) => c.id === id)];
  const found: { at: number; to: number; note: number; gain: number; text?: string }[] = [];
  eventsIn(sequence, 0, song.length, (at, i) => {
    const e = sequence.events;
    if (e[i + 7] !== 1) found.push({ at, to: at + e[i + 1], note: e[i + 2], gain: e[i + 3], text: sequence.words?.[e[i + 6]] || undefined });
  });
  if (found.length === 0) return undefined;
  const lead = secondsUntil(map, found[0].at) - LEAD;
  const step = Math.max(0, Math.floor(stepAfter(map, Math.max(0, lead)) / 4) * 4);
  const from = secondsUntil(map, step);
  return {
    step,
    notes: found.map(({ at, to, ...n }) => ({ ...n, start: secondsUntil(map, at) - from, length: secondsUntil(map, to) - secondsUntil(map, at) })),
  };
}
/** Lo que ocupan, como mucho, las consonantes de delante de una nota, en segundos. */
const LEAD = 0.35;

/** Lo calcula, lo devuelve a su volumen y quita el silencio de delante y de detrás. */
async function frozen(
  alone: ProjectState, sampleOf: (id: string) => Promise<SampleData>, sampleRate: number, pattern?: number, watch?: Watch,
): Promise<{ sample: SampleData; step: number } | undefined> {
  const { channels: sides } = await renderProject(alone, sampleOf, { pattern, ending: 'tail', sampleRate, ...watch });
  const [first, last] = [
    Math.min(...sides.map((x) => { const i = x.findIndex((v) => Math.abs(v) > SILENCE); return i < 0 ? Infinity : i; })),
    Math.max(...sides.map((x) => x.findLastIndex((v) => Math.abs(v) > SILENCE))),
  ];
  if (last < 0) return undefined;
  const map = tempoMap(alone, arrange(alone, pattern, false).moves);
  const step = Math.floor((stepAfter(map, first / sampleRate) + 1e-3) / 4) * 4;
  const from = Math.round(secondsUntil(map, step) * sampleRate);
  const up = 1 / gainOf(HEADROOM);
  const cut = sides.map((x) => x.slice(from, last + 1).map((v) => v * up));
  // Con los dos lados iguales, basta uno.
  const channels = cut[0].every((v, i) => v === cut[1][i]) ? [cut[0]] : cut;
  return { sample: { sampleRate, channels }, step };
}

/** La canción (o un patrón) compilada: lo que va a tocar cada canal, ya con su swing, su arpegio y su eco. */
export function arrange(state: ProjectState, pattern: number | undefined, loops: boolean) {
  const song = new Song();
  let moves: { lanes: Lanes; length: number } = { lanes: new Map(), length: STEPS };
  song.onAutomation = (lanes, length) => { moves = { lanes, length }; };
  const parts = state.channels.map(() => new Part());
  parts.forEach((part, i) => {
    part.id = state.channels[i].id;
    part.time = state.channels[i].time;
    part.noteFx = state.channels[i].noteFx;
    part.receives = state.channels[i].receives;
    part.clipStretch = ratioOf(state.channels[i].stretch, state.bpm);
    part.clipSeconds = state.clips.flatMap((c) => (c.audio === part.id && c.audio !== undefined ? [c.seconds] : [])).at(0) ?? 0;
  });
  for (const part of parts) song.addChannel(part);
  restoreSong(song, state, parts, pattern ?? state.patterns[0].id);
  song.mode = pattern === undefined ? 'song' : 'pattern';
  song.loops = loops;
  // Se exporta la canción entera, aunque tenga un bucle.
  song.useLoop = false;
  song.exact = state.exact;
  song.rewind();
  return { song, parts, moves };
}

/** La parte de la canción que se repite tras la intro, en pasos: la de su primer bucle. Nada si no hay, o si empieza con ella. */
export function introLoop(state: ProjectState): [from: number, to: number] | undefined {
  const { song } = arrange(state, undefined, false);
  const region = loopRegion(song.markers, 0, song.length);
  return region && region[0] > 0 && region[1] > region[0] ? region : undefined;
}

/** Acaba donde el bucle, y lo repite hasta que pasen esos segundos: así el final lleva encima lo mismo que cada vuelta. */
function unroll(state: ProjectState, [from, to]: [number, number], seconds: number): ProjectState {
  const { song, moves } = arrange(state, undefined, false);
  const map = tempoMap(state, moves);
  const laps = Math.ceil(seconds / (secondsUntil(map, to) - secondsUntil(map, from)));
  song.removeTime(to, 1e6);
  // Cada vez se copia todo lo repetido: con bucles cortos, serían muchas.
  let end = to;
  for (let done = 1; done < laps + 1; done *= 2) {
    song.duplicateTime(from, end);
    end += end - from;
  }
  return { ...state, ...packArrangement(song.arrangement), exact: end };
}

/** El proyecto con solo ese tramo de la canción, que pasa a empezar en cero: para exportarlo como si no hubiera más. */
export function cropProject(state: ProjectState, from: number, to: number): ProjectState {
  const { song } = arrange(state, undefined, false);
  song.removeTime(to, 1e6);
  if (from > 0) song.removeTime(0, from);
  const { markers: _, ...rest } = state;
  return {
    ...rest, ...packArrangement(song.arrangement), exact: to - from,
    ...(state.lyrics && { lyrics: from > 0 ? shiftLyrics(state.lyrics, 0, -from) : state.lyrics }),
  };
}

/** Quien calcula: el motor sin nada puesto, y `run`, que da los dos lados. `stop` lo deja sin nada que hacer. */
interface Renderer { master: Master; run(stop: () => void): Promise<Float32Array[]> }

/** El motor de la página, con el contexto sin conexión de ese marco. */
const inPage = (Context: typeof OfflineAudioContext, signal?: AbortSignal) => async (frames: number, rate: number): Promise<Renderer> => {
  const ctx = new Context(2, frames, rate);
  return {
    master: await createMaster(ctx),
    async run(stop) {
      // Un contexto sin conexión no se puede parar: se deja sin canales, y lo que queda es silencio y acaba enseguida.
      const stopped = new Promise<never>((_, reject) => {
        signal?.addEventListener('abort', () => {
          stop();
          reject(signal.reason);
        });
      });
      const buffer = await Promise.race([ctx.startRendering(), stopped]);
      return [0, 1].map((c) => buffer.getChannelData(c));
    },
  };
};

/**
 * Calcula el audio del proyecto con el mismo motor con el que suena, tan deprisa como se pueda.
 * Si se cancela, rechaza con `AbortError`.
 */
export async function renderProject(state: ProjectState, sampleOf: (id: string) => Promise<SampleData>, options: RenderOptions): Promise<Rendered> {
  // Los plugins solo suenan en la aplicación: con alguno, lo calcula su motor.
  const { ready } = plugins.split(pluginsIn(state));
  if (ready.length > 0) {
    return render(state, sampleOf, options, async (frames, rate) => {
      const native = new NativeRender(shell!, rate, ready);
      return { master: { link: new Link(native.port), context: { sampleRate: rate } }, run: () => native.run(frames, options) };
    });
  }
  // El navegador no suelta un contexto sin conexión, ni su hilo, hasta mucho después de acabar, y cada uno reserva sitio para
  // la memoria del motor: a partir de unos cien se cuelga, y las pistas sueltas son uno por pista. En un marco propio, se va con él.
  const frame = document.createElement('iframe');
  frame.hidden = true;
  document.body.append(frame);
  // Abrir su documento le da la dirección de esta página. Con la que trae, en blanco, Safari no le deja cargar el motor.
  frame.contentDocument!.open();
  frame.contentDocument!.close();
  try {
    return await render(state, sampleOf, options, inPage((frame.contentWindow as unknown as typeof globalThis).OfflineAudioContext, options.signal));
  } finally {
    frame.remove();
  }
}

/** Lo calculado y, si está hecho para repetirse, por dónde. */
export type Rendered = SampleData & { loop?: LoopPoints };

async function render(
  whole: ProjectState, sampleOf: (id: string) => Promise<SampleData>, { pattern, ending, sampleRate, progress, signal, solo, length, plan, onPeak, precision, loop }: RenderOptions,
  open: (frames: number, rate: number) => Promise<Renderer>,
): Promise<Rendered> {
  const region = ending === 'intro' && pattern === undefined ? introLoop(whole) : undefined;
  if (ending === 'intro' && !region) ending = 'loop';
  const state = region ? unroll(whole, region, LONGEST_TAIL) : whole;
  const { song, parts, moves } = arrange(state, pattern, ending === 'loop');
  const split = splitLanes(moves.lanes);
  const map = tempoMap(state, moves);
  const lap = secondsUntil(map, song.length);

  // Los que no tocan nada no se montan. Los samples salen ya con sus efectos, para saber cuánto duran.
  const playing = await Promise.all(state.channels.flatMap((c, i) => {
    const { sequence, clips } = parts[i];
    const own: Moves = split.channels.get(c.id) ?? new Map();
    if ((c.muted && !own.has('muted')) || c.visual || sequence.events.length + clips.events.length === 0) return [];
    const load = async () => ({ id: c.id, settings: { ...settingsOf(c), fx: defaultSampleFx(), tuned: undefined }, sequence, clips, own, sample: await renderSample(await sampleOf(c.sample), c.fx, c.tuned) });
    return [load()];
  }));
  signal?.throwIfAborted();

  const tail = Math.min(LONGEST_TAIL, 0.1
    + Math.max(0, ...playing.map(({ sequence, settings, own, sample }) => longestVoice(sequence, longestSettings(settings, own), sample, slowest(map), state.bpm)))
    + mixerTail(longestMixer(state, split.mixer)));
  // En bucle se dan vueltas hasta que el principio ya lleva encima todo lo que queda del final, y se coge la última.
  const before = ending === 'loop' ? Math.ceil(tail / lap) : 0;
  const frame = (seconds: number) => Math.round(seconds * sampleRate);
  // Con intro, la vuelta entra otra vez hasta que del principio ya no quede nada: a partir de ahí, todas son iguales.
  const again = region && region.map((step) => frame(secondsUntil(map, step)));
  const [from, to] = again ? [0, again[1] + frame(tail)] : [frame(before * lap), frame((before + 1) * lap)];
  // Con algún efecto que retrase, la canción sale entera un poco más tarde: cuánto se sabe con el mixer montado.
  const total = (ending === 'tail' ? to + frame(tail) : to) + frame(LATEST);

  const segments = timeline(map, total / sampleRate);
  plan?.({
    layers: state.channels.flatMap((c, i) => (c.visual && !c.muted ? [{ visual: c.visual, sequence: parts[i].sequence, clips: parts[i].clips }] : [])),
    seconds: (step) => secondsUntil(map, step),
    segments, length: song.length, start: from / sampleRate,
  });
  const { master, run } = await open(total, sampleRate);
  const mixer = new Mixer(master);
  mixer.bpm = state.bpm;
  mixer.samples = sampleOf;
  if (precision) mixer.precision = precision;
  mixer.restore(state.mixer);
  if (solo !== undefined) mixer.isolate(solo);
  mixer.volume = state.volume;
  mixer.setAutomation(split.mixer, moves.length, 0);
  for (const s of segments) mixer.follow(s);
  if (progress) mixer.onLevels(([time]) => progress(Math.min(1, time * sampleRate / total)));
  let peak = 0;
  if (onPeak) mixer.onLevels(([, l, r]) => { peak = Math.max(peak, l, r); });
  const channels = await Promise.all(playing.map(async ({ id, settings, sequence, clips, own, sample }) => {
    const channel = await Channel.create({ currentTime: 0 }, settings.name, sample, master, { stretch: settings.stretch, tempo: state.bpm });
    channel.id = id;
    channel.mainPitch = state.pitch;
    channel.restore(settings);
    channel.setSequence(sequence);
    if (clips.events.length > 0) channel.setClips(clips);
    channel.setAutomation(own, moves.length, 0);
    for (const s of segments) channel.follow(s);
    await channel.flush();
    return channel;
  }));
  // Con los canales ya puestos: reparte entre ellos.
  mixer.onFollows = (own) => channels.forEach((c) => c.setFollows(own.get(c.id) ?? []));
  mixer.follows = state.follows ?? [];
  for (const c of channels) await c.flush();
  await mixer.settled();
  await mixer.flush();
  signal?.throwIfAborted();

  const sides = await run(() => channels.forEach((c) => c.dispose()));
  const late = Math.min(mixer.latency, frame(LATEST));
  let end = to + late;
  if (length !== undefined) end = Math.min(total, from + late + length);
  else if (ending === 'tail') {
    for (const x of sides) {
      let last = total - 1;
      while (last >= end && Math.abs(x[last]) < SILENCE) last--;
      end = Math.max(end, last + 1);
    }
  }
  if (onPeak) {
    // Los últimos avisos del hilo de audio pueden llegar detrás del final.
    await new Promise((done) => setTimeout(done));
    onPeak(peak);
  }
  // Copiado: lo del marco se va con él.
  const cut = (until: number, points?: LoopPoints) => ({ sampleRate, channels: sides.map((x) => new Float32Array(x.subarray(from + late, until))), ...(points && { loop: points }) });
  if (ending === 'loop') return cut(end, { start: 0, end: end - from - late });
  if (!again) return cut(end);
  if (loop) return cut(Math.min(total, loop.end + late), loop);
  // Lo calculado es a lo más: la vuelta empieza en cuanto las dos veces suena lo mismo.
  const each = again[1] - again[0];
  const settled = Math.max(...sides.map((x) => {
    let i = frame(tail) - 1;
    while (i >= 0 && Math.abs(x[again[0] + late + i] - x[again[1] + late + i]) < SAME) i--;
    return i + 1;
  }));
  const start = again[0] + settled;
  return cut(start + each + late, { start, end: start + each });
}
