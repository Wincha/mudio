import { transposeChord } from './chords.ts';
import type { Marker } from './markers.ts';
import type { ChannelState, PackedNote, ProjectState } from './project-state.ts';
import { guessRole } from './session.ts';
import { NO_STRETCH } from './stretch.ts';

/** Subir o bajar una canción entera: las notas, los audios, los acordes y la tonalidad. La batería se queda. Puro. */

/** Hasta dónde, en semitonos. */
export const TRANSPOSE_MAX = 12;

/** Lo que no toca notas y no se llama como ninguna pieza de las de `guessRole`. */
const NOISES = /drum|bater|\bcrash|\bride\b|\bsplash|\bchina\b|\bloops?\b|\bbreaks?\b|\bfx\b|noise|ruido/i;
const PITCHED = new Set(['bass', 'chords']);
export const VOICES = /vo[zcx]|voice|vocal|canto|sing|cant/i;

/** Si es batería o ruido, que suena mal a otro tono. */
export function isDrums({ name, synth, midi }: Pick<ChannelState, 'name' | 'synth' | 'midi'>): boolean {
  if (synth && synth.id !== 'multi') return synth.id === 'kick' || synth.id === 'drum';
  if (midi) return midi.channel === 9;
  const role = guessRole(name);
  return role ? !PITCHED.has(role) : NOISES.test(name);
}

/** Los canales que se pueden transportar: los que suenan. */
export const movable = ({ channels }: ProjectState): ChannelState[] => channels.filter((c) => !c.visual);

/** Los que se transportan si nadie dice otra cosa. */
export const tuneful = (state: ProjectState): number[] => movable(state).filter((c) => !isDrums(c) && c.params.slices.length === 0).map((c) => c.id);

/** Lo que se sale, una octava más allá. */
function fold(value: number, min: number, max: number): number {
  let v = value;
  while (v > max) v -= 12;
  while (v < min) v += 12;
  return v;
}

export function transposeProject(state: ProjectState, by: number, channels: readonly number[]): ProjectState {
  if (by === 0) return state;
  const chosen = new Set(channels);
  const others = state.arrangements?.others ?? [];
  const recorded = new Set([state, ...others].flatMap((a) => a.clips.flatMap((c) => (c.audio === undefined ? [] : [c.audio]))));
  /** Aquí la nota no es un tono: es un audio, o dice qué trozo suena. Se mueve el sample. */
  const bySample = (c: ChannelState) => recorded.has(c.id) || c.params.slices.length > 0;
  const moved = new Set(movable(state).filter((c) => chosen.has(c.id) && !bySample(c)).map((c) => c.id));

  const channel = (c: ChannelState): ChannelState => {
    if (!chosen.has(c.id) || c.visual) return c;
    if (bySample(c)) {
      const before = c.stretch ?? { ...NO_STRETCH, mode: VOICES.test(c.name) ? 'voice' as const : 'music' as const };
      const stretch = { ...before, shift: fold(before.shift + by, -24, 24) };
      if (stretch.shift !== 0 || stretch.time !== 1 || stretch.bpm !== 0) return { ...c, stretch };
      const { stretch: _, ...plain } = c;
      return plain;
    }
    const { keyFrom, keyTo } = c.params;
    if (keyFrom === 0 && keyTo === 127) return c;
    // Un extremo que no recorta sigue sin recortar.
    const edge = (key: number, free: number) => (key === free ? free : Math.min(127, Math.max(0, key + by)));
    return { ...c, params: { ...c.params, keyFrom: edge(keyFrom, 0), keyTo: edge(keyTo, 127) } };
  };
  const notes = (all: Record<string, PackedNote[]>) => Object.fromEntries(Object.entries(all).map(([id, list]) => [id, moved.has(Number(id))
    ? list.map((n) => n.with(2, fold(n[2] + by, 0, 127)) as PackedNote) : list]));
  const marks = <T extends { markers?: Marker[] }>(a: T): T => (a.markers
    ? { ...a, markers: a.markers.map((m) => (m.kind === 'chord' ? { ...m, name: transposeChord(m.name, by) } : m)) } : a);

  return {
    ...marks(state),
    channels: state.channels.map(channel),
    patterns: state.patterns.map((p) => ({ ...p, notes: notes(p.notes) })),
    ...(state.arrangements && { arrangements: { ...state.arrangements, others: others.map(marks) } }),
    ...(state.key && { key: { ...state.key, root: (((state.key.root + by) % 12) + 12) % 12 } }),
  };
}
