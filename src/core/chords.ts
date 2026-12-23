import type { Marker } from './markers.ts';
import { DEFAULT_VELOCITY, type PatternNote } from './notes.ts';

/** Los acordes de la canción: cómo se escriben, qué notas tienen y dónde caen en un patrón. Puro. */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLATS: Record<string, number> = { Db: 1, Eb: 3, Gb: 6, Ab: 8, Bb: 10, Cb: 11, Fb: 4 };
/** Lo que va detrás de la nota, y sus intervalos en semitonos. */
export const CHORD_TYPES = {
  '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], 9: [0, 4, 7, 10, 14], add9: [0, 4, 7, 14], 5: [0, 7],
} as const satisfies Record<string, readonly number[]>;
const SAME: Record<string, keyof typeof CHORD_TYPES> = { M: '', maj: '', min: 'm', '-': 'm', M7: 'maj7', min7: 'm7', '-7': 'm7', '°': 'dim', '°7': 'dim7', ø: 'm7b5', '+': 'aug', sus: 'sus4' };

export interface Chord { root: number; intervals: readonly number[] }

/** El acorde de ese nombre («Am7», «F#», «Bbmaj7»). Nada si no se entiende. */
export function parseChord(name: string): Chord | undefined {
  const m = /^([A-G])([#b♯♭]?)(.*)$/.exec(name.trim().replace(/^[a-g]/, (c) => c.toUpperCase()));
  if (!m) return undefined;
  const sign = m[2].replace('♯', '#').replace('♭', 'b');
  const root = FLATS[m[1] + sign] ?? NOTE_NAMES.indexOf((m[1] + sign) as (typeof NOTE_NAMES)[number]);
  // E# y B# existen, aunque casi nadie los escriba.
  const at = root >= 0 ? root : (NOTE_NAMES.indexOf(m[1] as 'E') + 1) % 12;
  const type = m[3].trim();
  const known = Object.hasOwn(CHORD_TYPES, type) ? type as keyof typeof CHORD_TYPES : SAME[type];
  return known === undefined ? undefined : { root: at, intervals: CHORD_TYPES[known] };
}

/** Progresiones de siempre, en grados de la escala mayor (de 0 a 6) o de la menor. */
export const PROGRESSIONS = {
  pop: { minor: false, degrees: [0, 4, 5, 3] }, sad: { minor: true, degrees: [0, 5, 2, 6] }, fifties: { minor: false, degrees: [0, 5, 3, 4] },
  jazz: { minor: false, degrees: [1, 4, 0, 0] }, andalusian: { minor: true, degrees: [0, 6, 5, 4] }, trance: { minor: true, degrees: [5, 6, 0, 0] },
  canon: { minor: false, degrees: [0, 4, 5, 2, 3, 0, 3, 4] },
} as const;
export type ProgressionId = keyof typeof PROGRESSIONS;
const MAJOR = [[0, ''], [2, 'm'], [4, 'm'], [5, ''], [7, ''], [9, 'm'], [11, 'dim']] as const;
/** El quinto grado, mayor: es el que lleva de vuelta. */
const MINOR = [[0, 'm'], [2, 'dim'], [3, ''], [5, 'm'], [7, ''], [8, ''], [10, '']] as const;

/** Los nombres de una progresión en esa tónica. */
export function progression(id: ProgressionId, root: number): string[] {
  const { minor, degrees } = PROGRESSIONS[id];
  return degrees.map((d) => {
    const [up, type] = (minor ? MINOR : MAJOR)[d];
    return `${NOTE_NAMES[(root + up) % 12]}${type}`;
  });
}

/** Un acorde y los pasos en los que manda. */
export interface ChordSpan extends Chord { name: string; start: number; end: number }

/** Los acordes entre dos pasos de la canción, contados desde el primero. Cada uno llega hasta el siguiente. */
export function chordsIn(markers: readonly Marker[], from: number, to: number): ChordSpan[] {
  const all = markers.flatMap((m) => {
    const chord = m.kind === 'chord' ? parseChord(m.name) : undefined;
    return chord ? [{ ...chord, name: m.name, step: m.step }] : [];
  });
  return all.flatMap(({ step, ...chord }, i) => {
    const [start, end] = [Math.max(from, step), Math.min(to, all[i + 1]?.step ?? to)];
    return end > start ? [{ ...chord, start: start - from, end: end - from }] : [];
  });
}

/** El mismo acorde, esos semitonos más arriba. */
export const transposeChord = (name: string, by: number): string => {
  const chord = parseChord(name);
  return chord ? name.replace(/^[A-G][#b♯♭]?/, NOTE_NAMES[(((chord.root + by) % 12) + 12) % 12]) : name;
};

/** Los acordes como notas, cada uno en la inversión que menos se mueve del anterior, alrededor de `middle`. */
export function chordNotes(spans: readonly ChordSpan[], middle = 60): PatternNote[] {
  let before = middle + 3;
  return spans.flatMap(({ root, intervals, start, end }) => {
    const base = intervals.map((x) => root + x);
    const options = base.flatMap((_, turn) => [4, 5].map((octave) =>
      base.map((n, i) => n + 12 * octave + (i < turn ? 12 : 0)).sort((a, b) => a - b)));
    const centre = (notes: readonly number[]) => notes.reduce((a, b) => a + b, 0) / notes.length;
    const best = options.reduce((a, b) => (Math.abs(centre(b) - before) < Math.abs(centre(a) - before) ? b : a));
    before = centre(best);
    return best.map((note): PatternNote => ({ start, length: end - start, note, fine: 0, velocity: DEFAULT_VELOCITY, pan: 0 }));
  });
}

/** Si esa nota es del acorde. */
export const inChord = ({ root, intervals }: Chord, note: number) => intervals.some((x) => (note - root - x) % 12 === 0);

/** Lleva a su acorde las notas que caen en un tiempo; las de paso se quedan. Así una melodía suena con él sin perder su dibujo. */
export function fitToChords(notes: readonly PatternNote[], spans: readonly ChordSpan[]): PatternNote[] {
  return notes.map((n) => {
    const chord = spans.find((c) => n.start >= c.start && n.start < c.end);
    const strong = n.start % 4 === 0 || n.length >= 4;
    if (!chord || !strong || inChord(chord, n.note)) return n;
    // De las dos que quedan igual de cerca, la de abajo.
    const near = [-1, 1, -2, 2, -3, 3, -4, 4, -5, 5, -6, 6].map((d) => n.note + d).find((x) => x >= 0 && x <= 127 && inChord(chord, x));
    return near === undefined ? n : { ...n, note: near };
  });
}
