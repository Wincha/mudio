/** Abrir una partitura (MusicXML, `.musicxml` o comprimida, `.mxl`), a mano. Puro. */
import { CHORD_TYPES } from './chords.ts';
import { isScore } from './folders.ts';
import { sortMarkers, type Marker } from './markers.ts';
import { DRUMS, readMidiFile, type MidiFile, type MidiFileNote, type MidiPart } from './midi/file.ts';
import { STEPS } from './notes.ts';
import { openZip } from './zip.ts';

// --- XML ---

interface Tag { name: string; at: Record<string, string>; inside: Tag[]; text: string }
const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, code: string) => (code[0] !== '#' ? ENTITIES[code] ?? all
  : String.fromCodePoint(Math.min(0x10ffff, Number(/^#x/i.test(code) ? `0x${code.slice(2)}` : code.slice(1)) || 0xfffd))));

/** Lo que hace falta de XML para una partitura: etiquetas, atributos y texto. Las definiciones y los comentarios, fuera. */
function parse(text: string): Tag {
  const root: Tag = { name: '', at: {}, inside: [], text: '' };
  const open = [root];
  for (const [all, comment, data, close, name, more, single] of text.matchAll(/<(!--[\s\S]*?--|\?[\s\S]*?\?|![A-Z][^[>]*(?:\[[^\]]*\])?[^>]*)>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|[^<]+/g)) {
    const here = open[open.length - 1];
    if (comment !== undefined) continue;
    if (name === undefined) here.text += data ?? decode(all);
    else if (close) {
      if (open.length === 1 || here.name !== name) throw new Error('El XML está dañado');
      open.pop();
    } else {
      const at: Record<string, string> = {};
      for (const [, key, a, b] of more.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) at[key] = decode(a ?? b);
      const tag: Tag = { name, at, inside: [], text: '' };
      here.inside.push(tag);
      if (!single) open.push(tag);
    }
  }
  if (open.length > 1) throw new Error('El XML está cortado');
  return root;
}

const all = (tag: Tag | undefined, name: string) => tag?.inside.filter((x) => x.name === name) ?? [];
/** El primero que hay por ese camino. */
const find = (tag: Tag | undefined, ...path: string[]) => path.reduce((x, name) => x?.inside.find((y) => y.name === name), tag);
const said = (tag: Tag | undefined, ...path: string[]) => find(tag, ...path)?.text.trim() ?? '';
const count = (tag: Tag | undefined, ...path: string[]) => {
  const text = said(tag, ...path);
  return text === '' || !Number.isFinite(Number(text)) ? undefined : Number(text);
};

// --- música ---

const LETTERS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KINDS: Readonly<Record<string, keyof typeof CHORD_TYPES>> = {
  major: '', minor: 'm', dominant: 7, 'major-seventh': 'maj7', 'minor-seventh': 'm7', diminished: 'dim', 'diminished-seventh': 'dim7', 'half-diminished': 'm7b5', augmented: 'aug',
  'suspended-second': 'sus2', 'suspended-fourth': 'sus4', 'major-sixth': 6, 'minor-sixth': 'm6', 'dominant-ninth': 9, power: 5,
};
/** Cada matiz, como fuerza MIDI. */
const DYNAMICS: Readonly<Record<string, number>> = { pppp: 16, ppp: 26, pp: 40, p: 54, mp: 68, mf: 82, f: 96, ff: 110, fff: 122, ffff: 127, fp: 96, sf: 105, sfz: 110, fz: 105 };
/** Lo que dura cada figura, en negras: para el tempo. */
const UNITS: Readonly<Record<string, number>> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };
/** Dónde se dibuja cada pieza, si no dice cuál es. */
const DRAWN: Readonly<Record<string, number>> = { F4: 36, E4: 36, C5: 38, D5: 45, E5: 48, A4: 41, G5: 42, A5: 49, F5: 51 };
/** Más compases que estos, contando lo repetido, no son una canción. */
const MOST_BARS = 5000;

interface Bar { from: number; length: number; beats: number; unit: number }

/** En qué orden se tocan los compases: las repeticiones, sus casillas y las vueltas al principio o al signo. */
function order(measures: readonly Tag[]): number[] {
  const marks = measures.map((m) => {
    const lines = all(m, 'barline');
    const endings = lines.flatMap((l) => all(l, 'ending'));
    const repeats = lines.flatMap((l) => all(l, 'repeat'));
    const sounds = [...all(m, 'sound'), ...all(m, 'direction').flatMap((d) => all(d, 'sound'))];
    const start = endings.find((e) => e.at.type === 'start');
    return {
      forward: repeats.some((r) => r.at.direction === 'forward'), back: repeats.find((r) => r.at.direction === 'backward'),
      ending: start && [...start.at.number.matchAll(/\d+/g)].map(Number), closes: endings.some((e) => e.at.type !== 'start'),
      has: (what: string) => sounds.some((s) => s.at[what] !== undefined && s.at[what] !== 'no'),
    };
  });
  const out: number[] = [];
  let [first, pass, again] = [0, 1, false];
  let numbers: number[] | undefined;
  for (let i = 0; i < measures.length && out.length < MOST_BARS;) {
    const m = marks[i];
    if (m.forward && first !== i) [first, pass] = [i, 1];
    if (m.ending) {
      const end = marks.findIndex((x, k) => k >= i && x.closes);
      // La segunda vez, desde el principio o el signo, solo se toca la última casilla.
      if (again ? end >= 0 && marks[end].back : !m.ending.includes(pass)) {
        i = (end < 0 ? i : end) + 1;
        continue;
      }
      numbers = m.ending;
    }
    out.push(i);
    if (again && m.has('fine')) break;
    if (again && m.has('tocoda')) {
      const coda = marks.findIndex((x, k) => k > i && x.has('coda'));
      if (coda >= 0) {
        i = coda;
        continue;
      }
    }
    const inside = numbers;
    if (m.closes) numbers = undefined;
    if (m.back && !again) {
      const times = inside ? Math.max(...inside) + 1 : Number(m.back.at.times) || 2;
      if (pass < times) {
        pass++;
        i = first;
        continue;
      }
      [first, pass] = [i + 1, 1];
    } else if (m.closes) pass = 1;
    if (!again && (m.has('dacapo') || m.has('dalsegno'))) {
      again = true;
      i = m.has('dacapo') ? 0 : Math.max(0, marks.findIndex((x) => x.has('segno')));
      continue;
    }
    i++;
  }
  return out;
}

/** Los pasos que ocupa lo escrito en un compás, y su medida. `state` pasa de uno al siguiente. */
function measureLength(m: Tag, state: { divisions: number }): number {
  let [at, most] = [0, 0];
  for (const x of m.inside) {
    if (x.name === 'attributes') state.divisions = count(x, 'divisions') ?? state.divisions;
    const long = ((count(x, 'duration') ?? 0) / state.divisions) * 4;
    if (x.name === 'note' && !find(x, 'chord') && !find(x, 'grace') || x.name === 'forward') at += long;
    else if (x.name === 'backup') at -= long;
    most = Math.max(most, at);
  }
  return most;
}

const nominal = (beats: number, unit: number) => (beats * STEPS) / unit;

/** Una partitura, como lo que saldría de un archivo MIDI y lo que ahí no cabe: la letra, los acordes, las secciones y la tonalidad. */
export function readScore(text: string): MidiFile {
  const doc = find(parse(text), 'score-partwise');
  if (!doc) throw new Error('No es una partitura');
  const written = all(doc, 'part');
  const rows = written.map((p) => all(p, 'measure'));
  const lead = rows[0] ?? [];

  // La medida de cada compás es de todos: la parte que calla puede no llenarlo.
  const states = rows.map(() => ({ divisions: 1 }));
  let meter = { beats: 4, unit: 4 };
  const bars = lead.map((m, i): Bar => {
    const time = rows.map((r) => find(r[i], 'attributes', 'time')).find((x) => x);
    const beats = said(time, 'beats').split('+').reduce((sum, x) => sum + (Number(x) || 0), 0);
    const unit = count(time, 'beat-type');
    if (beats > 0 && unit) meter = { beats, unit };
    const full = nominal(meter.beats, meter.unit);
    const filled = Math.max(...rows.map((r, p) => (r[i] ? measureLength(r[i], states[p]) : 0)));
    // Solo se queda corto el primero, o el que lo dice; los demás es que están a medio escribir.
    const short = filled > 0 && filled < full && (i === 0 || m.at.implicit === 'yes');
    return { from: 0, length: short ? filled : Math.max(full, filled), ...meter };
  });
  const played = order(lead).reduce<(Bar & { source: number })[]>((out, source) => {
    const last = out[out.length - 1];
    out.push({ ...bars[source], source, from: last ? last.from + last.length : 0 });
    return out;
  }, []);

  const meters: MidiFile['meters'] = [];
  for (const b of played) {
    let { beats, unit } = b;
    if (b.length !== nominal(beats, unit)) {
      const small = [4, 8, 16].find((u) => Number.isInteger((b.length * u) / STEPS));
      if (small) [beats, unit] = [(b.length * small) / STEPS, small];
    }
    const last = meters[meters.length - 1];
    if (last?.beats !== beats || last.unit !== unit) meters.push({ step: b.from, beats, unit });
  }

  const tempos: MidiFile['tempos'] = [];
  const markers: Marker[] = [];
  const list = new Map(all(find(doc, 'part-list'), 'score-part').map((p) => [p.at.id, p]));
  const parts = written.flatMap((p, i) => partsOf(list.get(p.at.id), rows[i], played, { tempos, markers }));
  if (parts.length === 0) throw new Error('La partitura no tiene notas');

  const key = rows.map((r) => find(r[0], 'attributes')).find((a) => find(a, 'key') && !find(a, 'transpose')) ?? undefined;
  const fifths = count(key, 'key', 'fifths');
  const minor = said(key, 'key', 'mode') === 'minor';
  const author = all(find(doc, 'identification'), 'creator').find((c) => c.at.type === 'composer')?.text.trim();
  return {
    title: said(doc, 'work', 'work-title') || said(doc, 'movement-title'), parts, meters,
    tempos: tempos.sort((a, b) => a.step - b.step).filter((x, i, sorted) => x.step !== sorted[i + 1]?.step && x.bpm !== sorted[i - 1]?.bpm),
    ...(markers.length > 0 && { markers: sortMarkers(markers) }), ...(author && { author }),
    ...(fifths !== undefined && { key: { root: (((fifths * 7 + (minor ? 9 : 0)) % 12) + 12) % 12, scale: minor ? 'minor' : 'major' } }),
  };
}

type Read = MidiFileNote & { voice: string; drum?: true };

function partsOf(head: Tag | undefined, measures: readonly Tag[], played: readonly (Bar & { source: number })[], { tempos, markers }: { tempos: MidiFile['tempos']; markers: Marker[] }): MidiPart[] {
  const sounds = all(head, 'midi-instrument');
  const pieces = new Map(sounds.map((s) => [s.at.id, count(s, 'midi-unpitched')]));
  const notes: Read[] = [];
  // Una tablatura con su pentagrama al lado repite lo mismo.
  const clefs = measures.flatMap((m) => all(m, 'attributes')).flatMap((a) => all(a, 'clef')).map((c) => ({ staff: c.at.number ?? '1', tab: said(c, 'sign') === 'TAB' }));
  const tabs = new Set(clefs.filter((c) => c.tab).map((c) => c.staff));
  if (tabs.size > 0 && count(sounds[0], 'volume') === 0) return [];
  const repeated = clefs.some((c) => !c.tab) ? tabs : new Set<string>();
  /** Las que siguen ligadas, y la última sílaba de cada voz. */
  const tied = new Map<string, Read>();
  let [divisions, transpose, strength] = [1, 0, 82];
  const times = new Map<number, number>();
  for (const bar of played) {
    // La primera vez, la primera estrofa.
    const verse = (times.get(bar.source) ?? 0) + 1;
    times.set(bar.source, verse);
    const inside = measures[bar.source]?.inside ?? [];
    const another = verse > 1 && inside.some((x) => all(x, 'lyric').some((l) => l.at.number === String(verse)));
    let [at, before] = [bar.from, bar.from];
    for (const x of inside) {
      const long = ((count(x, 'duration') ?? 0) / divisions) * 4;
      if (x.name === 'attributes') {
        divisions = count(x, 'divisions') || divisions;
        const moved = find(x, 'transpose');
        if (moved) transpose = (count(moved, 'chromatic') ?? 0) + 12 * (count(moved, 'octave-change') ?? 0);
      } else if (x.name === 'backup') at -= long;
      else if (x.name === 'forward') at += long;
      else if (x.name === 'harmony') {
        const name = chordOf(x);
        if (name) markers.push({ step: at + ((count(x, 'offset') ?? 0) / divisions) * 4, kind: 'chord', name });
      } else if (x.name === 'direction' || x.name === 'sound') {
        const step = at + ((count(x, 'offset') ?? 0) / divisions) * 4;
        const sound = x.name === 'sound' ? x : find(x, 'sound');
        const types = all(x, 'direction-type');
        const beat = types.map((d) => find(d, 'metronome')).find((m) => m && count(m, 'per-minute'));
        const bpm = Number(sound?.at.tempo) || (beat && count(beat, 'per-minute')! * (UNITS[said(beat, 'beat-unit')] ?? 1) * (find(beat, 'beat-unit-dot') ? 1.5 : 1));
        if (bpm) tempos.push({ step, bpm });
        const name = types.map((d) => said(d, 'rehearsal')).find((s) => s);
        if (name) markers.push({ step, kind: 'jump', name: name.slice(0, 60) });
        const mark = types.flatMap((d) => find(d, 'dynamics')?.inside ?? []).find((d) => DYNAMICS[d.name]);
        if (sound?.at.dynamics) strength = Math.min(127, Math.max(1, Math.round(Number(sound.at.dynamics) * 0.9) || strength));
        else if (mark) strength = DYNAMICS[mark.name];
      } else if (x.name === 'note' && !find(x, 'grace') && !find(x, 'cue')) {
        const start = find(x, 'chord') ? before : at;
        if (!find(x, 'chord')) [before, at] = [at, at + long];
        const pitch = find(x, 'pitch');
        const drawn = find(x, 'unpitched');
        if ((!pitch && !drawn) || long <= 0 || repeated.has(said(x, 'staff') || '1')) continue;
        const piece = drawn && (pieces.get(find(x, 'instrument')?.at.id ?? '') ?? (DRAWN[said(drawn, 'display-step') + said(drawn, 'display-octave')] ?? 42) + 1) - 1;
        const note = piece ?? (LETTERS[said(pitch, 'step')] ?? 0) + (count(pitch, 'alter') ?? 0) + 12 * ((count(pitch, 'octave') ?? 4) + 1) + transpose;
        const voice = said(x, 'voice') || '1';
        const key = `${voice} ${note}`;
        const ties = all(x, 'tie').map((t) => t.at.type);
        const from = ties.includes('stop') ? tied.get(key) : undefined;
        tied.delete(key);
        if (from && Math.abs(from.start + from.length - start) < 1e-6) {
          from.length += long;
          if (ties.includes('start')) tied.set(key, from);
          continue;
        }
        const lyric = another ? all(x, 'lyric').find((l) => l.at.number === String(verse)) : find(x, 'lyric');
        const syllable = all(lyric, 'text').map((s) => s.text.trim()).join('');
        const follows = ['middle', 'end'].includes(said(lyric, 'syllabic'));
        const short = find(x, 'notations', 'articulations', 'staccato') ? 0.5 : 1;
        const read: Read = { start, length: long * short, note: Math.round(note), velocity: strength, voice, ...(syllable && { text: `${follows ? '-' : ''}${syllable}` }), ...(drawn && { drum: true }) };
        notes.push(read);
        if (ties.includes('start')) tied.set(key, read);
      }
    }
  }

  // «1 y 2» de un grupo no dicen qué son.
  const [short, whole] = [said(head, 'part-name'), said(head, 'score-instrument', 'instrument-name')].map((s) => s.replace(/\s+/g, ' '));
  const name = /^[\d\s.,]*$/.test(short) && whole ? `${whole} ${short}`.trim() : short;
  const program = (count(sounds[0], 'midi-program') ?? 1) - 1;
  const volume = count(sounds[0], 'volume');
  const make = (some: readonly Read[], label: string, drum: boolean): MidiPart[] => {
    if (some.length === 0) return [];
    const own = [...some].sort((a, b) => a.start - b.start || a.note - b.note).map(({ start, length, note, velocity, text }): MidiFileNote => ({ start, length, note, velocity, ...(text && { text }) }));
    return [{ name: label, channel: drum ? DRUMS : 0, program: drum ? 0 : Math.min(127, Math.max(0, program)), ...(volume !== undefined && { volume: (volume / 100) * 127 }), notes: own }];
  };
  const drums = make(notes.filter((n) => n.drum), name, true);
  const rest = notes.filter((n) => !n.drum);
  if (!rest.some((n) => n.text)) return [...make(rest, name, false), ...drums];
  // Lo que se canta, cada línea por su lado: si no, no se podría ensayar una sola.
  const voices = [...Map.groupBy(rest, (n) => n.voice).values()];
  const spoken = new Map(rest.flatMap((n) => (n.text ? [[n.start, n.text]] : [])));
  return [...voices.flatMap((some, i) => {
    // Una letra para todas: la línea que no la lleva canta la de las otras.
    const own = some.some((n) => n.text) ? some : some.map((n) => ({ ...n, text: spoken.get(n.start) }));
    return make(own, voices.length > 1 ? `${name} ${i + 1}`.trim() : name, false);
  }), ...drums];
}

function chordOf(x: Tag): string | undefined {
  const kind = KINDS[said(x, 'kind')];
  const step = said(x, 'root', 'root-step');
  if (kind === undefined || !step) return undefined;
  const alter = count(x, 'root', 'root-alter') ?? 0;
  const ninth = kind === '' && all(x, 'degree').some((d) => said(d, 'degree-value') === '9' && said(d, 'degree-type') === 'add');
  return `${step}${alter > 0 ? '#' : alter < 0 ? 'b' : ''}${ninth ? 'add9' : kind}`;
}

/** Los bytes de un archivo, sea texto o comprimido. */
export async function readScoreFile(bytes: Uint8Array<ArrayBuffer>): Promise<MidiFile> {
  const text = (b: Uint8Array) => new TextDecoder(b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8').decode(b);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return readScore(text(bytes));
  const files = openZip(bytes);
  const get = async (name: string) => text(new Uint8Array(await files.get(name)!()));
  const index = files.has('META-INF/container.xml') ? find(parse(await get('META-INF/container.xml')), 'container', 'rootfiles', 'rootfile')?.at['full-path'] : undefined;
  const name = index && files.has(index) ? index : [...files.keys()].find((f) => /\.(xml|musicxml)$/i.test(f) && !f.startsWith('META-INF/'));
  if (!name) throw new Error('No hay ninguna partitura dentro');
  return readScore(await get(name));
}

/** Las notas de un archivo, sea MIDI o una partitura. */
export const readNotesFile = async (name: string, bytes: Uint8Array<ArrayBuffer>): Promise<MidiFile> => (isScore(name) ? readScoreFile(bytes) : readMidiFile(bytes));
