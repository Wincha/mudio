export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SOLFEGE: Record<string, string> = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
const LETTERS = Object.fromEntries(Object.entries(SOLFEGE).map(([letter, name]) => [name.toLowerCase(), letter]));

export const NOTE_STYLES = ['letters', 'solfege'] as const;
/** La octava del Do central (la nota MIDI 60), según quién la cuente. */
export const MIDDLES = [5, 4, 3] as const;
/** Cómo se enseñan las notas. Es de quien usa el programa: nada de lo que se guarda en un proyecto depende de esto. */
export interface NoteNaming {
  names: (typeof NOTE_STYLES)[number];
  middle: (typeof MIDDLES)[number];
  /** En el piano roll, el nombre en todas las teclas blancas y no solo en cada Do. */
  all: boolean;
}

export function readNaming(raw: unknown): NoteNaming {
  const { names, middle, all } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { names: NOTE_STYLES.find((v) => v === names) ?? 'letters', middle: MIDDLES.find((v) => v === middle) ?? 5, all: all === true };
}

let shown = readNaming({});
/** Dice si ha cambiado algo: entonces hay que volver a pintar lo que tenga nombres. */
export function showNotes({ names, middle, all }: NoteNaming): boolean {
  const same = names === shown.names && middle === shown.middle && all === shown.all;
  shown = { names, middle, all };
  return !same;
}

const spell = (name: string) => (shown.names === 'solfege' ? name.replace(/^[A-G]/, (letter) => SOLFEGE[letter]) : name);

/** Las doce, como se enseñan. */
export const rootNames = () => NOTE_NAMES.map(spell);
/** Cómo se enseña una nota. */
export const noteName = (n: number) => `${spell(NOTE_NAMES[n % 12])}${Math.floor(n / 12) + shown.middle - 5}`;
/** Con letras y la 60 en C5, se enseñen como se enseñen: para quien no es una persona. */
export const letterName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12)}`;
export const isBlackKey = (n: number) => NOTE_NAMES[((n % 12) + 12) % 12].includes('#');
/** Si su tecla lleva el nombre puesto. */
export const labelled = (n: number) => n % 12 === 0 || (shown.all && !isBlackKey(n));

/** Un acorde, como se enseña: se guardan siempre con letras. */
export const chordLabel = (name: string) => spell(name);
/** Lo que se ha escrito, con letras: «Lam7» es «Am7». «Fadd9» y «Faug» ya lo están. */
export const readChordName = (text: string) => text.trim().replace(/^(do|re|mi|fa(?!dd|ug)|sol|la|si)/i, (name) => LETTERS[name.toLowerCase()]);

export const hertzOf = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** La nota de una frecuencia, con decimales. */
export const pitchOf = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/** La nota más cercana y lo que se aparta de ella, en centésimas: «E2 −9». */
export function exactNote(pitch: number): string {
  const cents = Math.round((pitch - Math.round(pitch)) * 100);
  return `${noteName(Math.round(pitch))}${cents === 0 ? '' : ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}`}`;
}
