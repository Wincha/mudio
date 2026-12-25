export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

/** La nota MIDI 60 es C5. */
export const noteName = (n: number) => `${NOTE_NAMES[n % 12]}${Math.floor(n / 12)}`;

export const hertzOf = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** La nota de una frecuencia, con decimales. */
export const pitchOf = (hz: number) => 69 + 12 * Math.log2(hz / 440);

/** La nota más cercana y lo que se aparta de ella, en centésimas: «E2 −9». */
export function exactNote(pitch: number): string {
  const cents = Math.round((pitch - Math.round(pitch)) * 100);
  return `${noteName(Math.round(pitch))}${cents === 0 ? '' : ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}`}`;
}
