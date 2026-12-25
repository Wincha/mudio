/**
 * Lo que hace cada herramienta de `mcp/tools.ts`, sobre los datos del proyecto. Lo que cambia
 * devuelve otro estado, que la aplicación aplica como un paso del historial; lo que tiene que hacer
 * la aplicación (tocar, parar…) va en `action`.
 *
 * Los mensajes de error son para el asistente de IA y van en inglés, como las herramientas.
 */
import { DEFAULT_VELOCITY, MAX_STEPS, patternLength, STEP_NOTE } from './notes.ts';
import { defaultProject, GATE_MAX, GATE_MIN, INFO_FIELDS, packNote, readProject, unpackNote, type ChannelState, type ClipState, type PackedNote, type ProjectInfo, type ProjectState } from './project-state.ts';
import { EMPTY } from './sample-library.ts';
import { TRACKS } from './mixer.ts';
import { parseChord } from './chords.ts';
import type { Marker } from './markers.ts';
import { channelTarget, MAIN_PARAMS, mainTarget } from './automation.ts';
import { MAX_CURVE_POINTS } from './curve.ts';
import { SHAPE_PARAMS } from './sampler-shape.ts';
import type { LfoPoint } from './wave.ts';
import { createSynth, playsSample, SYNTHS, type SynthId } from './synth.ts';
import { inEngine } from './synth-spec.ts';
import { ARP_MODES, ARP_TIME_MAX, ARP_TIME_MIN, ECHO_TIME_MAX, ECHO_TIME_MIN, MAX_ECHOES, type ArpMode } from './note-fx.ts';
import { markOf, synthPresets } from './synth-presets.ts';

/** Pistas del playlist. */
const PLAYLIST_TRACKS = 100;
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export interface AssistantContext {
  state: ProjectState;
  /** El patrón elegido. */
  pattern: number;
  mode: 'pattern' | 'song';
  playing: boolean;
  /** Los samples del kit. */
  kit: readonly string[];
  /** El nombre de un sintetizador, en el idioma de la aplicación. */
  instrumentName(id: SynthId): string;
}

export interface ToolOutcome {
  result: unknown;
  /** El proyecto como queda, si cambia. */
  state?: ProjectState;
  /** El patrón que queda elegido, si cambia. */
  pattern?: number;
  action?: 'play' | 'stop' | 'undo' | 'export';
  mode?: 'pattern' | 'song';
}

type Args = Record<string, unknown>;

const fail = (message: string): never => { throw new Error(message); };

function number(args: Args, key: string, min: number, max: number): number | undefined;
function number(args: Args, key: string, min: number, max: number, fallback: number): number;
function number(args: Args, key: string, min: number, max: number, fallback?: number): number | undefined {
  const value = args[key];
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    return fail(`${key} must be a number from ${min} to ${max}`);
  }
  return value;
}

const string = (args: Args, key: string): string | undefined => {
  const value = args[key];
  if (value === undefined) return undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : fail(`${key} must be a text`);
};

const boolean = (args: Args, key: string): boolean | undefined => {
  const value = args[key];
  return value === undefined || typeof value === 'boolean' ? value : fail(`${key} must be true or false`);
};

const object = (args: Args, key: string): Args | undefined => {
  const value = args[key];
  if (value === undefined) return undefined;
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Args : fail(`${key} must be an object`);
};
const whole = (args: Args, key: string, min: number, max: number, fallback: number): number => {
  const value = number(args, key, min, max, fallback);
  return Number.isInteger(value) ? value : fail(`${key} must be a whole number from ${min} to ${max}`);
};
/** Lo de dentro de un objeto, con su nombre completo en los errores. */
const inside = (args: Args, prefix: string): Args => Object.fromEntries(Object.entries(args).map(([k, v]) => [`${prefix}.${k}`, v]));

const list = (args: Args, key: string): Args[] => {
  const value = args[key];
  if (!Array.isArray(value)) return fail(`${key} must be a list`);
  return value.map((item, i) => (item && typeof item === 'object' && !Array.isArray(item) ? item as Args : fail(`${key}[${i}] must be an object`)));
};

/** MIDI de una nota dicha por número o por nombre: C5 es el do central, 60. */
export function parseNote(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127) return value;
  const match = typeof value === 'string' ? /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(value.trim()) : null;
  const midi = match ? FLAT[match[1].toUpperCase()] + (match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0) + Number(match[3]) * 12 : NaN;
  return midi >= 0 && midi <= 127 ? midi : fail(`note must be a MIDI number from 0 to 127 or a name like C5 or F#4, not ${JSON.stringify(value)}`);
}

const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12)}`;

const instrumentOf = (c: ChannelState) => c.synth?.id ?? (c.midi ? 'midi' : 'sample');

/** Un canal por su sitio en el rack, desde 1, o por su nombre. */
function findChannel(state: ProjectState, args: Args): ChannelState {
  const which = args.channel;
  const found = typeof which === 'number' ? state.channels[which - 1]
    : typeof which === 'string' ? state.channels.find((c) => c.name.toLowerCase() === which.trim().toLowerCase()) : undefined;
  return found ?? fail(`channel ${JSON.stringify(which)} does not exist: give its position in the rack, from 1 to ${state.channels.length}, or its name`);
}

function findPattern(state: ProjectState, args: Args, current: number) {
  const id = args.pattern ?? current;
  return state.patterns.find((p) => p.id === id) ?? fail(`pattern ${JSON.stringify(id)} does not exist: there are ${state.patterns.map((p) => p.id).join(', ')}`);
}

/** Una copia que se puede cambiar. */
const copy = (state: ProjectState): ProjectState => structuredClone(state);
/** Lo que se devuelve pasa por donde pasa un archivo abierto: lo que no valga se corrige. */
const checked = (state: ProjectState) => readProject(JSON.parse(JSON.stringify(state)));

function describeProject({ state, pattern, mode, playing }: AssistantContext) {
  const nameOf = new Map(state.channels.map((c) => [String(c.id), c.name]));
  return {
    info: state.info, ...(state.lyrics && { lyrics: state.lyrics }), bpm: state.bpm, swing: state.swing, volume: state.volume, mode, playing, pattern,
    channels: state.channels.map((c, i) => ({
      channel: i + 1, name: c.name, instrument: instrumentOf(c), ...(c.synth ? {} : { sample: c.sample }),
      volume: c.volume, pan: c.pan, muted: c.muted, mixer_track: c.mixerTrack,
      swing: c.time.swing, shift: c.time.shift, gate: c.time.gate ?? null,
      arpeggio: c.noteFx.arp.mode, echoes: c.noteFx.echo.count,
    })),
    patterns: state.patterns.map((p) => ({
      pattern: p.id, name: p.name, ...(p.curve && { automates: p.curve.target }),
      steps: p.length ?? patternLength(Object.values(p.notes).map((notes) => notes.map(unpackNote))),
      notes: Object.fromEntries(Object.entries(p.notes).map(([id, notes]) => [nameOf.get(id) ?? id, notes.length])),
    })),
    ...(state.markers?.some((m) => m.kind === 'chord') && { chords: state.markers.filter((m) => m.kind === 'chord').map(({ step, name }) => ({ step, name })) }),
    playlist: state.clips.map(({ track, ...c }) => {
      if (c.audio === undefined) return { ...c, track: track + 1 };
      const { audio, ...clip } = c;
      return { ...clip, channel: state.channels.findIndex((x) => x.id === audio) + 1, track: track + 1 };
    }),
  };
}

function readNotes(args: Args): PackedNote[] {
  return list(args, 'notes').map((n, i): PackedNote => {
    const at = (key: string) => `notes[${i}].${key}`;
    const field = (key: string, min: number, max: number, fallback: number) => number({ [at(key)]: n[key] }, at(key), min, max, fallback);
    if (n.start === undefined) fail(`${at('start')} is missing`);
    let note = STEP_NOTE;
    if (n.note !== undefined) {
      try {
        note = parseNote(n.note);
      } catch (e) {
        fail(`${at('note')}: ${(e as Error).message}`);
      }
    }
    return packNote({
      start: field('start', 0, MAX_STEPS - 1e-6, 0), length: field('length', 0, MAX_STEPS, 0), note,
      fine: field('fine', -100, 100, 0), velocity: field('velocity', 0, 1, DEFAULT_VELOCITY), pan: field('pan', -1, 1, 0),
      chance: field('chance', 0, 1, 1), text: string(n, 'text')?.trim(), slide: boolean(n, 'slide'),
    });
  }).sort((a, b) => a[0] - b[0]);
}

/** La primera pista del mixer que no lleva ningún canal ni tiene nada puesto. */
function freeTrack(state: ProjectState): number {
  const used = new Set([...state.channels.map((c) => c.mixerTrack), ...state.mixer.map((t) => t.track)]);
  for (let i = 1; i < TRACKS; i++) if (!used.has(i)) return i;
  return 0;
}

function findPreset(id: SynthId, name: string) {
  const all = synthPresets(id).flatMap((g) => g.presets.map((p) => ({ ...p, short: p.name.slice(id.length + 1) })));
  const wanted = name.toLowerCase();
  return all.find((p) => p.short.toLowerCase() === wanted || p.name.toLowerCase() === wanted)
    ?? fail(`preset ${JSON.stringify(name)} does not exist for ${id}: there are ${all.map((p) => p.short).join(', ')}`);
}

/** Los que tocan un sample no suenan a nada sin un archivo del usuario, y desde aquí no se les puede dar. */
const INSTRUMENTS = (Object.keys(SYNTHS) as SynthId[]).filter((id) => !playsSample(id));

function addChannel(ctx: AssistantContext, args: Args): ToolOutcome {
  const state = copy(ctx.state);
  const instrument = string(args, 'instrument');
  const preset = string(args, 'preset');
  const sample = string(args, 'sample');
  const [template] = defaultProject().channels;
  const id = Math.max(0, ...state.channels.map((c) => c.id)) + 1;
  let channel: ChannelState;
  if (instrument === 'sample') {
    if (preset) fail('a sample channel has no presets: give sample instead');
    const kit = sample === undefined ? undefined : ctx.kit.find((k) => k.toLowerCase() === sample.toLowerCase())
      ?? fail(`sample ${JSON.stringify(sample)} is not in the kit: there are ${ctx.kit.join(', ')}`);
    channel = { ...template, id, name: string(args, 'name') ?? kit ?? 'Sample', sample: kit ? `kit:${kit}` : EMPTY, mixerTrack: freeTrack(state) };
  } else if (INSTRUMENTS.some((id) => id === instrument)) {
    if (sample) fail('a synth has no sample: give preset instead');
    const synthId = instrument as SynthId;
    const chosen = preset === undefined ? undefined : findPreset(synthId, preset);
    channel = {
      ...template, id, sample: EMPTY, mixerTrack: freeTrack(state),
      name: string(args, 'name') ?? ctx.instrumentName(synthId), synth: createSynth(synthId, chosen?.params), ...(chosen && { preset: markOf(chosen.name) }),
    };
  } else {
    return fail(`instrument must be one of sample, ${INSTRUMENTS.join(', ')}`);
  }
  state.channels.push(channel);
  return { state: checked(state), result: { channel: state.channels.length, name: channel.name, mixer_track: channel.mixerTrack } };
}

function updateChannel(ctx: AssistantContext, args: Args): ToolOutcome {
  const state = copy(ctx.state);
  const channel = findChannel(state, args);
  const name = string(args, 'name');
  if (name !== undefined) channel.name = name;
  channel.volume = number(args, 'volume', 0, 1, channel.volume);
  channel.pan = number(args, 'pan', -1, 1, channel.pan);
  channel.muted = boolean(args, 'muted') ?? channel.muted;
  const track = number(args, 'mixer_track', 0, TRACKS - 1);
  if (track !== undefined) channel.mixerTrack = Number.isInteger(track) ? track : fail('mixer_track must be a whole number');
  const time = { ...channel.time, swing: number(args, 'swing', 0, 1, channel.time.swing), shift: number(args, 'shift', 0, 1, channel.time.shift) };
  if (args.gate === null) delete time.gate;
  else if (args.gate !== undefined) time.gate = number(args, 'gate', GATE_MIN, GATE_MAX);
  channel.time = time;
  const arp = object(args, 'arpeggio');
  if (arp) {
    const a = inside(arp, 'arpeggio');
    const now = channel.noteFx.arp;
    const mode = arp.mode === undefined ? now.mode
      : ARP_MODES.includes(arp.mode as ArpMode) ? arp.mode as ArpMode : fail(`arpeggio.mode must be one of ${ARP_MODES.join(', ')}`);
    channel.noteFx = { ...channel.noteFx, arp: {
      mode,
      time: number(a, 'arpeggio.time', ARP_TIME_MIN, ARP_TIME_MAX, now.time),
      gate: number(a, 'arpeggio.gate', 0.05, 1, now.gate),
      range: whole(a, 'arpeggio.range', 1, 4, now.range),
      repeat: whole(a, 'arpeggio.repeat', 1, 8, now.repeat),
    } };
  }
  const echo = object(args, 'echo');
  if (echo) {
    const e = inside(echo, 'echo');
    const now = channel.noteFx.echo;
    channel.noteFx = { ...channel.noteFx, echo: {
      count: whole(e, 'echo.count', 0, MAX_ECHOES, now.count),
      feed: number(e, 'echo.feed', 0, 1, now.feed),
      pan: number(e, 'echo.pan', -1, 1, now.pan),
      pitch: whole(e, 'echo.pitch', -12, 12, now.pitch),
      time: number(e, 'echo.time', ECHO_TIME_MIN, ECHO_TIME_MAX, now.time),
      pingPong: boolean(e, 'echo.ping_pong') ?? now.pingPong,
    } };
  }
  return { state: checked(state), result: { channel: state.channels.indexOf(channel) + 1, name: channel.name } };
}

function setPlaylist(ctx: AssistantContext, args: Args): ToolOutcome {
  const state = copy(ctx.state);
  const ids = new Set(state.patterns.map((p) => p.id));
  const clips = list(args, 'clips').map((c, i): ClipState => {
    const pattern = c.pattern as number;
    const channel = c.channel === undefined ? undefined : state.channels[(c.channel as number) - 1] ?? fail(`clips[${i}].channel ${JSON.stringify(c.channel)} does not exist`);
    if (channel && c.pattern !== undefined) fail(`clips[${i}] needs a pattern or a channel, not both`);
    if (channel && (channel.synth || channel.midi || channel.visual)) fail(`clips[${i}].channel ${JSON.stringify(c.channel)} has no sample`);
    if (!channel && !ids.has(pattern)) fail(`clips[${i}].pattern ${JSON.stringify(c.pattern)} does not exist`);
    const track = number(c, 'track', 1, PLAYLIST_TRACKS) ?? fail(`clips[${i}].track is missing`);
    const start = number(c, 'start', 0, Infinity) ?? fail(`clips[${i}].start is missing`);
    const length = number(c, 'length', 1, Infinity);
    const offset = Math.round(number(c, 'offset', 0, Infinity) ?? 0);
    const placed = { track: Math.round(track) - 1, start, ...(length !== undefined && { length }), ...(boolean(c, 'muted') && { muted: true }) };
    if (!channel) return { pattern, ...placed, ...(offset > 0 && { offset }) };
    const skip = number(c, 'skip', 0, Infinity) ?? 0;
    // Lo que dura lo pone la aplicación, que tiene el sample.
    const seconds = ctx.state.clips.flatMap((x) => (x.audio === channel.id ? [x.seconds] : [])).at(0) ?? 0;
    return { audio: channel.id, seconds, ...placed, ...(skip > 0 && { skip }) };
  });
  state.clips = boolean(args, 'replace') === false ? [...state.clips, ...clips] : clips;
  return { state: checked(state), result: { clips: state.clips.length } };
}

type Tool = (ctx: AssistantContext, args: Args) => ToolOutcome;

const TOOLS: Record<string, Tool> = {
  get_project: (ctx) => ({ result: describeProject(ctx) }),

  list_sounds: (ctx) => ({
    result: {
      samples: [...ctx.kit],
      instruments: [
        { id: 'sample', name: 'Sample', samples: 'from the built-in kit' },
        ...INSTRUMENTS.map((id) => ({
          id, name: ctx.instrumentName(id), presets: synthPresets(id).flatMap((g) => g.presets.map((p) => p.name.slice(id.length + 1))),
        })),
      ],
    },
  }),

  get_notes(ctx, args) {
    const channel = findChannel(ctx.state, args);
    const pattern = findPattern(ctx.state, args, ctx.pattern);
    const notes = (pattern.notes[channel.id] ?? []).map(([start, length, note, fine, velocity, pan, chance = 1, text, slide]) =>
      ({ start, length, note, name: noteName(note), velocity, pan, fine, chance, ...(text && { text }), ...(slide && { slide: true }) }));
    return { result: { channel: ctx.state.channels.indexOf(channel) + 1, pattern: pattern.id, notes } };
  },

  write_notes(ctx, args) {
    const state = copy(ctx.state);
    const channel = findChannel(state, args);
    const pattern = findPattern(state, args, ctx.pattern);
    const notes = readNotes(args);
    const all = boolean(args, 'replace') === false ? [...(pattern.notes[channel.id] ?? []), ...notes].sort((a, b) => a[0] - b[0]) : notes;
    if (all.length > 0) pattern.notes[channel.id] = all;
    else delete pattern.notes[channel.id];
    return { state: checked(state), result: { channel: state.channels.indexOf(channel) + 1, pattern: pattern.id, notes: all.length } };
  },

  clear_notes(ctx, args) {
    const state = copy(ctx.state);
    const pattern = findPattern(state, args, ctx.pattern);
    if (args.channel === undefined) pattern.notes = {};
    else delete pattern.notes[findChannel(state, args).id];
    return { state: checked(state), result: { pattern: pattern.id } };
  },

  add_channel: addChannel,
  update_channel: updateChannel,

  remove_channel(ctx, args) {
    const state = copy(ctx.state);
    const channel = findChannel(state, args);
    state.channels = state.channels.filter((c) => c !== channel);
    for (const p of state.patterns) delete p.notes[channel.id];
    // Sus clips de automatización no tienen ya qué mover.
    const mine = new Set(state.patterns.filter((p) => p.curve?.target.startsWith(channelTarget(channel.id, ''))).map((p) => p.id));
    state.patterns = state.patterns.filter((p) => !mine.has(p.id));
    state.clips = state.clips.filter((c) => c.pattern === undefined || !mine.has(c.pattern));
    return { state: checked(state), result: { removed: channel.name, channels: state.channels.length } };
  },

  set_song(ctx, args) {
    const state = copy(ctx.state);
    state.bpm = number(args, 'bpm', 10, 522, state.bpm);
    state.swing = number(args, 'swing', 0, 1, state.swing);
    state.volume = number(args, 'volume', 0, 1, state.volume);
    if (args.info !== undefined) {
      const info = typeof args.info === 'object' && args.info !== null ? args.info as Record<string, unknown> : fail('info must be an object');
      for (const [field, value] of Object.entries(info)) {
        if (!(INFO_FIELDS as readonly string[]).includes(field)) fail(`info.${field} does not exist: use ${INFO_FIELDS.join(', ')}`);
        if (typeof value !== 'string') fail(`info.${field} must be text`);
        state.info[field as keyof ProjectInfo] = value as string;
      }
    }
    const done = checked(state);
    return { state: done, result: { bpm: done.bpm, swing: done.swing, volume: done.volume, info: done.info } };
  },

  set_lyrics(ctx, args) {
    const state = copy(ctx.state);
    state.lyrics = list(args, 'lines').map((line, i) => {
      if (typeof line.text !== 'string') return fail(`lines[${i}].text is missing`);
      const step = number(line, 'step', 0, Infinity);
      return { text: line.text, ...(step !== undefined && { step }), ...(Array.isArray(line.words) && { words: line.words as number[] }) };
    });
    const done = checked(state);
    return { state: done, result: { lyrics: done.lyrics ?? [] } };
  },

  automate(ctx, args) {
    const state = copy(ctx.state);
    const param = string(args, 'param') ?? fail('param is missing');
    const channel = args.channel === undefined ? undefined : findChannel(state, args);
    const known = !channel ? [...MAIN_PARAMS]
      : ['volume', 'pan', 'pitch', 'muted', ...(channel.synth ? SYNTHS[channel.synth.id].params.filter(inEngine).map((p) => `synth.${p.id}`) : SHAPE_PARAMS.map((p) => `sampler.${p.id}`))];
    if (!known.includes(param as never)) fail(`param ${JSON.stringify(param)} does not exist: use ${known.join(', ')}`);
    const start = number(args, 'start', 0, Infinity) ?? 0;
    const length = Math.round(number(args, 'length', 1, MAX_STEPS) ?? 64);
    const given = list(args, 'points').map((p, i): LfoPoint => [
      (number(p, 'step', 0, length) ?? fail(`points[${i}].step is missing`)) / length, number(p, 'value', 0, 1) ?? fail(`points[${i}].value is missing`), number(p, 'bend', -1, 1) ?? 0,
    ]);
    if (given.length === 0 || given.length > MAX_CURVE_POINTS - 2) fail(`points needs from 1 to ${MAX_CURVE_POINTS - 2} points`);
    if (given.some((p, i) => i > 0 && p[0] < given[i - 1][0])) fail('points must go in order of step');
    // El dibujo va de punta a punta.
    const points = [...(given[0][0] > 0 ? [[0, given[0][1]] as LfoPoint] : []), ...given, ...(given.at(-1)![0] < 1 ? [[1, given.at(-1)![1]] as LfoPoint] : [])];
    const id = Math.max(state.lastPattern, ...state.patterns.map((p) => p.id)) + 1;
    state.lastPattern = id;
    const target = channel ? channelTarget(channel.id, param) : mainTarget(param as (typeof MAIN_PARAMS)[number]);
    state.patterns.push({ id, name: string(args, 'name') ?? `${channel?.name ?? 'Main'} · ${param}`, notes: {}, length, curve: { target, points } });
    const used = new Set(state.clips.map((c) => c.track));
    const track = Math.round(number(args, 'track', 1, PLAYLIST_TRACKS) ?? 0) - 1;
    state.clips.push({ pattern: id, start, track: track >= 0 ? track : Math.max(0, Array.from({ length: PLAYLIST_TRACKS }, (_, i) => i).findIndex((i) => !used.has(i))) });
    const done = checked(state);
    return { state: done, result: { pattern: id, track: done.clips.at(-1)!.track + 1 } };
  },

  set_chords(ctx, args) {
    const state = copy(ctx.state);
    const chords = list(args, 'chords').map((c, i): Marker => {
      const name = string(c, 'name') ?? fail(`chords[${i}].name is missing`);
      if (!parseChord(name)) fail(`chords[${i}].name ${JSON.stringify(name)} is not a chord: write C, Am, F#m7, Bbmaj7…`);
      return { step: Math.round(number(c, 'step', 0, Infinity) ?? fail(`chords[${i}].step is missing`)), kind: 'chord', name };
    });
    state.markers = [...(state.markers ?? []).filter((m) => m.kind !== 'chord'), ...chords];
    return { state: checked(state), result: { chords: chords.length } };
  },

  add_pattern(ctx, args) {
    const state = copy(ctx.state);
    const id = Math.max(state.lastPattern, ...state.patterns.map((p) => p.id)) + 1;
    state.patterns.push({ id, name: string(args, 'name') ?? '', notes: {} });
    state.lastPattern = id;
    return { state: checked(state), pattern: id, result: { pattern: id } };
  },

  select_pattern(ctx, args) {
    const { id } = findPattern(ctx.state, args, ctx.pattern);
    return { state: ctx.state, pattern: id, result: { pattern: id } };
  },

  set_playlist: setPlaylist,

  play(ctx, args) {
    const mode = args.mode;
    if (mode !== undefined && mode !== 'pattern' && mode !== 'song') fail('mode must be pattern or song');
    return { action: 'play', ...(mode !== undefined && { mode: mode as 'pattern' | 'song' }), result: { playing: true, mode: mode ?? ctx.mode } };
  },
  stop: () => ({ action: 'stop', result: { playing: false } }),
  undo: () => ({ action: 'undo', result: { undone: true } }),
  export_audio: () => ({ action: 'export', result: { opened: 'the export window; the user chooses where to save' } }),
};

/** Hace la herramienta con esos argumentos. Lanza, con el motivo, si no se puede. */
export function runTool(name: string, args: unknown, ctx: AssistantContext): ToolOutcome {
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : fail(`Unknown tool: ${name}`);
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args as Args : {};
  return tool(ctx, input);
}
