import type { ChannelSettings } from './channel.ts';
import { DECLICK_MODES, DEFAULTS, MAX_GROUP, MAX_POLYPHONY, type SamplerParams } from './instrument.ts';
import { packLanes, readLanes, unpackLanes, type PackedLanes } from './automation.ts';
import { readMidiOut } from './midi/sender.ts';
import { readFollows, type Follow } from './followers.ts';
import { readLinks, type Link } from './midi/links.ts';
import { GATE_MAX, GATE_MIN, STRAIGHT, type Arrangement, type ChannelTime, type Clip, type Pattern, type Player, type Song, type TrackLook } from './song.ts';
import { packCut, readCut, type PackedCut } from './sample-loop.ts';
import { readEnvelope } from './envelope.ts';
import { defaultSampleFx, readSampleFx } from './sample-fx.ts';
import { migrate, type Step } from './container.ts';
import { readTrack, TRACKS, type TrackState } from './mixer.ts';
import { color, text } from './read.ts';
import { readMarkers, type Marker } from './markers.ts';
import { MAX_CLIP_GAIN } from './audio-clip.ts';
import { readKey, type SongKey } from './song-key.ts';
import { readLyrics, type LyricLine } from './lyrics.ts';
import { readCurve, type Curve } from './curve.ts';
import { readTuned } from './retune.ts';
import { readStretch } from './stretch.ts';
import { readShape } from './sampler-shape.ts';
import { readSynth } from './synth.ts';
import { readVisual } from './visual.ts';
import { NO_NOTE_FX, readNoteFx } from './note-fx.ts';
import { readMark } from './presets.ts';
import { readPads } from './pads.ts';
import { MAX_SYLLABLE } from './speech.ts';
import { readJam, type Jam } from './jam.ts';
import { MAX_STEPS, type PatternNote } from './notes.ts';

/**
 * Versiones del proyecto. Cada cambio en lo que se guarda añade aquí un paso que convierte la versión
 * anterior en la nueva; si solo añade algo opcional, basta con `(p) => p`. Los pasos no se tocan ni se
 * quitan: son los que permiten abrir cualquier proyecto antiguo.
 */
const STEPS: Step[] = [
  // 2: el mezclador.
  (p) => ({ ...p, mixer: [] }),
  // 3: los efectos de cada pista. Las que no los traen no tienen ninguno.
  (p) => p,
  // 4: los efectos del sample. Los canales que no los traen suenan como estaban.
  (p) => p,
  // 5: canales vacíos, con el sample `empty`. Las versiones anteriores lo dan por perdido, y también callan.
  (p) => p,
  // 6: envíos, separación, lados y fase de cada pista. Las que no los traen van solo a la general.
  (p) => p,
  // 7: canales que son un sintetizador. Las versiones anteriores los ven vacíos.
  (p) => p,
  // 8: varios sintetizadores, cada uno con su identificador; antes solo estaba el de tres osciladores. Y la vuelta y la puerta de la reverb.
  (p) => {
    const { channels } = p as { channels?: unknown };
    if (!Array.isArray(channels)) return p;
    return { ...p, channels: channels.map((c: { synth?: unknown } | null) => (c?.synth ? { ...c, synth: { id: 'trio', params: c.synth } } : c)) };
  },
  // 9: más mandos en el de bombos. Los que no los traen suenan como estaban.
  (p) => p,
  // 10: en el de bombos, el tono que aguanta arriba y la voz de la cola.
  (p) => p,
  // 11: el sintetizador de tablas de ondas, con sus tablas propias. Las versiones anteriores ven vacíos sus canales.
  (p) => p,
  // 12: los movimientos de los mandos, de cada patrón y de la canción, los enlaces con los de equipos MIDI y los
  // canales que tocan uno externo. Los proyectos que no los traen no tienen ninguno.
  (p) => p,
  // 13: grupos de corte, máximo de voces, y filtro, envolventes y LFO de un sample. Los canales que no los traen suenan como estaban.
  (p) => p,
  // 14: el bucle de un sample. Los canales que no lo traen no tienen.
  (p) => p,
  // 15: la tensión de las envolventes de un sample, y sus tiempos al compás. Sin ellas, rectas y en segundos.
  (p) => p,
  // 16: el volumen general. Sin él, al máximo, como sonaba.
  (p) => p,
  // 17: el swing de la canción, y el swing, el retraso y la duración máxima de cada canal. Sin ellos, como sonaba.
  (p) => p,
  // 18: arpegiador, eco y seguimiento de las notas de cada canal. Sin ellos, apagados.
  (p) => p,
  // 19: dónde estaban las ventanas y el rack. Sin ello, donde caigan.
  (p) => p,
  // 20: la duración fijada a mano de cada patrón. Sin ella, automática.
  (p) => p,
  // 21: clips silenciados o cortados (`muted`, `offset`), el nombre y el color de las pistas del playlist y la información
  // del proyecto (título, autor, género…). Sin ellos, como estaban y sin información.
  (p) => p,
  // 22: mandos grabados del volumen general (`main.volume`), del swing (`main.swing`) y del tiempo, el arpegio y el eco
  // de cada canal (`c1.time.swing`, `c1.arp.gate`…). Las versiones de antes los quitan al abrirlo.
  (p) => p,
  // 23: el modo de antichasquido de cada sample (`params.declick`). Sin él, solo se suaviza el final, como sonaba.
  (p) => p,
  // 24: la zona de teclas de cada canal (`params.keyFrom`, `params.keyTo`). Sin ella, todas.
  (p) => p,
  // 25: el tono general (`pitch`) y si cada canal lo sigue (`params.mainPitch`). Sin ellos, a cero y siguiéndolo.
  (p) => p,
  // 26: el repetidor entre los efectos del mixer. Las versiones de antes lo quitan al abrirlo.
  (p) => p,
  // 27: el compresor, que puede escuchar otra pista (`sidechain`). Las versiones de antes lo quitan al abrirlo.
  (p) => p,
  // 28: chorus, flanger, phaser y filtro con LFO. Las versiones de antes los quitan al abrirlo.
  (p) => p,
  // 29: puerta de ruido, de-esser y limitador.
  (p) => p,
  // 30: vocoder.
  (p) => p,
  // 31: el corte al compás.
  (p) => p,
  // 32: el analizador.
  (p) => p,
  // 33: el afinador.
  (p) => p,
  // 34: la entrada de audio de cada pista del mixer. Sin ella, ninguna.
  (p) => p,
  // 35: los trozos del sample de un canal (`slices`, en sus ajustes). Sin ellos, ninguno.
  (p) => p,
  // 36: la probabilidad de cada nota, el séptimo número. Sin él, suena siempre.
  (p) => p,
  // 37: el tempo grabado (`main.tempo`), con los demás mandos. Sin él, el de la canción.
  (p) => p,
  // 38: los marcadores del playlist (`markers`). Sin ellos, ninguno.
  (p) => p,
  // 39: los canales de vídeo (`visual` de un canal). Sin él, el canal suena.
  (p) => p,
  // 40: el personaje del bailarín (`look`). Sin él, el maniquí.
  (p) => p,
  // 41: el Guitar Synth (`synth.id` «guitar»). Las versiones anteriores no lo conocen: el canal les queda sin instrumento.
  (p) => p,
  // 42: el tipo de guitarra (acústica o eléctrica) y los pedales del Guitar Synth. Sin ellos, acústica y sin pedales.
  (p) => p,
  // 43: los clips de audio del playlist (`audio`, el canal, en vez de `pattern`). Las versiones anteriores se los saltan.
  (p) => p,
  // 44: la letra (`lyrics`) y el canal de vídeo que la enseña (`karaoke`). Sin ella, ninguna.
  (p) => p,
  // 45: el canal que lleva la melodía del karaoke (`melody`). Sin él, ninguno.
  (p) => p,
  // 46: las tomas de una grabación en bucle (`take` de un clip de audio). Las versiones anteriores ven clips sueltos.
  (p) => p,
  // 47: los clips de automatización (`curve` de un patrón). Las versiones anteriores ven un patrón vacío.
  (p) => p,
  // 48: los canales de foto o vídeo (`media`), con su archivo entre los del proyecto. Las versiones anteriores ven un canal vacío.
  (p) => p,
  // 49: la voz (`synth.id` «voice») y lo que canta cada nota, detrás de su probabilidad. Las versiones anteriores no lo miran.
  (p) => p,
  // 50: varias disposiciones del playlist (`arrangements`). Las versiones anteriores ven la elegida.
  (p) => p,
  // 51: samples estirados (`stretch` de un canal). Las versiones anteriores los tocan como se grabaron.
  (p) => p,
  // 52: corrector de tono.
  (p) => p,
  // 53: acordes de la canción, como marcadores (`chord`). Las versiones anteriores se los saltan.
  (p) => p,
  // 54: notas que deslizan, con un 1 detrás. Las versiones anteriores las tocan como una más.
  (p) => p,
  // 55: reverb por convolución, que puede tener un archivo (`impulse`).
  (p) => p,
  // 56: el tono de cada nota de una voz grabada (`tuned` de un canal). Las versiones anteriores la tocan como se grabó.
  (p) => p,
  // 57: el canal del que otro toca también las notas (`receives`). Las versiones anteriores tocan solo las suyas.
  (p) => p,
  // 58: el idioma en que se lee la letra de una Voz (`language`). Las versiones anteriores la leen como castellano.
  (p) => p,
  // 59: el canal MIDI que toca a uno aunque no esté elegido (`midiIn`). En las versiones anteriores, solo el elegido.
  (p) => p,
  // 60: modelador de golpes, reductor de bits, imagen estéreo y ecualizador paramétrico. Las versiones anteriores se los saltan.
  (p) => p,
  // 61: la tonalidad de la canción (`key`). No suena: las versiones anteriores solo la olvidan.
  (p) => p,
  // 62: más ajustes en el delay, el compresor, la puerta y el filtro con LFO. Sin ellos, como sonaban.
  (p) => p,
  // 63: el limitador puede mirar hacia delante y contar los picos de verdad. Sin ello, como antes.
  (p) => p,
  // 64: volumen y fundidos de cada clip de audio. Las versiones anteriores lo tocan sin ellos.
  (p) => p,
  // 65: instrumento de muchos samples (`multi`), con su `.mdbank` como sample del canal.
  (p) => p,
  // 66: sintetizador FM.
  (p) => p,
  // 67: sintetizador de percusión.
  (p) => p,
  // 68: compresor multibanda.
  (p) => p,
  // 69: granular, que toca el sample de su canal.
  (p) => p,
  // 70: grupos de pistas del playlist (`child`, `folded`). Las versiones anteriores las enseñan todas.
  (p) => p,
  // 71: modulador del mixer (`controller`) y lo que mueve (`follows`).
  (p) => p,
  // 72: clips de audio que se funden solos (`crossfade`) y la sonoridad en el analizador.
  (p) => p,
  // 73: excitador, recortador, cinta y ecualizador dinámico, y el centro y los lados del paramétrico.
  (p) => p,
  // 74: las ventanas abiertas (`open`) y el modo canción o patrón (`mode`).
  (p) => p,
  // 75: los botones del modo JAM (`jam`).
  (p) => p,
  // 76: tensión, brillo y nariz de la Voz.
  (p) => p,
  // 77: caída de tono, saturación, corte de graves y salida del de tres osciladores.
  (p) => p,
  // 78: la letra de cada canal de voz tal como se escribió (`words`), y no solo sus sílabas.
  (p) => p,
  // 79: el preset elegido de cada canal y de cada efecto (`preset`).
  (p) => p,
  // 80: el sonido General MIDI al que sustituye un preset (`program`), si viene de un archivo MIDI.
  (p) => p,
  // 81: los clips que repiten su patrón hasta el final (`repeats`). Las versiones anteriores lo tocan una vez.
  (p) => p,
  // 82: encender y apagar un efecto (`on`) como un mando más, y enlaces con notas (`note`). Las versiones anteriores se los saltan.
  (p) => p,
  // 83: el amplificador. Las versiones anteriores dejan vacía su ranura.
  (p) => p,
  // 84: los plugins, en un canal o en una ranura (`plugin`: cuál es y su estado). Las versiones anteriores dejan el canal sin sonido y la ranura vacía.
  (p) => p,
  // 85: si una ventana asoma por el borde a propósito (`out`). Las versiones anteriores la dejan donde esté.
  (p) => p,
  // 86: los efectos de una pista, apagados todos a la vez (`bypassed`). Las versiones anteriores los tocan.
  (p) => p,
  // 87: el grupo del rack de cada canal (`group`). Las versiones anteriores los enseñan todos.
  (p) => p,
  // 88: los pads que golpean a cada canal (`pads`). Las versiones anteriores solo tocan el elegido.
  (p) => p,
];
export const PROJECT_VERSION = STEPS.length + 1;
/**
 * La versión más antigua que entiende lo que se guarda ahora. Solo sube cuando las anteriores lo
 * leerían mal; si solo se perdería lo nuevo, se queda como está.
 */
export const PROJECT_COMPATIBLE = 1;

/** Inicio, duración, nota, afinado fino, velocidad y panorama. Detrás, hasta donde haga falta: la probabilidad, lo que canta y si desliza. */
export type PackedNote = [number, number, number, number, number, number, chance?: number, text?: string, slide?: 1];

export interface ChannelState extends Omit<ChannelSettings, 'params'> {
  id: number;
  /** Clave del sample: `kit:` y su nombre, la de un archivo del usuario o `empty`, sin ninguno. */
  sample: string;
  /** `end` es `null` si llega hasta el final, porque JSON no tiene infinito. */
  params: Omit<SamplerParams, keyof PackedCut> & PackedCut;
}

export interface PatternState {
  id: number;
  name: string;
  color?: string;
  /** Por identificador de canal. Los canales sin notas no están. */
  notes: Record<string, PackedNote[]>;
  /** La letra de los canales de voz, como se escribió. */
  words?: Record<string, string>;
  /** Por identificador de mando. */
  lanes?: PackedLanes;
  /** Duración fijada a mano, en pasos. Sin ella, automática. */
  length?: number;
  /** Si es un clip de automatización. */
  curve?: Curve;
}

interface PlacedState { track: number; start: number; length?: number; muted?: boolean }
/**
 * Un patrón en el playlist, o el sample de un canal (`audio`), con lo que duraba (`seconds`): se necesita para
 * saber lo que ocupa sin cargarlo. `skip`, los segundos que se salta.
 */
export type ClipState =
  | PlacedState & { pattern: number; offset?: number; repeats?: true; audio?: undefined }
  | PlacedState & { audio: number; seconds: number; skip?: number; take?: number; gain?: number; fadeIn?: number; fadeOut?: number; pattern?: undefined };

/** Lo que hay en el playlist. */
export interface ArrangementState {
  clips: ClipState[];
  mutedTracks: number[];
  /** Solo las pistas del playlist con nombre o color. */
  tracks: ({ track: number } & TrackLook)[];
  /** Marcadores del playlist (saltar, bucle y compás), en orden. Sin ellos, ninguno. */
  markers?: Marker[];
  /** Los movimientos de los mandos a lo largo de la canción. */
  lanes: PackedLanes;
}

/** Una disposición, como se guarda. */
export function packArrangement({ clips, mutedTracks, tracks, markers, lanes }: Arrangement): ArrangementState {
  return {
    clips: clips.map((c): ClipState => {
      const { track, start, length, muted } = c;
      const placed = { track, start, length, ...(muted && { muted }) };
      return c.audio
        ? { audio: c.audio.id!, seconds: c.audio.songSeconds ?? c.audio.clipSeconds ?? 0, ...placed, ...(c.skip && { skip: c.skip }), ...(c.take && { take: c.take }),
          ...(c.gain !== undefined && { gain: c.gain }), ...(c.fadeIn && { fadeIn: c.fadeIn }), ...(c.fadeOut && { fadeOut: c.fadeOut }) }
        : { pattern: c.pattern.id, ...placed, ...(c.offset && { offset: c.offset }), ...(c.repeats && { repeats: true as const }) };
    }),
    mutedTracks: [...mutedTracks].sort((a, b) => a - b),
    tracks: [...tracks].sort(([a], [b]) => a - b).map(([track, look]) => ({ track, ...look })),
    ...(markers.length > 0 && { markers: markers.map((m) => ({ ...m })) }),
    lanes: packLanes(lanes),
  };
}

/** Todo lo que se guarda y se deshace, en datos planos. El audio de los samples va aparte. */
export interface ProjectState extends ArrangementState {
  version: number;
  bpm: number;
  /** Volumen general, de 0 a 1. */
  volume: number;
  /** De 0 a 1. */
  swing: number;
  /** Los clips de audio que se pisan se funden solos. */
  crossfade?: true;
  /** Tono general, en centésimas de semitono: mueve los canales que lo siguen. */
  pitch: number;
  channels: ChannelState[];
  patterns: PatternState[];
  /** Último patrón creado, para numerar el siguiente. */
  lastPattern: number;
  /** Las disposiciones, si hay más de una o la única tiene nombre: el sitio y el nombre de la elegida, que es la de fuera, y las otras. */
  arrangements?: { at: number; name: string; others: (ArrangementState & { name: string })[] };
  /** La letra, para el karaoke. Sin ella, ninguna. */
  lyrics?: LyricLine[];
  /** Título, autor, género…: solo lo que tenga texto. */
  info: ProjectInfo;
  /** Solo las pistas que se han tocado. */
  mixer: TrackState[];
  /** Los mandos de los equipos MIDI que mueven alguno de aquí. */
  links: Link[];
  /** Los mandos que siguen a un modulador del mixer. */
  follows?: Follow[];
  /** Pasos que dura, si es un tramo que se va a exportar. No se guarda. */
  exact?: number;
  /** La tonalidad, si se ha elegido una. */
  key?: SongKey;
  /** Dónde estaban las ventanas sueltas, en la página, y el rack (`rack`), desde el borde del espacio de trabajo. No va en el historial. */
  windows?: Record<string, Place>;
  /** Los botones del modo JAM, si no están como de fábrica. */
  jam?: Jam;
  /** Las ventanas que estaban abiertas, la de delante la última. Tampoco va en el historial. */
  open?: OpenWindow[];
  /** Si suena la canción o el patrón. Sin él, el patrón. Tampoco va en el historial. */
  mode?: 'song' | 'pattern';
}

/** Lo que se sabe de una canción, aparte de cómo suena. Todo opcional. */
export const INFO_FIELDS = ['title', 'author', 'genre', 'comments', 'url'] as const;
export type ProjectInfo = Partial<Record<(typeof INFO_FIELDS)[number], string>>;
/** Los comentarios pueden ser largos; lo demás, una línea. */
export const infoLimit = (field: (typeof INFO_FIELDS)[number]) => (field === 'comments' ? 10000 : 500);

export function readInfo(raw: unknown): ProjectInfo {
  const all = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
  return Object.fromEntries(INFO_FIELDS.flatMap((field) => {
    const value = all[field];
    return typeof value === 'string' && value.trim() ? [[field, value.slice(0, infoLimit(field))]] : [];
  }));
}

export interface Place {
  left: number;
  top: number;
  width: number;
  /** Asoma por un borde de la pantalla porque se ha dejado así: al volver no se mete dentro. */
  out?: true;
}

/** Una ventana abierta. `id`, su nombre fijo: `mixer`, `channel-3`, `effect:1:0`… Lo que no se conozca, no se abre. */
export interface OpenWindow extends Place {
  id: string;
  /** Lo que se ha estirado lo que lleva dentro. */
  size?: [width: number, height: number];
  state?: 'maximised' | 'minimised';
  tab?: string;
}

/** Lo más lejos que puede estar una ventana, y cuántas se recuerdan. */
const [FARTHEST, MAX_PLACES] = [1e5, 500];
const MAX_OPEN = 40;
const isPlace = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= FARTHEST;

function readOpen(raw: unknown): OpenWindow[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.slice(0, MAX_OPEN).flatMap((x): OpenWindow[] => {
    const { id, left, top, width, size, state, tab, out } = (x ?? {}) as Record<string, unknown>;
    if (typeof id !== 'string' || id.length > 100 || ![left, top, width].every(isPlace)) return [];
    return [{
      id, left: left as number, top: top as number, width: width as number,
      ...(Array.isArray(size) && size.length === 2 && size.every((n) => isPlace(n) && n > 0) && { size: size as [number, number] }),
      ...(out === true && { out: true as const }),
      ...((state === 'maximised' || state === 'minimised') && { state }),
      ...(typeof tab === 'string' && tab.length <= 100 && { tab }),
    }];
  });
}

function readPlaces(raw: unknown): Record<string, Place> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const places = Object.entries(raw).slice(0, MAX_PLACES).flatMap(([id, p]): [string, Place][] => {
    if (typeof p !== 'object' || p === null || id.length > 100) return [];
    const { left, top, width } = p as Record<string, unknown>;
    return isPlace(left) && isPlace(top) && isPlace(width) ? [[id, { left: left as number, top: top as number, width: width as number, ...((p as Place).out === true && { out: true as const }) }]] : [];
  });
  return Object.fromEntries(places);
}

export function packNote({ start, length, note, fine, velocity, pan, chance = 1, text = '', slide }: PatternNote): PackedNote {
  const packed: [number, number, number, number, number, number] = [start, length, note, fine, velocity, pan];
  return slide ? [...packed, chance, text, 1] : text ? [...packed, chance, text] : chance < 1 ? [...packed, chance] : packed;
}
export const unpackNote = ([start, length, note, fine, velocity, pan, chance = 1, text, slide]: PackedNote): PatternNote =>
  ({ start, length, note, fine, velocity, pan, ...(chance < 1 && { chance }), ...(text && { text }), ...(slide && { slide: true }) });

/** Pone en la canción los patrones y el playlist de un proyecto. `channels`, en el orden de los suyos. */
export function restoreSong(song: Song, state: ProjectState, channels: readonly Player[], pattern: number): void {
  const patterns = state.patterns.map(({ id, name, color, notes, words, lanes, length, curve }): Pattern => ({
    id, name, color, length, ...(curve && { curve }), lanes: unpackLanes(lanes ?? {}),
    notes: new Map(channels.map((channel, i) => [channel, (notes[state.channels[i].id] ?? []).map(unpackNote)])),
    words: new Map(channels.flatMap((channel, i): [Player, string][] => (words?.[state.channels[i].id] ? [[channel, words[state.channels[i].id]]] : []))),
  }));
  const find = (id: number) => patterns.find((p) => p.id === id);
  song.bpm = state.bpm;
  const open = (name: string, a: ArrangementState): Arrangement => ({
    name, lanes: unpackLanes(a.lanes), mutedTracks: new Set(a.mutedTracks), markers: a.markers ?? [],
    tracks: new Map(a.tracks.map(({ track, ...look }) => [track, look])),
    clips: a.clips.map((c): Clip => {
      if (c.audio === undefined) return { ...c, pattern: find(c.pattern)! };
      const { seconds: _, ...clip } = c;
      return { ...clip, audio: channels[state.channels.findIndex((x) => x.id === c.audio)] };
    }),
  });
  const arrangement = open(state.arrangements?.name ?? '', state);
  const others = (state.arrangements?.others ?? []).map((a) => open(a.name, a));
  song.restore({
    patterns, lastPattern: state.lastPattern, arrangement, arrangements: others.toSpliced(state.arrangements?.at ?? 0, 0, arrangement),
    current: find(pattern) ?? find(song.current.id) ?? patterns.at(-1)!,
  });
  song.swing = state.swing;
  song.crossfade = state.crossfade === true;
  song.key = state.key;
}

export { GATE_MAX, GATE_MIN };

function readTime(raw: unknown): ChannelTime {
  // Los proyectos de antes no lo tienen.
  const t = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
  const gate = typeof t.gate === 'number' ? number(t.gate, GATE_MIN, GATE_MAX, GATE_MAX) : undefined;
  return { swing: number(t.swing, 0, 1, 1), shift: number(t.shift, 0, 1, 0), ...(gate !== undefined && { gate }) };
}

/** Los ajustes de un canal guardado, como los quiere `Channel.restore`. */
export function settingsOf({ id: _, sample: __, params, ...settings }: ChannelState): ChannelSettings {
  return { ...settings, params: { ...params, ...readCut({ ...params }) } };
}

/** Los cuatro canales de fábrica y un patrón vacío. */
export function defaultProject(): ProjectState {
  return {
    version: PROJECT_VERSION, bpm: 130, volume: 1, swing: 0, pitch: 0,
    channels: ['Kick', 'Clap', 'Hat', 'Snare'].map((name, i) => ({
      id: i + 1, sample: `kit:${name}`, name, color: undefined, volume: 0.78, pan: 0, muted: false, mixerTrack: i + 1,
      pitch: 0, pitchRange: 2, fineTune: 0, fx: defaultSampleFx(), time: STRAIGHT, noteFx: NO_NOTE_FX, params: { ...DEFAULTS, ...packCut(DEFAULTS) },
    })),
    patterns: [{ id: 1, name: '', color: undefined, notes: {} }],
    lastPattern: 1, clips: [], mutedTracks: [], tracks: [], info: {}, lanes: {}, mixer: [], links: [],
  };
}

/**
 * Lee un proyecto que puede venir de cualquier sitio. Los valores raros se corrigen, para que un
 * archivo ajeno no pueda romper la interfaz; si la estructura no es la de un proyecto, lanza.
 */
export function readProject(raw: unknown, version = object(raw).version): ProjectState {
  if (!Number.isSafeInteger(version) || (version as number) < 1 || (version as number) > PROJECT_VERSION) {
    throw new Error(`Proyecto de una versión desconocida: ${String(version)}`);
  }
  const p = object(migrate(object(raw), version as number, STEPS));
  const channels = list(p.channels).map((raw): ChannelState => {
    const c = object(raw);
    const params = object(c.params);
    return {
      id: id(c.id), sample: text(c.sample), name: text(c.name), color: color(c.color),
      volume: number(c.volume, 0, 1, 0.78), pan: number(c.pan, -1, 1, 0), muted: c.muted === true,
      mixerTrack: Math.round(number(c.mixerTrack, 0, TRACKS - 1, 0)),
      pitch: number(c.pitch, -1, 1, 0), pitchRange: number(c.pitchRange, 1, 48, 2), fineTune: number(c.fineTune, -100, 100, 0),
      fx: readSampleFx(c.fx), ...(readStretch(c.stretch) && { stretch: readStretch(c.stretch) }), ...(readTuned(c.tuned) && { tuned: readTuned(c.tuned) }), synth: readSynth(c.synth), visual: readVisual(c.visual), midi: readMidiOut(c.midi), time: readTime(c.time), noteFx: readNoteFx(c.noteFx),
      ...(Number.isInteger(c.midiIn) && (c.midiIn as number) >= 0 && (c.midiIn as number) < 16 && { midiIn: c.midiIn as number }),
      ...(readPads(c.pads).length > 0 && { pads: readPads(c.pads) }),
      ...(readMark(c.preset) && { preset: readMark(c.preset) }),
      ...(text(c.group ?? '') && { group: text(c.group) }),
      ...(typeof c.receives === 'number' && Number.isSafeInteger(c.receives) && { receives: c.receives }),
      params: {
        root: number(params.root, 0, 127, DEFAULTS.root),
        ...packCut(readCut(params)),
        tune: number(params.tune, -200, 200, 0),
        envelopeOn: params.envelopeOn === true,
        cutSelf: params.cutSelf === true,
        cutGroup: Math.round(number(params.cutGroup, 0, MAX_GROUP, 0)), cutBy: Math.round(number(params.cutBy, 0, MAX_GROUP, 0)),
        polyphony: Math.round(number(params.polyphony, 0, MAX_POLYPHONY, 0)),
        declick: DECLICK_MODES.find((mode) => mode === params.declick) ?? DEFAULTS.declick,
        ...readZone(params),
        mainPitch: params.mainPitch !== false,
        envelope: readEnvelope(object(params.envelope), DEFAULTS.envelope),
        shape: readShape(params.shape === undefined ? {} : object(params.shape)),
      },
    };
  });
  const channelIds = new Set(channels.map((c) => String(c.id)));
  const patterns = list(p.patterns).map((raw): PatternState => {
    const { id: key, name, color: tint, notes, words, lanes, length } = object(raw);
    const written = Object.entries(object(words ?? {})).filter((w): w is [string, string] => channelIds.has(w[0]) && typeof w[1] === 'string' && w[1] !== '')
      .map(([channel, w]) => [channel, w.slice(0, MAX_LYRICS)]);
    const moves = readLanes(lanes);
    const fixed = typeof length === 'number' && Number.isInteger(length) && length >= 1 && length <= MAX_STEPS;
    return {
      ...(Object.keys(moves).length > 0 && { lanes: moves }),
      ...(fixed && { length }),
      ...(written.length > 0 && { words: Object.fromEntries(written) as Record<string, string> }),
      ...(readCurve(object(raw).curve) && { curve: readCurve(object(raw).curve) }),
      // Antes el nombre automático se guardaba escrito, en español.
      id: id(key), name: name === `Patrón ${String(key)}` ? '' : text(name), color: color(tint),
      notes: Object.fromEntries(Object.entries(object(notes)).filter(([channel]) => channelIds.has(channel))
        .map(([channel, all]) => [channel, list(all).map(readNote)])),
    };
  });
  const patternIds = new Set(patterns.map((x) => x.id));
  if (patterns.length === 0 || patternIds.size !== patterns.length || channelIds.size !== channels.length) {
    throw new Error('El proyecto está dañado');
  }
  return {
    version: PROJECT_VERSION,
    bpm: number(p.bpm, 10, 522, 130),
    volume: number(p.volume, 0, 1, 1),
    swing: number(p.swing, 0, 1, 0),
    ...(p.crossfade === true && { crossfade: true as const }),
    pitch: Math.round(number(p.pitch, -MAIN_PITCH, MAIN_PITCH, 0)),
    channels, patterns,
    lastPattern: Math.max(number(p.lastPattern, 1, 1e9, 1), ...patternIds),
    ...readArrangement(p, patternIds, channelIds),
    ...readOthers(p.arrangements, patternIds, channelIds),
    ...(readLyrics(p.lyrics).length > 0 && { lyrics: readLyrics(p.lyrics) }),
    info: readInfo(p.info),
    mixer: list(p.mixer).map(object).map(readTrack),
    links: readLinks(p.links),
    ...(readFollows(p.follows).length > 0 && { follows: readFollows(p.follows) }),
    ...(readKey(p.key) && { key: readKey(p.key) }),
    ...(readPlaces(p.windows) && { windows: readPlaces(p.windows) }),
    ...(p.jam !== undefined && { jam: readJam(p.jam) }),
    ...(readOpen(p.open) && { open: readOpen(p.open) }),
    // Los de antes no lo dicen: si hay algo en el playlist, es una canción.
    ...(p.mode === 'song' || p.mode === 'pattern' ? { mode: p.mode } : list(p.clips).length > 0 && { mode: 'song' as const }),
  };
}

/** Lo del playlist. Los clips de un patrón o un canal que ya no está se saltan. */
function readArrangement(p: Record<string, unknown>, patterns: ReadonlySet<number>, channels: ReadonlySet<string>): ArrangementState {
  const markers = readMarkers(p.markers);
  return {
    clips: list(p.clips).map(object).filter((c) => patterns.has(c.pattern as number) || channels.has(String(c.audio))).map((c): ClipState => ({
      track: Math.round(number(c.track, 0, 99, 0)),
      start: Math.round(number(c.start, 0, 1e5, 0)),
      ...(c.length !== undefined && { length: number(c.length, 1, 1e5, 16) }),
      ...(c.muted === true && { muted: true }),
      ...(patterns.has(c.pattern as number)
        ? { pattern: c.pattern as number, ...(Math.round(number(c.offset, 0, 1e5, 0)) > 0 && { offset: Math.round(number(c.offset, 0, 1e5, 0)) }), ...(c.repeats === true && { repeats: true as const }) }
        : { audio: c.audio as number, seconds: number(c.seconds, 0, 1e5, 0), ...(number(c.skip, 0, 1e5, 0) > 0 && { skip: number(c.skip, 0, 1e5, 0) }),
          ...(number(c.gain, 0, MAX_CLIP_GAIN, 1) !== 1 && { gain: number(c.gain, 0, MAX_CLIP_GAIN, 1) }),
          ...(number(c.fadeIn, 0, 1e5, 0) > 0 && { fadeIn: number(c.fadeIn, 0, 1e5, 0) }), ...(number(c.fadeOut, 0, 1e5, 0) > 0 && { fadeOut: number(c.fadeOut, 0, 1e5, 0) }),
          ...(Number.isSafeInteger(c.take) && (c.take as number) > 0 && { take: c.take as number }) }),
    })),
    mutedTracks: list(p.mutedTracks).map((t) => number(t, 0, 99, 0)),
    tracks: list(p.tracks ?? []).map(object).filter((t) => Number.isInteger(t.track) && (t.track as number) >= 0 && (t.track as number) < 100)
      .map((t) => ({ track: t.track as number, name: text(t.name ?? ''), ...(color(t.color) && { color: color(t.color) }),
        ...(t.child === true && t.track !== 0 && { child: true as const }), ...(t.folded === true && { folded: true as const }) }))
      .filter((t) => t.name || t.color || t.child || t.folded),
    ...(markers.length > 0 && { markers }),
    lanes: readLanes(p.lanes),
  };
}

/** Las que caben: de más, un archivo ajeno podría llenar la memoria. */
const MAX_ARRANGEMENTS = 50;
/** Las demás disposiciones. Una que no se entienda queda vacía. */
function readOthers(raw: unknown, patterns: ReadonlySet<number>, channels: ReadonlySet<string>): Pick<ProjectState, 'arrangements'> {
  if (typeof raw !== 'object' || raw === null) return {};
  const { at, name, others } = raw as Record<string, unknown>;
  const all = (Array.isArray(others) ? others : []).slice(0, MAX_ARRANGEMENTS).map((a: unknown) => {
    const from = typeof a === 'object' && a !== null ? a as Record<string, unknown> : {};
    const lists = Object.fromEntries(['clips', 'mutedTracks', 'tracks'].map((key) => [key, Array.isArray(from[key]) ? from[key] : []]));
    return { name: typeof from.name === 'string' ? from.name : '', ...readArrangement({ ...from, ...lists }, patterns, channels) };
  });
  const own = typeof name === 'string' ? name : '';
  return all.length > 0 || own ? { arrangements: { at: Math.round(number(at, 0, all.length, 0)), name: own, others: all } } : {};
}

function readNote(raw: unknown): PackedNote {
  const [start, length, note, fine, velocity, pan, chance, said, slide] = list(raw);
  return packNote(unpackNote([
    number(start, 0, MAX_STEPS - 0.01, 0), number(length, 0, MAX_STEPS, 0), Math.round(number(note, 0, 127, 60)),
    number(fine, -100, 100, 0), number(velocity, 0, 1, 0.78), number(pan, -1, 1, 0),
    chance === undefined ? 1 : number(chance, 0, 1, 1), typeof said === 'string' ? said.trim().slice(0, MAX_SYLLABLE) : '', slide === 1 ? 1 : undefined,
  ]));
}

function object(x: unknown): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) throw new Error('El proyecto está dañado');
  return x as Record<string, unknown>;
}

function list(x: unknown): unknown[] {
  if (!Array.isArray(x)) throw new Error('El proyecto está dañado');
  return x;
}

function id(x: unknown): number {
  if (!Number.isSafeInteger(x) || (x as number) < 1) throw new Error('El proyecto está dañado');
  return x as number;
}

/** Lo más largo que se guarda de lo que canta un canal en un patrón. */
const MAX_LYRICS = 20_000;

/** Lo que llega el tono general, en centésimas, hacia arriba y hacia abajo. */
export const MAIN_PITCH = 1200;

/** La zona de teclas. Al revés, todas. */
function readZone(params: Readonly<Record<string, unknown>>): Pick<SamplerParams, 'keyFrom' | 'keyTo'> {
  const keyFrom = Math.round(number(params.keyFrom, 0, 127, 0));
  const keyTo = Math.round(number(params.keyTo, 0, 127, 127));
  return keyFrom <= keyTo ? { keyFrom, keyTo } : { keyFrom: 0, keyTo: 127 };
}

const number = (x: unknown, min: number, max: number, otherwise: number) =>
  (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : otherwise);
