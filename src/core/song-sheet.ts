/** La hoja de la canción para tocarla: la letra con los acordes encima, y los compases donde no se canta. Puro. */
import { transposeChord } from './chords.ts';
import type { LyricLine } from './lyrics.ts';
import { lyricsAt } from './lyrics.ts';
import { barsUntil, type Marker } from './markers.ts';

/** Un acorde y la letra sobre la que va; más allá del final, detrás de la línea. */
export interface SheetChord { at: number; name: string }
export type SheetLine = { text: string; chords: SheetChord[] } | { bars: string[][] };
/** Un trozo de la canción con nombre (el de su marcador), o lo que hay antes del primero. */
export interface SheetPart { name: string; lines: SheetLine[] }

/** Lo que puede adelantarse un acorde a la línea que acompaña: un tiempo. */
const EARLY = 4;
/** Lo que dura cantada la última palabra. */
const LAST_WORD = 8;
/** Una pausa más larga entre dos líneas ya es una parte sin cantar. */
const PAUSE = 32;
/** Compases en cada renglón. */
const ROW = 4;

type Placed = LyricLine & { step: number };

export function songSheet(lyrics: readonly LyricLine[], markers: readonly Marker[], length: number): SheetPart[] {
  const lines = lyrics.filter((l): l is Placed => l.step !== undefined && l.text !== '').sort((a, b) => a.step - b.step);
  const breaks = new Set(lyrics.filter((_, i) => i > 0 && !lyrics[i - 1].text));
  const chords = markers.filter((m) => m.kind === 'chord' && m.step < length).sort((a, b) => a.step - b.step);
  const sections = markers.filter((m) => (m.kind === 'jump' || m.kind === 'loop') && m.name).sort((a, b) => a.step - b.step);

  /** Donde se deja de cantar esa línea. */
  const ends = lines.map((l, i) => {
    const next = lines[i + 1]?.step ?? Infinity;
    return Math.min(next, l.words ? Math.max(l.words[l.words.length - 1] + LAST_WORD, l.step + LAST_WORD) : l.step + PAUSE);
  });
  const sung = lines.map((): SheetChord[] => []);
  /** Los que caen donde no se canta, con la línea que tienen antes (-1, ninguna). */
  const free = new Map<number, Marker[]>();
  for (const c of chords) {
    const i = lines.findLastIndex((l) => l.step <= c.step + EARLY);
    const pause = (lines[i + 1]?.step ?? length) - ends[i];
    if (i >= 0 && c.step < ends[i]) sung[i].push({ at: wordAt(lines[i], c.step), name: c.name });
    else if (i >= 0 && pause <= PAUSE) sung[i].push({ at: lines[i].text.length + 2, name: c.name });
    else free.set(i, [...free.get(i) ?? [], c]);
  }

  const events: { step: number; order: number; name?: string; line?: SheetLine; gap?: boolean }[] = [
    ...sections.map((m) => ({ step: m.step - EARLY, order: 0, name: m.name })),
    ...lines.map((l, i) => ({ step: l.step, order: 1, line: { text: l.text, chords: sung[i] }, gap: breaks.has(l) })),
  ];
  for (const [i, own] of free) {
    const until = Math.min(length, lines[i + 1]?.step ?? length);
    const all = barsUntil(markers, until);
    const first = all.findLastIndex((b) => b.step <= own[0].step);
    const last = all.findLastIndex((b) => b.step <= own[own.length - 1].step);
    let now = own[0].name;
    let row: string[][] = [];
    all.slice(first).some((bar, k) => {
      const named = sections.some((s) => s.step === bar.step);
      if (row.length === ROW || named) row = [];
      // Con el último ya puesto, solo se acaba el renglón: seguiría igual hasta el final.
      if (row.length === 0 && first + k > last) return true;
      const here = own.filter((c) => c.step >= bar.step && c.step < (all[first + k + 1]?.step ?? until)).map((c) => c.name);
      if (row.length === 0) events.push({ step: bar.step, order: 1, line: { bars: row } });
      row.push(here.length > 0 ? here : row.length === 0 ? [now] : ['%']);
      now = here.at(-1) ?? now;
      return false;
    });
  }

  const parts: SheetPart[] = [{ name: '', lines: [] }];
  for (const e of events.sort((a, b) => a.step - b.step || a.order - b.order)) {
    if (e.name !== undefined) parts.push({ name: e.name, lines: [] });
    else {
      const to = parts[parts.length - 1].lines;
      if (e.gap && to.length > 0) to.push({ text: '', chords: [] });
      to.push(e.line!);
    }
  }
  const loose = lyrics.filter((l) => l.step === undefined);
  // Las vacías entre líneas ya colocadas son solo la separación de las estrofas.
  if (loose.some((l) => l.text)) parts.push({ name: '', lines: loose.map(({ text }) => ({ text, chords: [] })) });
  return parts.filter((p) => p.lines.length > 0);
}

/** Dónde empieza la palabra que se canta en ese paso, en letras. Si ya se acaba la línea, detrás. */
function wordAt(line: Placed, step: number): number {
  const sung = lyricsAt([line], Math.max(step, line.step)).sung * line.text.length;
  const starts = [...line.text.matchAll(/\S+/g)].map((m) => m.index);
  const near = [...starts, line.text.length].reduce((best, at) => (Math.abs(at - sung) < Math.abs(best - sung) ? at : best), 0);
  return near < line.text.length ? near : near + 2;
}

/** La misma hoja, esos semitonos más arriba. */
export const transposeSheet = (parts: readonly SheetPart[], by: number): SheetPart[] => (by % 12 === 0 ? [...parts] : parts.map((p) => ({
  ...p, lines: p.lines.map((l) => ('bars' in l ? { bars: l.bars.map((b) => b.map((name) => transposeChord(name, by))) }
    : { ...l, chords: l.chords.map((c) => ({ ...c, name: transposeChord(c.name, by) })) })),
})));

/** Los acordes en un renglón y la letra debajo. Las palabras se corren si dos acordes no caben. */
function pair({ text, chords }: { text: string; chords: SheetChord[] }, label: (name: string) => string): string[] {
  let [above, below, from, last] = ['', '', 0, -1];
  for (const c of chords) {
    const at = Math.min(c.at, text.length);
    below += text.slice(from, at);
    from = at;
    const column = Math.max(below.length + (c.at - at), above ? above.length + 1 : 0);
    // Detrás de la línea no hay palabra que mover, y dos en la misma van seguidos.
    if (at < text.length && at !== last) below = below.padEnd(column);
    above = above.padEnd(column) + label(c.name);
    last = at;
  }
  below += text.slice(from);
  return above ? [above, ...(below ? [below.trimEnd()] : [])] : [below];
}

/** Para leerla o imprimirla, con letra de ancho fijo. `label` dice cómo se llama cada acorde. */
export function sheetText(parts: readonly SheetPart[], head: readonly string[], label: (name: string) => string): string {
  const blocks = parts.map((p) => [...(p.name ? [`[${p.name}]`] : []), ...p.lines.flatMap((l) =>
    ('bars' in l ? [`| ${l.bars.map((b) => b.map(label).join(' ')).join(' | ')} |`] : pair(l, label)))].join('\n'));
  return `${[...(head.length > 0 ? [head.join('\n')] : []), ...blocks].join('\n\n')}\n`;
}

/** En ChordPro, el formato de las aplicaciones de cancioneros. */
export function chordPro(parts: readonly SheetPart[], info: { title?: string; author?: string; bpm?: number; capo?: number } = {}): string {
  const head = [['title', info.title], ['artist', info.author], ['tempo', info.bpm], ['capo', info.capo]].flatMap(([k, v]) => (v ? [`{${k}: ${v}}`] : []));
  const inline = (text: string, chords: readonly SheetChord[]) => {
    let [out, from] = ['', 0];
    for (const c of chords) {
      const at = Math.min(c.at, text.length);
      out += `${text.slice(from, at)}${c.at > at ? ' ' : ''}[${c.name}]`;
      from = at;
    }
    return out + text.slice(from);
  };
  const blocks = parts.map((p) => [...(p.name ? [`{comment: ${p.name}}`] : []), ...p.lines.map((l) =>
    ('bars' in l ? l.bars.flat().filter((name) => name !== '%').map((name) => `[${name}]`).join(' ') : inline(l.text, l.chords)))].join('\n'));
  return `${[...(head.length > 0 ? [head.join('\n')] : []), ...blocks].join('\n\n')}\n`;
}
