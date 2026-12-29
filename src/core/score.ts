/** La canción como partitura (MusicXML), para abrirla en un editor de partituras e imprimirla. Puro. */
import { bpmOf } from './tempo.ts';
import { mainTarget } from './automation.ts';
import { parseChord } from './chords.ts';
import { arrange } from './export.ts';
import { barSteps, barsUntil, type Bar, type Marker } from './markers.ts';
import { drumNote } from './midi/song.ts';
import { programOf } from './midi/programs.ts';
import type { ProjectState } from './project-state.ts';
import { type SongKey } from './song-key.ts';
import { LANGUAGES, type Language } from './languages.ts';
import { lyricsOnNotes, type LyricLine } from './lyrics.ts';
import { eventsIn } from './step-sequencer.ts';
import { fingerings, isGuitar, tuningFor, type Tablature } from './tablature.ts';

/** Partes de una negra y de un paso: caben fusas y tresillos de semicorchea. */
const QUARTER = 24;
const STEP = QUARTER / 4;
/** Lo que dura cada figura. */
const FIGURES = { whole: 96, half: 48, quarter: 24, eighth: 12, '16th': 6, '32nd': 3 } as const;
type Figure = keyof typeof FIGURES;
/** Las líneas de un pentagrama que caben sin hacerlo ilegible. */
const VOICES = 4;

// --- alturas ---

/** Cuántos sostenidos (o bemoles, en negativo) lleva cada tónica mayor. */
const SHARPS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
/** Los semitonos que hay de la tónica a la de la escala mayor con las mismas notas. */
const TO_MAJOR: Partial<Record<SongKey['scale'], number>> = {
  major: 0, majorPentatonic: 0, minor: 3, harmonicMinor: 3, melodicMinor: 3, minorPentatonic: 3, blues: 3, hungarianMinor: 3,
  dorian: 10, phrygian: 8, japanese: 8, phrygianDominant: 8, lydian: 7, mixolydian: 5, locrian: 1,
};

/** La armadura de esa tonalidad. Las escalas que no son de siete notas de las de siempre, sin nada. */
export function keyOf({ root, scale }: Pick<SongKey, 'root' | 'scale'>): number {
  const up = TO_MAJOR[scale];
  return up === undefined ? 0 : SHARPS[(root + up) % 12];
}

/** Una armadura, y si la tónica es la menor: ahí el séptimo grado y el cuarto suben, y se escriben con sostenido. */
interface Key { fifths: number; minor: boolean }
/** La que menos alteraciones pide para esas notas (lo que dura cada una de las doce). */
function guessKey(weights: readonly number[]): Key {
  const outside = (fifths: number) => weights.reduce((sum, w, pitch) => sum + ((((pitch * 7 - fifths + 1) % 12) + 12) % 12 > 6 ? w : 0), 0);
  let best = 0;
  for (const fifths of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) if (outside(fifths) < outside(best) - 1e-6) best = fifths;
  const major = (((best * 7) % 12) + 12) % 12;
  return { fifths: best, minor: weights[(major + 9) % 12] > weights[major] };
}

export interface Pitch { step: string; alter: number; octave: number }
/** Cómo se escribe una nota con esa armadura: en La menor, Sol sostenido y no La bemol. */
export function spell(note: number, fifths: number, minor = false): Pitch {
  // Las notas por quintas: Fa, Do, Sol… De las que suenan igual, la que cae cerca de la armadura.
  const from = fifths - (minor ? 2 : 3);
  const at = from + ((((note * 7 - from) % 12) + 12) % 12);
  const alter = Math.floor((at + 1) / 7);
  return { step: 'FCGDAEB'[(((at + 1) % 7) + 7) % 7], alter, octave: Math.floor((note - alter) / 12) - 1 };
}

// --- batería ---

/** Dónde va cada pieza en el pentagrama, y con qué cabeza. */
const PLACES: Readonly<Record<number, readonly [step: string, octave: number, head?: string]>> = {
  36: ['F', 4], 38: ['C', 5], 39: ['C', 5, 'slash'], 42: ['G', 5, 'x'], 46: ['G', 5, 'circle-x'], 70: ['A', 5, 'x'],
};
/** Los timbales, de grave a agudo. */
const tomPlace = (note: number): readonly [string, number] => (note < 44 ? ['A', 4] : note < 48 ? ['D', 5] : ['E', 5]);
const PIECES: Readonly<Record<number, string>> = { 36: 'Kick', 38: 'Snare', 39: 'Clap', 42: 'Closed Hi-Hat', 46: 'Open Hi-Hat', 70: 'Shaker' };

// --- tiempo ---

/** Un compás en partes: dónde empieza, lo que dura y cada cuánto cae un tiempo. */
interface Measure { from: number; length: number; beat: number; bar: Bar }
/** Un tiempo, y si va a tresillos. */
interface Beat { from: number; to: number; three: boolean; grid: number }
/** Las cuadrículas a las que puede ir un tiempo, y lo que hay que ganar para dejar la primera. */
const [SIXTEENTHS, GRIDS] = [{ grid: 6, three: false, cost: 0 }, [{ grid: 8, three: true, cost: 1 }, { grid: 4, three: true, cost: 2 }, { grid: 3, three: false, cost: 2 }]];

const beatOf = ({ beats, unit }: Bar) => (unit >= 8 && beats % 3 === 0 ? 3 : 1) * (unit >= 8 && beats % 3 === 0 ? (4 * QUARTER) / unit : QUARTER);

interface Written { start: number; end: number; notes: { note: number; text?: string }[] }

/** Ordena los tiempos de unas notas: a qué va cada uno. */
function beatsOf(measures: readonly Measure[], starts: readonly number[]): Beat[] {
  const out: Beat[] = [];
  let next = 0;
  for (const m of measures) {
    for (let from = m.from; from < m.from + m.length; from += m.beat) {
      const to = Math.min(from + m.beat, m.from + m.length);
      const here: number[] = [];
      while (next < starts.length && starts[next] < to - 1) here.push(starts[next++] - from);
      const miss = (grid: number) => here.reduce((sum, x) => sum + Math.abs(x - Math.round(x / grid) * grid), 0);
      let best = SIXTEENTHS;
      // Los tiempos con puntillo ya se parten en tres.
      if (to - from === QUARTER) for (const g of GRIDS) if (miss(g.grid) + g.cost < miss(best.grid) + best.cost) best = g;
      out.push({ from, to, three: best.three, grid: best.grid });
    }
  }
  return out;
}

/** Lleva las notas de un pentagrama a su sitio, y junta las que van a la vez. */
function settle(raw: readonly { start: number; end: number; note: number; text?: string }[], beats: readonly Beat[]): Written[] {
  const last = beats[beats.length - 1].to;
  const beatAt = (at: number) => {
    let [low, high] = [0, beats.length - 1];
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (beats[mid].from <= at) low = mid;
      else high = mid - 1;
    }
    return beats[low];
  };
  const snap = (at: number) => {
    const { from, to, grid } = beatAt(Math.max(0, at));
    return Math.min(to, from + Math.round((at - from) / grid) * grid);
  };
  const placed = raw.map((n) => ({ ...n, start: snap(n.start), end: snap(n.end) })).filter((n) => n.start < last).sort((a, b) => a.start - b.start || a.note - b.note);
  const starts = [...new Set(placed.map((n) => n.start))];
  const after = new Map(starts.map((s, i) => [s, starts[i + 1] ?? last]));
  const groups = new Map<string, Written>();
  const seen = new Set<string>();
  for (const { start, end: said, note, text } of placed) {
    // Dos canales con la misma nota: se escribe una vez.
    if (seen.has(`${start} ${note}`)) continue;
    seen.add(`${start} ${note}`);
    const { grid, from } = beatAt(start);
    let end = Math.min(last, Math.max(said, start + grid));
    // Un hueco más corto que una semicorchea es cómo se toca, no un silencio.
    const next = after.get(start)!;
    if (end < next && next - end < (grid === 4 || grid === 8 ? 8 : STEP)) end = next;
    // Un tresillo no acaba a medias de otra cuadrícula.
    const tail = beatAt(end - 1);
    end = tail.from === from ? end : Math.min(tail.to, tail.from + Math.max(tail.grid, Math.round((end - tail.from) / tail.grid) * tail.grid));
    const key = `${start} ${end}`;
    const group = groups.get(key);
    if (group) group.notes.push({ note, text });
    else groups.set(key, { start, end, notes: [{ note, text }] });
  }
  return [...groups.values()];
}

/** Reparte lo que se pisa en varias voces. Si no caben, se acorta lo que antes acaba. */
function voicesOf(groups: readonly Written[]): Written[][] {
  const voices: Written[][] = [[]];
  for (const g of groups) {
    let voice = voices.find((v) => (v.at(-1)?.end ?? 0) <= g.start);
    if (!voice && voices.length < VOICES) voices.push(voice = []);
    if (!voice) {
      // Las que empiezan ahora mismo no se pueden acortar: se quedan en un acorde.
      const older = voices.filter((v) => v.at(-1)!.start < g.start).sort((a, b) => a.at(-1)!.end - b.at(-1)!.end);
      if (older.length === 0) {
        voices[VOICES - 1].at(-1)!.notes.push(...g.notes);
        continue;
      }
      voice = older[0];
      voice.at(-1)!.end = g.start;
    }
    voice.push(g);
  }
  return voices;
}

interface Piece { from: number; long: number; type: Figure; dot: boolean; three: boolean }

/** Parte un trozo de compás en figuras que se puedan leer: sin esconder los tiempos ni mezclar tresillos. */
function figures(from: number, to: number, measure: Measure, beats: readonly Beat[], rest: boolean): Piece[] {
  const out: Piece[] = [];
  let i = beats.findLastIndex((b) => b.from <= from);
  for (let at = from; at < to;) {
    while (beats[i].to <= at) i++;
    const beat = beats[i];
    const inside = at - beat.from;
    const free = Math.min(to, beat.to) - at;
    let piece: Piece | undefined;
    if (inside === 0 && to - at >= measure.beat) {
      // Desde un tiempo, lo más largo que acabe en otro, o en medio de uno sin tresillos.
      for (const [type, base] of Object.entries(FIGURES) as [Figure, number][]) {
        for (const dot of [true, false]) {
          const long = dot ? base * 1.5 : base;
          const end = beats.find((b) => b.to >= at + long);
          if (piece || at + long > to || long < measure.beat || !end) continue;
          const whole = long % measure.beat === 0;
          if (!whole && (rest || measure.beat !== QUARTER || base !== QUARTER || end.three)) continue;
          // Un silencio largo, solo donde le toca: que se vea el medio del compás.
          if (rest && (dot ? measure.beat === QUARTER : base > QUARTER && (at - measure.from) % base !== 0)) continue;
          piece = { from: at, long, type, dot, three: false };
        }
      }
    }
    if (!piece && beat.three) {
      // Las figuras de un tresillo duran dos tercios.
      const long = free >= 16 && inside % 8 === 0 ? 16 : free >= 8 && inside % 8 === 0 ? 8 : 4;
      piece = { from: at, long, type: long === 16 ? 'quarter' : long === 8 ? 'eighth' : '16th', dot: false, three: true };
    }
    if (!piece) {
      for (const [type, base] of Object.entries(FIGURES) as [Figure, number][]) {
        for (const dot of [true, false]) {
          const long = dot ? base * 1.5 : base;
          if (piece || long > free || inside % (dot ? base / 2 : rest ? base : base / 2) !== 0 || (dot && rest)) continue;
          piece = { from: at, long, type, dot, three: false };
        }
      }
    }
    // Menos que una fusa no se escribe.
    piece ??= { from: at, long: free, type: '32nd', dot: false, three: false };
    out.push(piece);
    at += piece.long;
  }
  return out;
}

// --- MusicXML ---

const escape = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const KINDS: Readonly<Record<string, string>> = {
  '0,4,7': 'major', '0,3,7': 'minor', '0,4,7,10': 'dominant', '0,4,7,11': 'major-seventh', '0,3,7,10': 'minor-seventh', '0,3,6': 'diminished', '0,3,6,9': 'diminished-seventh',
  '0,3,6,10': 'half-diminished', '0,4,8': 'augmented', '0,2,7': 'suspended-second', '0,5,7': 'suspended-fourth', '0,4,7,9': 'major-sixth', '0,3,7,9': 'minor-sixth',
  '0,4,7,10,14': 'dominant-ninth', '0,4,7,14': 'major', '0,7': 'power',
};
const ACCIDENTALS: Readonly<Record<number, string>> = { '-2': 'flat-flat', '-1': 'flat', 0: 'natural', 1: 'sharp', 2: 'double-sharp' };

function harmony(name: string, offset: number): string {
  const chord = parseChord(name);
  if (!chord) return '';
  const [, letter, sign, text] = /^([A-Ga-g])([#b♯♭]?)(.*)$/.exec(name.trim())!;
  const alter = sign === '' ? '' : `<root-alter>${sign === '#' || sign === '♯' ? 1 : -1}</root-alter>`;
  const added = chord.intervals.join() === '0,4,7,14' ? '<degree><degree-value>9</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree>' : '';
  return `<harmony><root><root-step>${letter.toUpperCase()}</root-step>${alter}</root><kind text="${escape(text)}">${KINDS[chord.intervals.join()] ?? 'other'}</kind>${added}${offset > 0 ? `<offset>${offset}</offset>` : ''}</harmony>`;
}

interface Clef { sign: string; line: number; octave?: number }
const [TREBLE, BASS]: Clef[] = [{ sign: 'G', line: 2 }, { sign: 'F', line: 4 }];

interface Part {
  name: string;
  /** El de General MIDI. Sin él, es la batería. */
  program?: number;
  raw: { start: number; end: number; note: number; text?: string }[];
  /** Si es la tablatura de la anterior, lo que suena cada cuerda. */
  tab?: readonly number[];
  capo?: number;
}

/** Con qué claves: dos pentagramas, si va de un lado a otro del teclado. */
function clefsOf({ program = 0, raw }: Part): Clef[] {
  const notes = raw.map((n) => n.note).sort((a, b) => a - b);
  const middle = notes[notes.length >> 1];
  // Las guitarras y los bajos se escriben una octava más arriba de lo que suenan.
  if (program >= 24 && program < 32) return [{ ...TREBLE, octave: -1 }];
  if (program >= 32 && program < 40) return [middle < 48 ? { ...BASS, octave: -1 } : BASS];
  const low = notes.filter((n) => n < 60);
  const few = Math.max(1, notes.length * 0.1);
  if (low.length >= few && notes.length - low.length >= few && notes[0] < 53 && notes[notes.length - 1] > 67) return [TREBLE, BASS];
  return [middle < 57 ? BASS : TREBLE];
}

/** Si algo de lo que suena se toca con trastes. */
export const hasTab = (state: ProjectState) => state.channels.some((c) => !c.muted && !c.visual && tuningFor(programOf(c), [60]) !== undefined);

/** Si es una guitarra, a la que se le puede poner cejilla. */
export const hasGuitar = (state: ProjectState) => state.channels.some((c) => !c.muted && !c.visual && isGuitar(programOf(c) ?? -1));

/** La partitura de la canción, o de un patrón. Nada si no hay notas. Se escribe derecho: ni el swing ni los efectos de nota. */
export function projectToScore(state: ProjectState, title: string, pattern?: number, language: string = 'es', tabs?: Tablature): string | undefined {
  // La que se eligió en el karaoke; si no, el único canal que se llame como una.
  const named = state.channels.filter((c) => !c.muted && !c.visual && /\b(voz|veu|voice|vocals?|voix|voce|ahots\w*|canto?|melod\w*|mélod\w*|lead)\b/i.test(c.name));
  const chosen = state.channels.find((c) => c.visual?.id === 'karaoke' && c.visual.params.melody)?.visual!.params.melody;
  const melody = chosen || (named.length === 1 ? named[0].id : undefined);
  const plain: ProjectState = { ...state, channels: state.channels.map((c) => ({ ...c, muted: c.muted && c.id !== chosen, time: { swing: 0, shift: 0 }, noteFx: undefined! })) };
  for (const c of plain.channels) delete (c as Partial<typeof c>).noteFx;
  const { song, parts: played, moves } = arrange(plain, pattern, false);
  const markers = pattern === undefined ? state.markers ?? [] : [];
  const measures = barsUntil(markers, Math.max(1, Math.ceil(song.length))).map((bar, i, all): Measure => {
    const next = all[i + 1]?.step ?? bar.step + barSteps(bar);
    return { from: bar.step * STEP, length: (next - bar.step) * STEP, beat: beatOf(bar), bar };
  });

  const parts: Part[] = [];
  const drums: Part = { name: 'Drums', raw: [] };
  const weights = Array.from({ length: 12 }, () => 0);
  const lines = pattern === undefined ? state.lyrics ?? [] : [];
  const spoken = LANGUAGES.find((l) => l === language) ?? 'es';
  state.channels.forEach((c, i) => {
    // La que se canta sale aunque esté callada: de guía, casi siempre lo está.
    if ((c.muted && c.id !== chosen) || c.visual) return;
    const { sequence } = played[i];
    const part: Part = { name: c.name, program: programOf(c), raw: [] };
    eventsIn(sequence, 0, song.length, (start, at) => {
      const [, length, note, , , , word, slide] = sequence.events.subarray(at);
      if (slide) return;
      const piece = drumNote(c, note);
      const from = start * STEP;
      if (piece !== undefined) drums.raw.push({ start: from, end: from, note: piece });
      else {
        const pitch = Math.max(0, Math.min(127, Math.round(note)));
        weights[pitch % 12] += length || 1;
        part.raw.push({ start: from, end: from + (length || 1) * STEP, note: pitch, text: sequence.words?.[word] || undefined });
      }
    });
    if (part.raw.length > 0) parts.push(part);
    const tab = tabs && part.raw.length > 0 ? tuningFor(part.program!, part.raw.map((n) => n.note), tabs) : undefined;
    if (tab) parts.push({ ...part, name: `${c.name} (TAB)`, raw: part.raw.map(({ start, end, note }) => ({ start, end, note })), tab, capo: isGuitar(part.program!) ? tabs!.capo : 0 });
    if (c.id === melody && lines.length > 0 && !part.raw.some((n) => n.text)) putLyrics(part.raw, lines, c.synth?.id === 'voice' ? LANGUAGES[c.synth.params.language ?? 0] ?? spoken : spoken);
  });
  if (drums.raw.length > 0) parts.push(drums);
  if (parts.length === 0) return undefined;

  const key = state.key ? { fifths: keyOf(state.key), minor: TO_MAJOR[state.key.scale] === 3 } : guessKey(weights);
  const tempo = moves.lanes.get(mainTarget('tempo')) ?? [];
  /** El tempo al empezar cada compás, solo donde cambia. */
  const bpm = measures.map(({ bar }) => Math.round(bpmOf(tempo.findLast(([step]) => step <= bar.step)?.[1] ?? NaN)) || Math.round(state.bpm * 100) / 100);
  const { author } = state.info ?? {};
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
    '<score-partwise version="4.0">',
    `<work><work-title>${escape(title)}</work-title></work>`,
    `<identification>${author ? `<creator type="composer">${escape(author)}</creator>` : ''}<encoding><software>mudio</software></encoding></identification>`,
    `<part-list>${parts.map((p, i) => scorePart(p, i)).join('')}</part-list>`,
    ...parts.map((p, i) => writePart(p, i, { measures, key, bpm, markers: i === 0 ? markers : [] })),
    '</score-partwise>', '',
  ].join('\n');
}

/** La letra del karaoke, en las notas de la melodía: de un acorde, la más aguda. */
function putLyrics(raw: Part['raw'], lines: readonly LyricLine[], language: Language): void {
  const tops = [...Map.groupBy(raw, (n) => n.start).values()].map((same) => same.reduce((a, b) => (b.note > a.note ? b : a))).sort((a, b) => a.start - b.start);
  lyricsOnNotes(lines, tops.map((n) => ({ start: n.start / STEP })), language).forEach((text, i) => { if (text) tops[i].text = text; });
}

function scorePart({ name, program, raw, tab }: Part, i: number): string {
  const id = `P${i + 1}`;
  if (program !== undefined) {
    // El canal 10 es el de la batería.
    const channel = i % 15 < 9 ? i % 15 + 1 : i % 15 + 2;
    return `<score-part id="${id}"><part-name>${escape(name)}</part-name><score-instrument id="${id}-I1"><instrument-name>${escape(name)}</instrument-name></score-instrument>`
      + `<midi-instrument id="${id}-I1"><midi-channel>${channel}</midi-channel><midi-program>${program + 1}</midi-program>${tab ? '<volume>0</volume>' : ''}</midi-instrument></score-part>`;
  }
  const pieces = [...new Set(raw.map((n) => n.note))].sort((a, b) => a - b);
  return `<score-part id="${id}"><part-name>${escape(name)}</part-name>${pieces.map((n) => `<score-instrument id="${id}-I${n}"><instrument-name>${PIECES[n] ?? 'Tom'}</instrument-name></score-instrument>`).join('')}`
    + `${pieces.map((n) => `<midi-instrument id="${id}-I${n}"><midi-channel>10</midi-channel><midi-unpitched>${n + 1}</midi-unpitched></midi-instrument>`).join('')}</score-part>`;
}

interface Whole { measures: readonly Measure[]; key: Key; bpm: readonly number[]; markers: readonly Marker[] }

function writePart(part: Part, index: number, { measures, key: { fifths, minor }, bpm, markers }: Whole): string {
  const drum = part.program === undefined;
  const beats = beatsOf(measures, part.raw.map((n) => n.start).sort((a, b) => a - b));
  const { tab, capo = 0 } = part;
  const clefs: Clef[] = tab ? [{ sign: 'TAB', line: 5 }] : drum ? [{ sign: 'percussion', line: 2 }] : clefsOf(part);
  const staves = clefs.map((_, s) => part.raw.filter((n) => clefs.length === 1 || (n.note < 60) === (s === 1)));
  const voices = staves.flatMap((raw, staff) => {
    // En la batería, los pies abajo y las manos arriba; cada golpe llega al siguiente, sin pasar de su tiempo.
    const lines = drum ? [raw.filter((n) => n.note !== 36), raw.filter((n) => n.note === 36)].filter((l) => l.length > 0) : [raw];
    return lines.flatMap((line, at) => (tab ? [strums(settle(line, beats))] : drum ? [hits(settle(line, beats), beats)] : voicesOf(settle(line, beats)))
      .map((groups, v) => ({ groups, staff: staff + 1, number: staff * VOICES + at + v + 1, up: drum ? line[0].note !== 36 : undefined, next: 0 })));
  });

  const found = tab && fingerings(voices[0].groups.map((g) => g.notes.map((n) => n.note)), tab, capo);
  const places = found && new Map(voices[0].groups.map((g, i) => [g, found[i]]));

  let before = '';
  const written = measures.map((m, i) => {
    const end = m.from + m.length;
    const { beats: count, unit } = m.bar;
    const meter = `${count}/${unit}`;
    const attributes = [
      i === 0 ? `<divisions>${QUARTER}</divisions><key><fifths>${drum ? 0 : fifths}</fifths></key>` : '',
      meter !== before ? `<time><beats>${count}</beats><beat-type>${unit}</beat-type></time>` : '',
      i === 0 ? `${clefs.length > 1 ? `<staves>${clefs.length}</staves>` : ''}${clefs.map((c, n) => `<clef${clefs.length > 1 ? ` number="${n + 1}"` : ''}><sign>${c.sign}</sign><line>${c.line}</line>${c.octave ? `<clef-octave-change>${c.octave}</clef-octave-change>` : ''}</clef>`).join('')}${tab ? staffDetails(tab, capo) : ''}` : '',
    ].join('');
    before = meter;
    const here = markers.filter(({ step }) => step * STEP >= m.from && step * STEP < end);
    const signs = [
      attributes && `<attributes>${attributes}</attributes>`,
      index === 0 && bpm[i] !== bpm[i - 1] ? `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm[i]}</per-minute></metronome></direction-type><sound tempo="${bpm[i]}"/></direction>` : '',
      ...here.map(({ kind, name, step }) => {
        const offset = step * STEP - m.from;
        if (kind === 'chord') return harmony(name, offset);
        return kind === 'meter' || !name ? '' : `<direction placement="above"><direction-type><rehearsal>${escape(name)}</rehearsal></direction-type>${offset > 0 ? `<offset>${offset}</offset>` : ''}</direction>`;
      }),
    ];

    // Lo que suena en este compás, voz a voz.
    const lines = voices.map((voice) => {
      const mine: Written[] = [];
      while (voice.next < voice.groups.length && voice.groups[voice.next].start < end) {
        const g = voice.groups[voice.next];
        if (g.end > m.from) mine.push(g);
        if (g.end > end) break;
        voice.next++;
      }
      return { voice, mine };
    }).filter(({ voice, mine }, n, all) => mine.length > 0 || all.findIndex((x) => x.voice.staff === voice.staff) === n);
    /** Las alteraciones que ya se han escrito en el compás, por pentagrama y sitio. Van en el orden en que se leen. */
    const marks = new Map<string, string>();
    if (!drum && !tab) {
      const shown = new Map<string, number>();
      const order = lines.flatMap(({ voice, mine }) => mine.map((g) => ({ g, staff: voice.staff }))).sort((a, b) => a.g.start - b.g.start);
      for (const { g, staff } of order) {
        for (const { note } of g.notes) {
          if (g.start < m.from) continue;
          const { step, alter, octave } = spell(note, fifths, minor);
          const key = `${staff} ${step}${octave}`;
          const usual = signature(step, fifths);
          if ((shown.get(key) ?? usual) !== alter) marks.set(`${staff} ${g.start} ${note}`, ACCIDENTALS[alter]);
          shown.set(key, alter);
        }
      }
    }

    let at = m.from;
    const body: string[] = [];
    for (const { voice, mine } of lines) {
      const drawn = mine.map((g) => figures(Math.max(g.start, m.from), Math.min(g.end, end), m, beats, false));
      const joined = beams(drawn.flat(), m);
      if (at > m.from) body.push(`<backup><duration>${at - m.from}</duration></backup>`);
      at = m.from;
      const staff = clefs.length > 1 ? `<staff>${voice.staff}</staff>` : '';
      const main = voice.number % VOICES === 1;
      const tuplet = tuplets();
      const rest = (to: number) => {
        if (to <= at) return;
        if (!main) body.push(`<forward><duration>${to - at}</duration></forward>`);
        else if (at === m.from && to === end) body.push(`<note><rest measure="yes"/><duration>${to - at}</duration><voice>${voice.number}</voice>${staff}</note>`);
        else {
          for (const p of figures(at, to, m, beats, true)) {
            body.push(`<note><rest/><duration>${p.long}</duration><voice>${voice.number}</voice>${figure(p)}${staff}${notations(tuplet(p))}</note>`);
          }
        }
        at = to;
      };
      for (const [n, g] of mine.entries()) {
        const [from, to] = [Math.max(g.start, m.from), Math.min(g.end, end)];
        rest(from);
        for (const p of drawn[n]) {
          const [stop, start] = [p.from > g.start, p.from + p.long < g.end];
          const group = tuplet(p);
          const strings = places?.get(g);
          g.notes.map((n, i) => ({ ...n, on: strings?.[i] })).filter((n) => !strings || n.on).forEach(({ note: said, text, on }, k) => {
            const note = on ? tab![on.string - 1] + capo + on.fret : said;
            const ties = `${stop ? '<tie type="stop"/>' : ''}${start ? '<tie type="start"/>' : ''}`;
            const tied = `${stop ? '<tied type="stop"/>' : ''}${start ? '<tied type="start"/>' : ''}`;
            const place = drum ? PLACES[note] ?? tomPlace(note) : undefined;
            const { step, alter, octave } = spell(note, fifths, minor);
            const mark = p.from === g.start ? marks.get(`${voice.staff} ${g.start} ${note}`) : undefined;
            body.push(`<note>${k > 0 ? '<chord/>' : ''}${place ? `<unpitched><display-step>${place[0]}</display-step><display-octave>${place[1]}</display-octave></unpitched>`
              : `<pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`}<duration>${p.long}</duration>${ties}`
              + `${drum ? `<instrument id="P${index + 1}-I${note}"/>` : ''}<voice>${voice.number}</voice>${figure(p, mark)}${voice.up === undefined ? '' : `<stem>${voice.up ? 'up' : 'down'}</stem>`}`
              + `${place?.[2] ? `<notehead>${place[2]}</notehead>` : ''}${staff}${k === 0 ? joined.get(p) ?? '' : ''}${notations(tied + (k === 0 ? group : '') + (on ? `<technical><string>${on.string}</string><fret>${on.fret}</fret></technical>` : ''))}${text && p.from === g.start ? lyric(text, voice.groups, g) : ''}</note>`);
          });
        }
        at = to;
      }
      rest(end);
    }
    const short = m.length < barSteps(m.bar) * STEP;
    return `<measure number="${m.bar.bar}"${short ? ' implicit="yes"' : ''}>${signs.join('')}${body.join('')}${i === measures.length - 1 ? '<barline location="right"><bar-style>light-heavy</bar-style></barline>' : ''}</measure>`;
  });
  return `<part id="P${index + 1}">\n${written.join('\n')}\n</part>`;
}

/** En una tablatura, lo que empieza a la vez es un acorde, y suena hasta el siguiente. */
function strums(groups: readonly Written[]): Written[] {
  const all = [...Map.groupBy(groups, (g) => g.start).values()].map((same) => ({
    start: same[0].start, end: Math.max(...same.map((g) => g.end)), notes: same.flatMap((g) => g.notes).sort((a, b) => a.note - b.note),
  })).sort((a, b) => a.start - b.start);
  return all.map((g, i) => ({ ...g, end: Math.min(g.end, all[i + 1]?.start ?? Infinity) }));
}

/** Las cuerdas, de abajo arriba. */
const staffDetails = (tuning: readonly number[], capo: number) => `<staff-details><staff-lines>${tuning.length}</staff-lines>${[...tuning].reverse().map((note, i) => {
  const { step, octave } = spell(note, 0);
  return `<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step><tuning-octave>${octave}</tuning-octave></staff-tuning>`;
}).join('')}${capo ? `<capo>${capo}</capo>` : ''}</staff-details>`;

/** Los golpes duran hasta el siguiente, o lo que quede de su tiempo: un silencio detrás de cada uno no se lee. */
function hits(groups: readonly Written[], beats: readonly Beat[]): Written[] {
  const by = new Map<number, Written>();
  for (const g of groups) {
    const same = by.get(g.start);
    if (same) same.notes.push(...g.notes);
    else by.set(g.start, { ...g, notes: [...g.notes] });
  }
  const all = [...by.values()];
  let b = 0;
  return all.map((g, i) => {
    while (beats[b].to <= g.start) b++;
    return { ...g, end: Math.min(all[i + 1]?.start ?? Infinity, beats[b].to) };
  });
}

/** Lo que lleva esa nota por la armadura. */
function signature(step: string, fifths: number): number {
  const at = 'FCGDAEB'.indexOf(step);
  return fifths > 0 && at < fifths ? 1 : fifths < 0 && at >= 7 + fifths ? -1 : 0;
}

const figure = ({ type, dot, three }: Piece, accidental?: string) => `<type>${type}</type>${dot ? '<dot/>' : ''}${accidental ? `<accidental>${accidental}</accidental>` : ''}`
  + (three ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '');
const notations = (inside: string) => (inside ? `<notations>${inside}</notations>` : '');

/** Cuántas barras lleva cada figura. */
const FLAGS: Partial<Record<Figure, number>> = { eighth: 1, '16th': 2, '32nd': 3 };
/** Une las figuras cortas y seguidas de cada tiempo. */
function beams(pieces: readonly Piece[], m: Measure): Map<Piece, string> {
  const out = new Map<Piece, string>();
  const beat = (p: Piece) => Math.floor((p.from - m.from) / m.beat);
  for (let i = 0; i < pieces.length;) {
    let to = i + 1;
    while (to < pieces.length && FLAGS[pieces[to].type] && FLAGS[pieces[i].type] && beat(pieces[to]) === beat(pieces[i]) && pieces[to].from === pieces[to - 1].from + pieces[to - 1].long) to++;
    const run = pieces.slice(i, to);
    i = to;
    if (run.length < 2) continue;
    const has = (p: Piece | undefined, level: number) => p !== undefined && FLAGS[p.type]! >= level;
    run.forEach((p, k) => {
      let marks = '';
      for (let level = 1; has(p, level); level++) {
        const [before, after] = [has(run[k - 1], level), has(run[k + 1], level)];
        marks += `<beam number="${level}">${before ? (after ? 'continue' : 'end') : after ? 'begin' : k > 0 ? 'backward hook' : 'forward hook'}</beam>`;
      }
      out.set(p, marks);
    });
  }
  return out;
}

/** Dónde empieza y dónde acaba el corchete de cada tresillo: uno por tiempo. */
function tuplets(): (p: Piece) => string {
  let filled = 0;
  return ({ long, three }) => {
    if (!three) return '';
    const start = filled === 0;
    filled += long;
    const stop = filled >= QUARTER;
    if (stop) filled = 0;
    return `${start ? '<tuplet type="start" bracket="yes"/>' : ''}${stop ? '<tuplet type="stop"/>' : ''}`;
  };
}

/** Una sílaba. Un guion delante dice que sigue una palabra. Lo que solo sostiene la vocal no se escribe. */
function lyric(text: string, groups: readonly Written[], g: Written): string {
  const said = text.replace(/^-/, '').replace(/~$/, '');
  if (!said || text.endsWith('~')) return '';
  // Lo que solo sostiene no cuenta.
  const next = groups.slice(groups.indexOf(g) + 1).flatMap((x) => x.notes).find((n) => n.text && !n.text.endsWith('~'))?.text;
  const [inside, goes] = [text.startsWith('-'), next?.startsWith('-') ?? false];
  return `<lyric><syllabic>${inside ? (goes ? 'middle' : 'end') : goes ? 'begin' : 'single'}</syllabic><text>${escape(said)}</text></lyric>`;
}
