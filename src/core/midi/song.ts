import { guessRole, type Role } from '../session.ts';
import { channelTarget, mainTarget, packLanes, type Point } from '../automation.ts';
import { arrange } from '../export.ts';
import { LANGUAGES, type Language } from '../languages.ts';
import { hold, MAX_SYLLABLE } from '../speech.ts';
import type { SynthState } from '../synth.ts';
import { COMMON, UNITS, barSteps, MAX_BEATS, sortMarkers, type Marker } from '../markers.ts';
import type { Pad } from '../pads.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEP_NOTE, type PatternNote } from '../notes.ts';
import { defaultProject, type ChannelState, type ClipState, type PackedNote, type PatternState, type ProjectState } from '../project-state.ts';
import { EMPTY } from '../sample-library.ts';
import type { ChannelSound } from '../session.ts';
import { eventsIn } from '../step-sequencer.ts';
import { markOf, synthPreset, type SynthPresetName } from '../synth-presets.ts';
import { bpmOf, fractionOfBpm, TEMPO_MAX, TEMPO_MIN } from '../tempo.ts';
import { DRUMS, type MidiFile, type MidiFileNote, type MidiLevel, type MidiPart } from './file.ts';
import { programOf, soundOf } from './programs.ts';

/** De un archivo MIDI a una canción y al revés. Un archivo MIDI solo lleva notas: los sonidos se eligen aquí. Puro. */

/** Los timbales se hacen con el bombo de fábrica, estas notas más arriba que en la lista. */
const TOM = STEP_NOTE - 38;
type Piece = 'Kick' | 'Snare' | 'Clap' | 'Hat' | 'Open Hat' | 'Shaker' | 'Toms';
/** Las piezas de la batería General MIDI, y a qué nota suena cada una. */
const PIECES: Readonly<Record<number, Piece>> = {
  35: 'Kick', 36: 'Kick', 37: 'Snare', 38: 'Snare', 39: 'Clap', 40: 'Snare', 42: 'Hat', 44: 'Hat', 46: 'Open Hat',
  41: 'Toms', 43: 'Toms', 45: 'Toms', 47: 'Toms', 48: 'Toms', 50: 'Toms',
  49: 'Open Hat', 51: 'Open Hat', 52: 'Open Hat', 53: 'Open Hat', 55: 'Open Hat', 57: 'Open Hat', 59: 'Open Hat',
};
/** Al revés, para escribir los de fábrica. */
const DRUM_NOTES: Readonly<Record<string, number>> = { Kick: 36, Snare: 38, Clap: 39, Hat: 42, 'Open Hat': 46, Shaker: 70 };
/** De un sintetizador de batería solo se sabe lo que dice su nombre. */
const ROLE_NOTES: Partial<Record<Role, number>> = { kick: 36, snare: 38, clap: 39, hat: 42, open: 46, perc: 70 };

/** Lo que suma un canal de más se baja en el volumen general, para no aplastar la mezcla. */
const ROOM = 4;
const round = (x: number) => Math.round(x * 1e4) / 1e4;

interface Voice { name: string; sound: ChannelSound; program?: number; volume: number; levels?: MidiLevel[]; pan: number; hat?: boolean; notes: PackedNote[] }

/** Con qué voz se canta, según lo alta que vaya. */
const singerOf = (notes: readonly MidiFileNote[]): SynthPresetName => {
  const middle = notes.map((n) => n.note).sort((a, b) => a - b)[notes.length >> 1];
  return middle >= 67 ? 'voice.soprano' : middle >= 60 ? 'voice.ballad' : middle >= 53 ? 'voice.tenor' : 'voice.baritone';
};

function voicesOf(part: MidiPart, title: string, language: Language): Voice[] {
  const { volume = 100, pan = 64, levels } = part;
  const look = { volume: levels?.[0].step === 0 ? levels[0].value : volume / 127, levels, pan: Math.max(-1, (pan - 64) / 63) };
  const pack = ({ start, velocity, text }: MidiFileNote, length: number, note: number): PackedNote =>
    [round(start), length, note, 0, Math.round((velocity / 127) * 1000) / 1000, 0, ...(text ? [1, text] as [number, string] : [] as [])];
  if (part.notes.some((n) => n.text)) {
    // La nota sin sílaba sostiene la vocal de la de antes.
    let last = '';
    const notes = part.notes.map((n) => {
      if (n.text) last = hold(n.text, language);
      return { ...n, text: n.text?.slice(0, MAX_SYLLABLE) ?? (last || undefined) };
    });
    return [{ ...look, name: part.name || title, sound: singerOf(part.notes), notes: notes.map((n) => pack(n, Math.max(0.05, round(n.length)), n.note)) }];
  }
  if (part.channel !== DRUMS) {
    return [{ ...look, name: part.name || title, sound: soundOf(part.program), program: part.program, notes: part.notes.map((n) => pack(n, Math.max(0.05, round(n.length)), n.note)) }];
  }
  const pieces = Map.groupBy(part.notes, (n) => PIECES[n.note] ?? 'Shaker');
  return [...pieces].map(([piece, notes]) => ({
    ...look, name: piece, sound: piece === 'Toms' ? 'kit:Kick' : `kit:${piece}`, hat: piece.endsWith('Hat'),
    notes: notes.map((n) => pack(n, 0, piece === 'Toms' ? n.note + TOM : STEP_NOTE)),
  }));
}

/** Ese sonido; si canta, en su idioma. */
function soundIn(name: SynthPresetName, language: number): SynthState {
  const synth = synthPreset(name);
  return synth.id === 'voice' ? { ...synth, params: { ...synth.params, language } } : synth;
}

/** Lo que tocan esas partes, para un canal y un patrón. `cut`: había más de lo que cabe. */
export function notesOf(parts: readonly MidiPart[]): { notes: PatternNote[]; cut: boolean } {
  const found = new Map<string, PatternNote>();
  let cut = false;
  for (const n of parts.flatMap((p) => p.notes).sort((a, b) => a.start - b.start || a.note - b.note)) {
    const start = round(n.start);
    if (start >= MAX_STEPS) {
      cut = true;
      continue;
    }
    const length = Math.min(MAX_STEPS - start, Math.max(0.05, round(n.length)));
    const velocity = Math.round((n.velocity / 127) * 1000) / 1000;
    // La misma nota en dos partes a la vez sería una sola tecla.
    const same = found.get(`${start} ${n.note}`);
    if (same) Object.assign(same, { length: Math.max(same.length, length), velocity: Math.max(same.velocity, velocity) });
    else found.set(`${start} ${n.note}`, { start, length, note: n.note, fine: 0, velocity, pan: 0 });
  }
  return { notes: [...found.values()], cut };
}

/**
 * La canción de un archivo MIDI: un canal por pista, o por pieza en la batería, con el sonido que más se le parece, y
 * sus notas en patrones de los compases que quepan. El tempo y los compases van donde cambian.
 */
export function midiToProject(file: MidiFile, title: string, language: string = 'es'): ProjectState {
  // En un idioma que la voz no sabe, en castellano.
  const spoken = Math.max(0, LANGUAGES.indexOf(language as Language));
  const base = defaultProject();
  const [template] = base.channels;
  // Uno por pista del playlist.
  const voices = file.parts.flatMap((part, i) => voicesOf(part, `MIDI ${i + 1}`, LANGUAGES[spoken])).slice(0, 100);
  if (voices.length === 0) throw new Error('El archivo MIDI no tiene notas');

  const meters = file.meters.filter(({ beats, unit }) => beats >= 1 && beats <= MAX_BEATS && UNITS.some((u) => u === unit));
  const opening = meters.findLast((m) => m.step === 0) ?? COMMON;
  const plain = meters.every((m) => m.beats === COMMON.beats && m.unit === COMMON.unit);
  const bar = barSteps(opening);
  const span = bar * Math.floor(MAX_STEPS / bar);

  const channels = voices.map(({ name, sound, program, volume, pan, hat }, i): ChannelState => ({
    ...template, id: i + 1, name, volume, pan, mixerTrack: i + 1,
    ...(sound.startsWith('kit:') ? { sample: sound } : { sample: EMPTY, synth: soundIn(sound as SynthPresetName, spoken), preset: { ...markOf(sound as SynthPresetName), ...(program !== undefined && { program }) } }),
    // El charles cerrado calla al abierto.
    ...(hat && { params: { ...template.params, cutGroup: 1, cutBy: 1 } }),
  }));
  const patterns: PatternState[] = [];
  const clips: ClipState[] = [];
  voices.forEach(({ name, notes }, track) => {
    const pieces = [...Map.groupBy(notes, (n) => Math.floor(n[0] / span))].sort((a, b) => a[0] - b[0]);
    for (const [k, inside] of pieces) {
      const id = patterns.length + 1;
      const own = inside.map(([start, ...rest]): PackedNote => [round(start - k * span), ...rest]);
      const end = Math.max(...own.map(([start, length]) => start + Math.max(length, 1)));
      const length = Math.min(span, Math.ceil(end / bar - 1e-6) * bar);
      patterns.push({ id, name: pieces.length > 1 ? `${name} ${k + 1}` : name, color: undefined, length, notes: { [track + 1]: own } });
      clips.push({ pattern: id, track, start: k * span });
    }
  });

  const tempos = (file.tempos.length > 0 ? file.tempos : [{ step: 0, bpm: 120 }])
    .map(({ step, bpm }) => ({ step, bpm: Math.min(TEMPO_MAX, Math.max(TEMPO_MIN, Math.round(bpm))) }));
  // El que suena al empezar: antes de decirlo, un archivo MIDI va a 120.
  const bpm = tempos.findLast((x) => x.step === 0)?.bpm ?? 120;
  const later = tempos.filter((x) => x.step > 0);
  const points: Point[] = [[0, fractionOfBpm(bpm)], ...later.map(({ step, bpm }): Point => [round(step), fractionOfBpm(bpm)])];
  const markers = sortMarkers([...(plain ? [] : meters.map(({ step, beats, unit }): Marker => ({ step: Math.round(step), kind: 'meter', name: '', beats, unit }))),
    ...(file.markers ?? []).map((m) => ({ ...m, step: Math.round(m.step) }))]);
  return {
    ...base, bpm, volume: Math.min(1, Math.sqrt(ROOM / voices.length)), channels, patterns, clips, lastPattern: patterns.length,
    lanes: packLanes(new Map([
      ...(later.length > 0 ? [[mainTarget('tempo'), points] as const] : []),
      ...voices.flatMap(({ levels }, i) => (levels ? [[channelTarget(i + 1, 'volume'), levels.map(({ step, value }): Point => [round(step), value])] as const] : [])),
    ])),
    ...(markers.length > 0 && { markers }),
    ...(file.key && { key: file.key }),
    info: { title: file.title || title, ...(file.author && { author: file.author }) },
  };
}

const seven = (x: number) => Math.min(127, Math.max(0, Math.round(x)));

type Drums = Pick<ChannelState, 'synth' | 'sample' | 'name'>;
/** La pieza de batería que es un canal, en General MIDI. Nada si toca notas. */
const drumOf = ({ synth, sample, name }: Drums) => (synth
  ? (synth.id === 'kick' || synth.id === 'drum' ? ROLE_NOTES[guessRole(name, synth.id) ?? 'perc'] : undefined) : DRUM_NOTES[sample.replace(/^kit:/, '')]);
/** Y la que suena con esa nota: el bombo de fábrica, a otra altura, es un timbal. */
export function drumNote(c: Drums, note: number): number | undefined {
  const drum = drumOf(c);
  return drum !== undefined && c.sample === 'kit:Kick' && note !== STEP_NOTE ? note - TOM : drum;
}

/** Las notas que manda una batería por cada pieza, en General MIDI: con el borde de la caja y el pedal del charles. */
const KIT: readonly (readonly [RegExp | Role, readonly number[]])[] = [
  [/crash|splash|china/i, [49, 52, 55, 57]], [/ride/i, [51, 53, 59]], [/\btoms?\b/i, [41, 43, 45, 47, 48, 50]],
  ['kick', [35, 36]], ['snare', [37, 38, 40]], ['clap', [39]], ['hat', [42, 44]], ['open', [26, 46]], ['perc', [54, 56, 69, 70]],
];
/** Los pads de cada canal con una batería que siga General MIDI. Cada pieza, al primero que la toque; lo que no es batería no cambia. */
export function generalPads(channels: readonly (Drums & { pads?: readonly Pad[] })[], channel = DRUMS): Pad[][] {
  const taken = new Set<unknown>();
  return channels.map(({ name, synth, pads = [] }) => {
    const role = guessRole(name, synth?.id);
    const piece = synth && synth.id !== 'kick' && synth.id !== 'drum' ? undefined : KIT.find(([is]) => (typeof is === 'string' ? is === role : is.test(name)));
    if (!piece) return [...pads];
    if (taken.has(piece)) return [];
    taken.add(piece);
    return piece[1].map((note) => ({ channel, note }));
  });
}

/** Lo que tocan los canales en la canción, o en un patrón, para un archivo MIDI. Lo silenciado y lo que no son notas, no. */
export function projectToMidi(state: ProjectState, title: string, pattern?: number): MidiFile {
  const { song, parts, moves } = arrange(state, pattern, false);
  // El 9 es de la batería.
  let next = 0;
  const free = () => {
    const channel = next;
    next = (next + (next === DRUMS - 1 ? 2 : 1)) % 16;
    return channel;
  };
  const played = state.channels.flatMap((c, i): MidiPart[] => {
    if (c.muted || c.visual) return [];
    const { sequence } = parts[i];
    const drum = drumOf(c);
    const notes: MidiFileNote[] = [];
    eventsIn(sequence, 0, song.length, (start, at) => {
      const [, length, note, gain, , , , slide] = sequence.events.subarray(at);
      if (slide) return;
      notes.push({
        start, length: length || 1, note: seven(drumNote(c, note) ?? note),
        velocity: Math.max(1, seven(gain * DEFAULT_VELOCITY * 127)),
      });
    });
    if (notes.length === 0) return [];
    // El volumen que se mueve va como expresión, sobre el más alto al que llega.
    const moved = moves.lanes.get(channelTarget(c.id, 'volume')) ?? [];
    const levels = moved.length === 0 ? undefined : [...(moved[0][0] > 0 ? [{ step: 0, value: c.volume }] : []), ...moved.map(([step, value]) => ({ step: Math.max(0, step), value }))];
    return [{
      name: c.name, channel: drum === undefined ? free() : DRUMS, program: drum === undefined ? programOf(c) : 0,
      volume: seven((levels ? Math.max(...levels.map((x) => x.value)) : c.volume) * 127), ...(levels && { levels }), pan: seven(64 + c.pan * 63), notes,
    }];
  });
  const tempo = moves.lanes.get(mainTarget('tempo')) ?? [];
  const meters = pattern === undefined ? (state.markers ?? []).flatMap(({ kind, step, beats, unit }) => (kind === 'meter' && beats && unit ? [{ step, beats, unit }] : [])) : [];
  return {
    title, parts: played,
    tempos: [{ step: 0, bpm: state.bpm }, ...tempo.map(([step, v]) => ({ step: Math.ceil(step), bpm: Math.round(bpmOf(v)) }))],
    meters: meters[0]?.step === 0 ? meters : [{ step: 0, ...COMMON }, ...meters],
  };
}
