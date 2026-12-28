import { patternLength } from './notes.ts';
import { packNote, unpackNote, type ProjectState } from './project-state.ts';
import { guessRole, type Role } from './session.ts';

// Las canciones de fábrica se escriben por partes (intro, estribillo…), con todos sus instrumentos. Aquí se reparten como
// las montaría quien compone: cada instrumento en su pista del playlist, con sus patrones cortos, y la batería que remata
// al final de cada frase. Las partes quedan como marcadores, que en directo son escenas.

type Note = ReturnType<typeof unpackNote>;
/** Una parte de la canción: dónde empieza, lo que dura y lo que toca en ella cada canal. */
interface Part { name: string; start: number; steps: number; notes: Map<number, Note[]> }
interface Block { start: number; steps: number; notes: Note[]; key: string }

/** Uno por instrumento, para sus patrones y su pista; dos vecinos no se parecen. */
const COLORS = ['#ff8f70', '#8fbcff', '#ffc857', '#7fdcb5', '#e79bf0', '#f2a65a', '#9fe0d6', '#ff9db0', '#c3d968', '#b9a4ff'];
/** Las frases son de cuatro compases. */
const PHRASE = 4;
/** Los golpes de más, en pasos del último compás: al acabar una frase, y al acabar una parte de varias. */
const TURNS: Partial<Record<Role, { small: number[]; big: number[]; force: number }>> = {
  kick: { small: [14], big: [10, 14], force: 1 },
  clap: { small: [15], big: [10, 14, 15], force: 0.8 },
  snare: { small: [15], big: [10, 14, 15], force: 0.75 },
  hat: { small: [15], big: [12, 13, 14, 15], force: 0.8 },
};

function partsOf(state: ProjectState): Part[] {
  return state.clips.flatMap((c): Part[] => {
    const pattern = c.pattern && state.patterns.find((p) => p.id === c.pattern);
    if (!pattern) return [];
    const notes = new Map(Object.entries(pattern.notes).map(([id, all]) => [Number(id), all.map(unpackNote).sort((a, b) => a.start - b.start || a.note - b.note)]));
    return [{ name: pattern.name, start: c.start, steps: c.length ?? pattern.length ?? patternLength([...notes.values()]), notes }];
  }).sort((a, b) => a.start - b.start);
}

/** Lo que toca un canal de `from` a `to`, contado desde `from`. */
const inside = (notes: readonly Note[], from: number, to: number): Note[] =>
  notes.filter((n) => n.start >= from && n.start < to).map((n) => ({ ...n, start: n.start - from }));

/** Los golpes de más de un canal de batería al final de cada frase, si ese compás es como el de antes: si no, ya trae su remate. */
function turnsOf(notes: readonly Note[], steps: number, role: Role | undefined, bar: number): Note[] {
  const turn = role && TURNS[role];
  if (!turn || bar !== 16) return [];
  const added: Note[] = [];
  for (let end = PHRASE * bar; end <= steps; end += PHRASE * bar) {
    const last = inside(notes, end - bar, end);
    if (last.length === 0 || JSON.stringify(last) !== JSON.stringify(inside(notes, end - 2 * bar, end - bar))) continue;
    const at = end === steps && steps > PHRASE * bar ? turn.big : turn.small;
    for (const s of at) {
      if (last.some((n) => n.start === s)) continue;
      const like = last.at(-1)!;
      added.push({ ...like, start: end - bar + s, velocity: like.velocity * turn.force });
    }
  }
  return added;
}

/** Lo de una parte en trozos de esos pasos, más largos donde una nota pase de uno a otro. */
function blocksOf({ start, steps }: Part, notes: readonly Note[], size: number): Block[] {
  const blocks: Block[] = [];
  for (let from = 0; from < steps;) {
    let to = Math.min(steps, from + size);
    while (to < steps && notes.some((n) => n.start < to && n.start + n.length > to + 1e-6 && n.start >= from)) to = Math.min(steps, to + size);
    const own = inside(notes, from, to);
    if (own.length > 0) blocks.push({ start: start + from, steps: to - from, notes: own, key: JSON.stringify([to - from, own.map(packNote)]) });
    from = to;
  }
  return blocks;
}

/** Los trozos seguidos e iguales, juntos: un patrón que se repite. */
function runsOf(blocks: readonly Block[]): { block: Block; times: number }[] {
  const runs: { block: Block; times: number }[] = [];
  for (const block of blocks) {
    const last = runs.at(-1);
    if (last && last.block.key === block.key && last.block.start + last.block.steps * last.times === block.start) last.times++;
    else runs.push({ block, times: 1 });
  }
  return runs;
}

/**
 * El proyecto, con cada instrumento en sus patrones y en su pista. `fill`, cómo se llama un remate; sin él, no los pone.
 * `bar`, los pasos de un compás.
 */
export function splitDemo(state: ProjectState, fill?: string, bar = 16): ProjectState {
  const parts = partsOf(state);
  const out: ProjectState = { ...state, patterns: [], clips: [], tracks: [] };
  const names = new Set<string>();
  const nameFor = (base: string) => {
    let name = base;
    for (let i = 2; names.has(name) || (name !== base && state.channels.some((c) => c.name === name)); i++) name = `${base} ${i}`;
    names.add(name);
    return name;
  };

  out.channels = state.channels.map((channel, track) => {
    const color = COLORS[track % COLORS.length];
    const role = channel.visual ? undefined : guessRole(channel.name, channel.synth?.id);
    const added = new Set<string>();
    const played = parts.map((part) => {
      const written = part.notes.get(channel.id) ?? [];
      const turns = fill ? turnsOf(written, part.steps, role, bar) : [];
      for (const n of turns) added.add(`${part.start + n.start}`);
      return { part, notes: [...written, ...turns].sort((a, b) => a.start - b.start || a.note - b.note) };
    });
    // El tamaño que deja menos que mirar: pocos patrones, cortos, y pocos clips. Lo que remata, de compás en compás: así se ve dónde.
    const ways = (added.size > 0 ? [1, 2] : [1, 2, 4, 8, 16]).map((bars) => {
      const runs = runsOf(played.flatMap(({ part, notes }) => blocksOf(part, notes, bars * bar)));
      const kinds = new Map(runs.map(({ block }) => [block.key, block.steps / bar + 1]));
      return { runs, cost: runs.length / 4 + [...kinds.values()].reduce((a, b) => a + b, 0) };
    });
    const { runs } = ways.reduce((best, way) => (way.cost < best.cost ? way : best));

    const made = new Map<string, number>();
    for (const { block, times } of runs) {
      let id = made.get(block.key);
      if (id === undefined) {
        id = out.patterns.length + 1;
        made.set(block.key, id);
        const turned = block.notes.some((n) => added.has(`${block.start + n.start}`));
        out.patterns.push({
          id, name: nameFor(turned ? `${channel.name} + ${fill}` : channel.name), color, length: block.steps, notes: { [channel.id]: block.notes.map(packNote) },
        });
      }
      out.clips.push({ pattern: id, track, start: block.start, ...(times > 1 && { length: block.steps * times, repeats: true as const }) });
    }
    out.clips.push(...state.clips.filter((c) => c.audio === channel.id).map((c) => ({ ...c, track })));
    out.tracks.push({ track, name: channel.name, color });
    return { ...channel, color };
  });
  out.markers = [...parts.map((p) => ({ step: p.start, kind: 'jump' as const, name: p.name })), ...(state.markers ?? [])];
  return out;
}
