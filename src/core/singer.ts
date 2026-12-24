import { type Language } from './languages.ts';
import { PHONEMES, phonemesOf, PLAIN, SUNG } from './speech.ts';

/**
 * Cantar la letra de un canal con la voz grabada de una persona. Lo calcula `fx/sing.rs`, una vez, con lo que esa persona
 * leyó. Aquí, de las notas a lo que espera. Puro.
 */

/** Los de `speech.ts` y, detrás, los que solo tiene un banco: la r que se sostiene de «burn». En el orden de `sing.rs`. */
export const SINGER_PHONEMES: readonly string[] = [...PHONEMES, 'ɚ'];

/** Una nota de lo que se canta, en segundos. Sin duración, hasta la siguiente. */
export interface SungNote { start: number; length: number; note: number; gain: number; text?: string }

export interface Syllable { start: number; end: number; gain: number; phones: number[] }
/** Una voz: sus sílabas y el tono desde cada segundo. Una sílaba puede llevar varias notas. */
export interface Score { syllables: Syllable[]; notes: [start: number, note: number][] }

/** Las que empiezan a la vez, en segundos. */
const TOGETHER = 0.002;
/** Un hueco más corto no corta la sílaba que se sostiene. */
const JOINED = 0.12;
/** Lo que dura la última, si no lo dice, y lo más que puede durar cualquiera de las que no lo dicen. */
const STEP = 0.5;

/** Lo que se dice en una sílaba, por su número en `SINGER_PHONEMES`. */
export function singerPhones(text: string | undefined, language: Language): number[] {
  const said = phonemesOf(text ?? PLAIN, language);
  const all = (said.some((p) => p) ? said : phonemesOf(PLAIN)).filter((p) => p && p !== 'ʰ');
  return all.flatMap((p, i): string[] => {
    // Delante de una vocal, la r es suya: «very».
    if (p === 'ə' && all[i + 1] === 'ɹ' && !SUNG.has(all[i + 2])) return ['ɚ'];
    return p === 'ɹ' && all[i - 1] === 'ə' && !SUNG.has(all[i + 1]) ? [] : [p];
  }).map((p) => SINGER_PHONEMES.indexOf(p));
}

/** Reparte las notas en voces, de la más aguda a la más grave: cada una canta una nota cada vez. */
export function scoresOf(notes: readonly SungNote[], language: Language): Score[] {
  const voices: SungNote[][] = [];
  const sorted = notes.toSorted((a, b) => (Math.abs(a.start - b.start) < TOGETHER ? b.note - a.note : a.start - b.start));
  let voice = 0;
  sorted.forEach((n, i) => {
    voice = i > 0 && n.start - sorted[i - 1].start < TOGETHER ? voice + 1 : 0;
    (voices[voice] ??= []).push(n);
  });
  return voices.map((all) => {
    const score: Score = { syllables: [], notes: [] };
    all.forEach((n, i) => {
      const next = all[i + 1]?.start ?? Infinity;
      const end = Math.min(next, n.start + (n.length || STEP));
      const last = score.syllables.at(-1);
      score.notes.push([n.start, n.note]);
      // Solo sostiene la vocal de antes: la sílaba sigue, en otra nota.
      if (n.text?.endsWith('~') && last && n.start - last.end < JOINED) last.end = end;
      else score.syllables.push({ start: n.start, end, gain: n.gain, phones: singerPhones(n.text, language) });
    });
    return score;
  });
}
