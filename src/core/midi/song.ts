import { guessRole, type Role } from '../session.ts';
import { mainTarget, packLanes, type Point } from '../automation.ts';
import { arrange } from '../export.ts';
import { COMMON, UNITS, barSteps, MAX_BEATS, type Marker } from '../markers.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEP_NOTE } from '../notes.ts';
import { defaultProject, type ChannelState, type ClipState, type PackedNote, type PatternState, type ProjectState } from '../project-state.ts';
import { EMPTY } from '../sample-library.ts';
import type { ChannelSound } from '../session.ts';
import { eventsIn } from '../step-sequencer.ts';
import { synthPreset, type SynthPresetName } from '../synth-presets.ts';
import type { SynthId } from '../synth.ts';
import { bpmOf, fractionOfBpm, TEMPO_MAX, TEMPO_MIN } from '../tempo.ts';
import { DRUMS, type MidiFile, type MidiFileNote, type MidiPart } from './file.ts';

/** De un archivo MIDI a una canción y al revés. Un archivo MIDI solo lleva notas: los sonidos se eligen aquí. Puro. */

/**
 * Un sonido por cada familia de ocho de la lista General MIDI: pianos, láminas, órganos, guitarras, bajos, cuerda, conjuntos,
 * metales, lengüetas, flautas, solistas, colchones, efectos, étnicos, percusión y ruidos.
 */
const FAMILIES: readonly SynthPresetName[] = [
  'trio.electric', 'wave.bells', 'trio.organ', 'guitar.steel', 'guitar.fingerBass', 'trio.strings', 'trio.strings', 'trio.supersaw',
  'trio.square', 'trio.soft', 'wave.syncLead', 'trio.clouds', 'wave.glass', 'guitar.koto', 'trio.marimba', 'trio.wind',
];
/** Los que se apartan de su familia. */
const PROGRAMS: Readonly<Record<number, SynthPresetName>> = {
  4: 'wave.tines', 5: 'wave.tines', 6: 'guitar.harp', 7: 'trio.marimba', 11: 'wave.tines', 12: 'trio.marimba', 13: 'trio.marimba', 15: 'guitar.mandolin',
  24: 'guitar.nylon', 26: 'guitar.jazz', 27: 'guitar.electric', 28: 'guitar.muted', 29: 'guitar.crunch', 30: 'guitar.rock', 31: 'guitar.lead',
  34: 'guitar.pickBass', 38: 'trio.sub', 39: 'wave.reese', 45: 'guitar.pizzicato', 46: 'guitar.harp', 52: 'voice.choir', 53: 'voice.pop', 54: 'voice.choir',
  80: 'trio.square', 81: 'wave.hyper', 105: 'guitar.banjo', 107: 'guitar.koto',
};
const soundOf = (program: number): SynthPresetName => PROGRAMS[program] ?? FAMILIES[program >> 3];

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
const PROGRAM_OF: Readonly<Record<SynthId, number>> = { trio: 81, wave: 81, guitar: 25, voice: 52, multi: 0, fm: 5, kick: 0, drum: 0, grain: 89 };

/** Lo que suma un canal de más se baja en el volumen general, para no aplastar la mezcla. */
const ROOM = 4;
const round = (x: number) => Math.round(x * 1e4) / 1e4;

interface Voice { name: string; sound: ChannelSound; volume: number; pan: number; hat?: boolean; notes: PackedNote[] }

function voicesOf(part: MidiPart, title: string): Voice[] {
  const { volume = 100, pan = 64 } = part;
  const look = { volume: volume / 127, pan: Math.max(-1, (pan - 64) / 63) };
  const pack = ({ start, velocity }: MidiFileNote, length: number, note: number): PackedNote =>
    [round(start), length, note, 0, Math.round((velocity / 127) * 1000) / 1000, 0];
  if (part.channel !== DRUMS) {
    return [{ ...look, name: part.name || title, sound: soundOf(part.program), notes: part.notes.map((n) => pack(n, Math.max(0.05, round(n.length)), n.note)) }];
  }
  const pieces = Map.groupBy(part.notes, (n) => PIECES[n.note] ?? 'Shaker');
  return [...pieces].map(([piece, notes]) => ({
    ...look, name: piece, sound: piece === 'Toms' ? 'kit:Kick' : `kit:${piece}`, hat: piece.endsWith('Hat'),
    notes: notes.map((n) => pack(n, 0, piece === 'Toms' ? n.note + TOM : STEP_NOTE)),
  }));
}

/**
 * La canción de un archivo MIDI: un canal por pista, o por pieza en la batería, con el sonido que más se le parece, y
 * sus notas en patrones de los compases que quepan. El tempo y los compases van donde cambian.
 */
export function midiToProject(file: MidiFile, title: string): ProjectState {
  const base = defaultProject();
  const [template] = base.channels;
  // Uno por pista del playlist.
  const voices = file.parts.flatMap((part, i) => voicesOf(part, `MIDI ${i + 1}`)).slice(0, 100);
  if (voices.length === 0) throw new Error('El archivo MIDI no tiene notas');

  const meters = file.meters.filter(({ beats, unit }) => beats >= 1 && beats <= MAX_BEATS && UNITS.some((u) => u === unit));
  const opening = meters.findLast((m) => m.step === 0) ?? COMMON;
  const plain = meters.every((m) => m.beats === COMMON.beats && m.unit === COMMON.unit);
  const bar = barSteps(opening);
  const span = bar * Math.floor(MAX_STEPS / bar);

  const channels = voices.map(({ name, sound, volume, pan, hat }, i): ChannelState => ({
    ...template, id: i + 1, name, volume, pan, mixerTrack: i + 1,
    ...(sound.startsWith('kit:') ? { sample: sound } : { sample: EMPTY, synth: synthPreset(sound as SynthPresetName) }),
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
  const markers: Marker[] = plain ? [] : meters.map(({ step, beats, unit }) => ({ step: round(step), kind: 'meter', name: '', beats, unit }));
  return {
    ...base, bpm, volume: Math.min(1, Math.sqrt(ROOM / voices.length)), channels, patterns, clips, lastPattern: patterns.length,
    lanes: later.length > 0 ? packLanes(new Map([[mainTarget('tempo'), points]])) : {},
    ...(markers.length > 0 && { markers }),
    info: { title: file.title || title },
  };
}

const seven = (x: number) => Math.min(127, Math.max(0, Math.round(x)));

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
    const drum = c.synth ? (c.synth.id === 'kick' || c.synth.id === 'drum' ? ROLE_NOTES[guessRole(c.name, c.synth.id) ?? 'perc'] : undefined) : DRUM_NOTES[c.sample.replace(/^kit:/, '')];
    const notes: MidiFileNote[] = [];
    eventsIn(sequence, 0, song.length, (start, at) => {
      const [, length, note, gain, , , , slide] = sequence.events.subarray(at);
      if (slide) return;
      notes.push({
        start, length: length || 1, note: seven(drum === undefined ? note : c.sample === 'kit:Kick' && note !== STEP_NOTE ? note - TOM : drum),
        velocity: Math.max(1, seven(gain * DEFAULT_VELOCITY * 127)),
      });
    });
    if (notes.length === 0) return [];
    return [{
      name: c.name, channel: drum === undefined ? free() : DRUMS, program: c.synth ? PROGRAM_OF[c.synth.id] : 0,
      volume: seven(c.volume * 127), pan: seven(64 + c.pan * 63), notes,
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
