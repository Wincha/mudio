import type { ProjectState } from './project-state.ts';

/** Lo que dice la lista del historial de cada paso. Solo datos: la interfaz lo traduce. */
export interface ChangeName {
  kind: 'start' | 'change' | 'tempo' | 'volume' | 'swing' | 'pitch' | 'key' | 'added' | 'removed' | 'order' | 'channel' | 'notes'
    | 'patternAdded' | 'patternRemoved' | 'pattern' | 'automation' | 'playlist' | 'mixer' | 'links' | 'info' | 'lyrics';
  /** Nombre del canal. */
  channel?: string;
  pattern?: { id: number; name: string };
  track?: { id: number; name: string };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Qué ha cambiado de un estado al siguiente. Si son varias cosas, la primera que se encuentra. */
export function describeChange(before: ProjectState, after: ProjectState): ChangeName {
  if (before.bpm !== after.bpm) return { kind: 'tempo' };
  if (before.volume !== after.volume) return { kind: 'volume' };
  if (before.swing !== after.swing) return { kind: 'swing' };
  if (before.pitch !== after.pitch) return { kind: 'pitch' };
  if (!same(before.key, after.key)) return { kind: 'key' };

  const channel = (id: string | number) => after.channels.find((c) => c.id === Number(id))?.name ?? '';
  const added = after.channels.find((c) => !before.channels.some((b) => b.id === c.id));
  if (added) return { kind: 'added', channel: added.name };
  const removed = before.channels.find((c) => !after.channels.some((a) => a.id === c.id));
  if (removed) return { kind: 'removed', channel: removed.name };
  if (before.channels.some((c, i) => c.id !== after.channels[i].id)) return { kind: 'order' };
  const changed = after.channels.find((c, i) => !same(c, before.channels[i]));
  if (changed) return { kind: 'channel', channel: changed.name };

  const pattern = ({ id, name }: { id: number; name: string }) => ({ id, name });
  const newPattern = after.patterns.find((p) => !before.patterns.some((b) => b.id === p.id));
  if (newPattern) return { kind: 'patternAdded', pattern: pattern(newPattern) };
  const gone = before.patterns.find((p) => !after.patterns.some((a) => a.id === p.id));
  if (gone) return { kind: 'patternRemoved', pattern: pattern(gone) };
  for (const p of after.patterns) {
    const old = before.patterns.find((b) => b.id === p.id)!;
    const ids = new Set([...Object.keys(old.notes), ...Object.keys(p.notes)]);
    const notes = [...ids].find((id) => !same(old.notes[id], p.notes[id]));
    if (notes !== undefined) return { kind: 'notes', channel: channel(notes), pattern: pattern(p) };
    if (!same(old.lanes ?? {}, p.lanes ?? {})) return { kind: 'automation', pattern: pattern(p) };
    if (!same({ ...old, notes: 0, lanes: 0 }, { ...p, notes: 0, lanes: 0 })) return { kind: 'pattern', pattern: pattern(p) };
  }

  if (before.crossfade !== after.crossfade || !same(before.clips, after.clips) || !same(before.mutedTracks, after.mutedTracks) || !same(before.tracks, after.tracks)
    || !same(before.markers ?? [], after.markers ?? []) || !same(before.arrangements, after.arrangements)) return { kind: 'playlist' };
  if (!same(before.lanes, after.lanes)) return { kind: 'automation' };
  const tracks = new Set([...before.mixer, ...after.mixer].map((t) => t.track));
  for (const id of [...tracks].sort((a, b) => a - b)) {
    const [old, now] = [before.mixer, after.mixer].map((all) => all.find((t) => t.track === id));
    if (!same(old, now)) return { kind: 'mixer', track: { id, name: (now ?? old)?.name ?? '' } };
  }
  if (!same(before.links, after.links)) return { kind: 'links' };
  if (!same(before.follows ?? [], after.follows ?? [])) return { kind: 'automation' };
  if (!same(before.info, after.info)) return { kind: 'info' };
  if (!same(before.lyrics ?? [], after.lyrics ?? [])) return { kind: 'lyrics' };
  return { kind: 'change' };
}
