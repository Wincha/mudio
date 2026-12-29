import { channelTarget, effectTarget, parseTarget, trackTarget, type PackedLanes } from './automation.ts';
import { paramsOf, type EffectState } from './effects.ts';
import { TRACKS, type TrackState } from './mixer.ts';
import { patternLength } from './notes.ts';
import { copyPlugin } from './plugins.ts';
import { unpackNote, type ChannelState, type PackedNote, type PatternState, type ProjectState } from './project-state.ts';

export interface Brought {
  /** Los canales de la otra canción que se quieren, por su identificador. */
  channels: readonly number[];
  /** Con sus notas y lo que se mueve solo, en patrones nuevos. */
  notes: boolean;
  /** Con sus pistas del mixer y las que estas usan. */
  effects: boolean;
}

/** Lo que dura un patrón, con todos sus canales. */
const lengthOf = (p: PatternState) => p.length ?? patternLength(Object.values(p.notes).map((notes) => notes.map(unpackNote)));

/** Las pistas de esos canales y las que reciben algo de ellas, en su orden. La general no: es la de cada canción. */
function tracksOf(channels: readonly ChannelState[], mixer: readonly TrackState[]): number[] {
  const found = new Set<number>();
  const add = (track: number) => {
    if (track === 0 || found.has(track)) return;
    found.add(track);
    for (const send of mixer.find((t) => t.track === track)?.sends ?? []) add(send.track);
  };
  for (const c of channels) add(c.mixerTrack);
  return [...found];
}

/** Las que no lleva ningún canal, no tienen nada puesto y no reciben de otra. */
function freeTracks({ channels, mixer }: ProjectState): number[] {
  const used = new Set([...channels.map((c) => c.mixerTrack), ...mixer.flatMap((t) => [t.track, ...t.sends.map((s) => s.track)])]);
  return Array.from({ length: TRACKS - 1 }, (_, i) => i + 1).filter((t) => !used.has(t));
}

/** Los ajustes de un efecto que son el número de otra pista. */
const listening = ({ id }: EffectState) => paramsOf(id).filter((p) => p.unit === 'track').map((p) => p.id);

/**
 * `into` con esos canales de `from` al final del rack. Todo lo que traen lleva números nuevos: no
 * cambia nada de lo que había. Donde no queden pistas del mixer, van a la general.
 */
export function bringChannels(into: ProjectState, from: ProjectState, { channels, notes, effects }: Brought): ProjectState {
  const chosen = from.channels.filter((c) => channels.includes(c.id));
  const last = Math.max(0, ...into.channels.map((c) => c.id));
  const ids = new Map(chosen.map((c, i) => [c.id, last + 1 + i]));
  const free = freeTracks(into);
  const wanted = effects ? tracksOf(chosen, from.mixer) : [...new Set(chosen.map((c) => c.mixerTrack).filter((t) => t > 0))];
  const tracks = new Map(wanted.flatMap((track, i): [number, number][] => (i < free.length ? [[track, free[i]]] : [])));

  /** El mismo mando con sus números de ahora, si ha venido. */
  const targetOf = (id: string): string | undefined => {
    const t = parseTarget(id);
    if (!t || 'main' in t) return undefined;
    if ('channel' in t) return ids.has(t.channel) ? channelTarget(ids.get(t.channel)!, t.param) : undefined;
    const track = effects ? tracks.get(t.track) : undefined;
    if (track === undefined) return undefined;
    return t.slot === undefined ? trackTarget(track, t.param) : effectTarget(track, t.slot, t.param);
  };
  const lanesOf = (lanes: PackedLanes = {}): PackedLanes => Object.fromEntries(Object.entries(lanes).flatMap(([id, points]) => {
    const target = targetOf(id);
    return target ? [[target, points]] : [];
  }));

  /** Lo que toca en un patrón: también lo del canal que escucha, si ese se queda. */
  const notesOf = (p: PatternState, { id, receives }: ChannelState): PackedNote[] => [
    ...p.notes[id] ?? [], ...(receives !== undefined && !ids.has(receives) ? p.notes[receives] ?? [] : []),
  ].sort((a, b) => a[0] - b[0]);
  let pattern = into.lastPattern;
  const patterns = (notes ? from.patterns : []).flatMap((p): PatternState[] => {
    const own = chosen.map((c) => [ids.get(c.id)!, notesOf(p, c)] as const).filter(([, all]) => all.length > 0);
    const lanes = lanesOf(p.lanes);
    const target = p.curve && targetOf(p.curve.target);
    if (own.length === 0 && Object.keys(lanes).length === 0 && !target) return [];
    const words = chosen.flatMap((c) => (p.words?.[c.id] ? [[ids.get(c.id)!, p.words[c.id]]] : []));
    const came: PatternState = {
      id: ++pattern, name: p.name, ...(p.color && { color: p.color }), notes: Object.fromEntries(own),
      ...(words.length > 0 && { words: Object.fromEntries(words) as Record<string, string> }),
      ...(Object.keys(lanes).length > 0 && { lanes }), ...(p.length && { length: p.length }),
      ...(target && { curve: { ...p.curve!, target } }),
    };
    // Si lo que lo alargaba se ha quedado, tiene que seguir durando lo mismo.
    const length = lengthOf(p);
    return [length === lengthOf(came) ? came : { ...came, length }];
  });

  const effectOf = (e: EffectState): EffectState => ({
    ...e, params: { ...e.params, ...Object.fromEntries(listening(e).map((id) => [id, tracks.get(e.params[id] ?? 0) ?? 0])) }, ...(e.plugin && { plugin: copyPlugin(e.plugin) }),
  });
  const mixer = (effects ? from.mixer : []).flatMap(({ input: _, ...t }): TrackState[] => {
    const track = tracks.get(t.track);
    if (track === undefined) return [];
    const sends = new Map(t.sends.map((s) => [tracks.get(s.track) ?? 0, s.level]));
    return [{ ...t, track, sends: [...sends].map(([track, level]) => ({ track, level })), effects: t.effects.map(effectOf) }];
  });
  const follows = (from.follows ?? []).flatMap((f) => {
    const [source, target] = [targetOf(f.source), targetOf(f.target)];
    return source && target ? [{ ...f, source, target }] : [];
  });

  return {
    ...into,
    channels: [...into.channels, ...chosen.map(({ receives, midiIn: _, pads: __, ...c }): ChannelState => ({
      ...c, id: ids.get(c.id)!, mixerTrack: tracks.get(c.mixerTrack) ?? 0,
      ...(receives !== undefined && ids.has(receives) && { receives: ids.get(receives)! }),
      ...(c.synth?.plugin && { synth: { ...c.synth, plugin: copyPlugin(c.synth.plugin) } }),
    }))],
    patterns: [...into.patterns, ...patterns], lastPattern: pattern,
    mixer: [...into.mixer, ...mixer],
    ...(follows.length > 0 && { follows: [...into.follows ?? [], ...follows] }),
  };
}
