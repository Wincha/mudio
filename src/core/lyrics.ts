/** La letra de la canción, para el karaoke: líneas con su sitio, y el formato LRC. Puro. */
import type { Language } from './languages.ts';
import { splitText, writtenSyllables } from './speech.ts';

export interface LyricLine {
  text: string;
  /** Dónde empieza, en pasos de la canción. Sin él, está por colocar. Una línea vacía con sitio borra lo que se ve. */
  step?: number;
  /** Dónde empieza cada palabra; la primera, en `step`. Pueden faltar las últimas. Sin ellas, se canta todo por igual. */
  words?: number[];
}

/** La letra tras meter (`by`) o quitar tiempo en `from`: al quitar, lo que caía dentro se va; una línea a medias empieza donde se corta. */
export function shiftLyrics(lines: readonly LyricLine[], from: number, by: number): LyricLine[] {
  const move = (step: number) => (step < from ? step : by < 0 && step < from - by ? undefined : step + by);
  return lines.flatMap((line): LyricLine[] => {
    if (line.step === undefined) return [line];
    const step = move(line.step);
    if (step === undefined) return [];
    const words = line.words?.map((w) => move(w) ?? from);
    return [{ ...line, step, ...(words && { words }) }];
  });
}

/** Lo más que se queda una línea si no viene otra: dos compases. */
const LONGEST = 32;
const [MAX_LINES, MAX_TEXT] = [2000, 300];

/** Dónde empieza cada palabra, en letras. */
const wordStarts = (text: string) => [...text.matchAll(/\S+/g)].map((m) => m.index);
const timed = (lines: readonly LyricLine[]) =>
  lines.filter((l): l is LyricLine & { step: number } => l.step !== undefined).sort((a, b) => a.step - b.step);

/** Lo que se canta en un paso. */
export interface LyricsNow {
  now?: LyricLine;
  /** Cuánto va cantado de la línea, de 0 a 1 de sus letras. */
  sung: number;
  next?: LyricLine;
  /** Pasos que faltan para la siguiente. */
  wait: number;
}

export function lyricsAt(lines: readonly LyricLine[], step: number): LyricsNow {
  const all = timed(lines);
  const i = all.findLastIndex((l) => l.step <= step);
  const next = all.slice(i + 1).find((l) => l.text);
  const wait = next ? next.step! - step : 0;
  const line = all[i];
  const end = line ? Math.min(all[i + 1]?.step ?? Infinity, line.step + LONGEST) : 0;
  if (!line?.text || step >= end) return { now: undefined, sung: 0, next, wait };
  const marks = line.words ?? [line.step];
  const k = Math.max(0, marks.findLastIndex((at) => at <= step));
  const starts = [...wordStarts(line.text).slice(0, marks.length), line.text.length];
  const [from, to] = [marks[k], marks[k + 1] ?? end];
  const share = to > from ? Math.min(1, (step - from) / (to - from)) : 1;
  return { now: line, sung: (starts[k] + (starts[k + 1] - starts[k]) * share) / line.text.length, next, wait };
}

/** Las palabras de una línea que no traiga renglones. */
const WORDS = 8;

/**
 * Lo que canta un canal de voz, como letra de la canción: cada palabra, donde empieza su nota. `places`, dónde suena su patrón:
 * el paso de la canción en que está su principio, y qué pasos de él se oyen.
 */
export function lyricsOf(
  text: string, notes: readonly { start: number }[], language: Language, places: readonly { at: number; from: number; to: number }[],
): LyricLine[] {
  const moments = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b);
  const rows = text.split('\n').map((row) => row.split(/\s+/).filter(Boolean));
  const lines: { text: string; words: number[] }[] = [];
  let next = 0;
  for (const row of rows.length > 1 ? rows : [...Array(Math.ceil(rows[0].length / WORDS)).keys()].map((i) => rows[0].slice(i * WORDS, (i + 1) * WORDS))) {
    const line: { text: string[]; words: number[] } = { text: [], words: [] };
    for (const word of row) {
      if (next >= moments.length) break;
      // Un guion suelto solo sostiene: no se lee.
      if (word !== '-') {
        line.text.push(word);
        line.words.push(moments[next]);
      }
      next += word === '-' ? 1 : splitText(word, language).length;
    }
    if (line.text.length > 0) lines.push({ text: line.text.join(' '), words: line.words });
  }
  return places.flatMap(({ at, from, to }) => lines.filter(({ words }) => words[0] >= from && words[0] < to).map((l): LyricLine =>
    ({ step: at + l.words[0], text: l.text, ...(l.words.length > 1 && { words: l.words.map((w) => at + w) }) })))
    .sort((a, b) => a.step! - b.step!);
}

/** Lo que se puede haber adelantado o retrasado al marcar una línea o una palabra, en pasos. */
const LOOSE = 1;

/**
 * La letra repartida en las notas que la cantan: una sílaba en cada una. Si faltan notas, la última lleva lo que quede; si sobran,
 * sostienen. Con sus palabras marcadas, cada una en las suyas. Las notas, en orden; da la sílaba de cada una (`-` delante si sigue una palabra).
 */
export function lyricsOnNotes(lines: readonly LyricLine[], notes: readonly { start: number }[], language: Language): (string | undefined)[] {
  const out: (string | undefined)[] = notes.map(() => undefined);
  const all = timed(lines);
  all.forEach((line, i) => {
    if (!line.text) return;
    const end = Math.min(all[i + 1]?.step ?? Infinity, line.step + LONGEST);
    const marks = line.words?.length ? line.words : [line.step];
    const starts = [...wordStarts(line.text).slice(0, marks.length), line.text.length];
    let left: string[] = [];
    let last: number | undefined;
    const add = (at: number, said: readonly string[]) => {
      out[at] = [out[at], ...said].filter(Boolean).join(' ').replaceAll(' -', '');
      last = at;
    };
    marks.slice(0, starts.length - 1).forEach((mark, k) => {
      left.push(...writtenSyllables(line.text.slice(starts[k], starts[k + 1]), language));
      const own = notes.flatMap(({ start }, n) => (start >= mark - LOOSE && start < (marks[k + 1] ?? end) - LOOSE && out[n] === undefined ? [n] : []));
      if (own.length === 0) return;
      own.forEach((n, j) => {
        const said = j === own.length - 1 ? left.splice(0) : left.splice(0, 1);
        if (said.length > 0) add(n, said);
        else out[n] = '-~';
      });
    });
    if (last !== undefined && left.length > 0) add(last, left);
  });
  return out.map((s) => (s === '-~' ? undefined : s));
}

/** El texto entero ha cambiado: lo que sigue igual, o se ha corregido en su sitio, conserva sus tiempos. */
export function mergeText(old: readonly LyricLine[], text: string): LyricLine[] {
  const now = text.split(/\r?\n/).slice(0, MAX_LINES).map((x) => x.trim().slice(0, MAX_TEXT));
  while (now.length > 0 && !now[now.length - 1]) now.pop();
  // La subsecuencia común más larga, por líneas.
  const common = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i--) {
    for (let j = now.length - 1; j >= 0; j--) {
      common[i][j] = old[i].text === now[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const out: LyricLine[] = [];
  let [i, j] = [0, 0];
  while (j < now.length || i < old.length) {
    const [gone, come]: [LyricLine[], string[]] = [[], []];
    while (i < old.length || j < now.length) {
      if (i < old.length && j < now.length && old[i].text === now[j]) break;
      if (j >= now.length || (i < old.length && common[i + 1][j] >= common[i][j + 1])) gone.push(old[i++]);
      else come.push(now[j++]);
    }
    come.forEach((text, k) => {
      const was = gone.length === come.length ? gone[k] : undefined;
      if (!was || was.step === undefined) return out.push({ text });
      const kept = was.words && wordStarts(text).length === wordStarts(was.text).length;
      return out.push({ step: was.step, text, ...(kept && { words: was.words }) });
    });
    if (i < old.length && j < now.length) {
      out.push(old[i++]);
      j++;
    }
  }
  return out;
}

/** Por dónde se va colocando la letra. */
export interface Cursor { line: number; word: number }

/** Pone la línea, o la palabra, del cursor en ese paso, y pasa a la siguiente. Las líneas vacías se saltan. */
export function mark(lines: readonly LyricLine[], { line, word }: Cursor, step: number, byWord: boolean): { lines: LyricLine[]; at: Cursor } {
  const skip = (i: number) => {
    while (i < lines.length && !lines[i].text) i++;
    return i;
  };
  const i = skip(line);
  const out = [...lines];
  if (i >= lines.length) return { lines: out, at: { line: i, word: 0 } };
  const { text, step: began, words } = lines[i];
  const at = Math.round(step * 100) / 100;
  const count = wordStarts(text).length;
  const k = byWord && began !== undefined && i === line ? Math.min(word, count - 1) : 0;
  out[i] = k === 0 ? { step: at, text } : { step: began, text, words: [...(words ?? [began!]).slice(0, k), at] };
  return { lines: out, at: byWord && k + 1 < count ? { line: i, word: k + 1 } : { line: skip(i + 1), word: 0 } };
}

export const unmark = (lines: readonly LyricLine[], i: number): LyricLine[] => lines.map((l, k) => (k === i ? { text: l.text } : l));

const TIME = String.raw`(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)`;
const seconds = (minutes: string, rest: string) => Number(minutes) * 60 + Number(rest.replace(':', '.'));

/** Lee un LRC, también con marcas por palabra. `stepOf`, el paso de la canción en ese segundo. Sin ninguna marca, es solo texto. */
export function parseLrc(raw: string, stepOf: (seconds: number) => number): { lines: LyricLine[]; title?: string; author?: string } {
  const rows = raw.replace(/^\ufeff/, '').split(/\r?\n/);
  const tag = (name: string) => rows.map((r) => new RegExp(`^\\s*\\[${name}:(.*)\\]\\s*$`, 'i').exec(r)?.[1].trim()).find(Boolean);
  const late = Number(tag('offset') ?? 0) / 1000 || 0;
  const place = (s: number) => Math.round(Math.max(0, stepOf(Math.max(0, s - late))) * 100) / 100;
  const lines: LyricLine[] = [];
  const mark = new RegExp(`^\\s*\\[${TIME}\\]`);
  for (const row of rows) {
    const starts: number[] = [];
    let rest = row;
    for (let m = mark.exec(rest); m; m = mark.exec(rest)) {
      starts.push(place(seconds(m[1], m[2])));
      rest = rest.slice(m[0].length);
    }
    if (starts.length === 0) continue;
    const words: number[] = [];
    let text = '';
    let last = 0;
    for (const m of rest.matchAll(new RegExp(`<${TIME}>`, 'g'))) {
      text += rest.slice(last, m.index);
      last = m.index + m[0].length;
      // Solo al empezar una palabra; la del final cierra la línea.
      if (/(^|\s)$/.test(text) && rest.slice(last).replace(/<[^>]*>/g, '').trim()) words.push(place(seconds(m[1], m[2])));
    }
    text = (text + rest.slice(last)).trim().slice(0, MAX_TEXT);
    const kept = starts.length === 1 && words.length > 1 && words.length <= wordStarts(text).length;
    for (const step of starts) lines.push(kept ? { step: words[0], text, words } : { step, text });
  }
  const [title, author] = [tag('ti'), tag('ar')];
  if (lines.length === 0) return { lines: mergeText([], rows.filter((r) => !/^\s*\[\w+:.*\]\s*$/.test(r)).join('\n')), ...(title && { title }), ...(author && { author }) };
  return { lines: timed(lines).slice(0, MAX_LINES), ...(title && { title }), ...(author && { author }) };
}

/** La letra colocada, en LRC. `secondsOf`, el segundo de ese paso de la canción. */
export function formatLrc(lines: readonly LyricLine[], secondsOf: (step: number) => number, info: { title?: string; author?: string } = {}): string {
  const time = (step: number) => {
    const cents = Math.round(secondsOf(step) * 100);
    const two = (n: number) => String(n).padStart(2, '0');
    return `${two(Math.floor(cents / 6000))}:${two(Math.floor(cents / 100) % 60)}.${two(cents % 100)}`;
  };
  const head = [...(info.title ? [`[ti:${info.title}]`] : []), ...(info.author ? [`[ar:${info.author}]`] : [])];
  return [...head, ...timed(lines).map(({ step, text, words }) => {
    const starts = wordStarts(text);
    const body = words ? words.map((at, i) => `<${time(at)}>${text.slice(starts[i], i + 1 < words.length ? starts[i + 1] : undefined)}`).join('') : text;
    return `[${time(step)}]${body}`;
  }), ''].join('\n');
}

/** La de un archivo. Lo que no sea una línea se salta, y un sitio imposible la deja por colocar. */
export function readLyrics(raw: unknown): LyricLine[] {
  if (!Array.isArray(raw)) return [];
  const step = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1e6;
  return raw.slice(0, MAX_LINES).flatMap((line): LyricLine[] => {
    if (typeof line !== 'object' || line === null) return [];
    const { text, step: at, words } = line as Record<string, unknown>;
    if (typeof text !== 'string') return [];
    const clean = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
    if (!step(at)) return [{ text: clean }];
    const kept = Array.isArray(words) && words.length > 1 && words.length <= wordStarts(clean).length
      && words.every((w, i) => step(w) && (i === 0 || w >= words[i - 1]));
    return [{ step: at, text: clean, ...(kept && { words: words as number[] }) }];
  });
}
