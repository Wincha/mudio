import { describe, expect, it } from 'vitest';
import { scoresOf, SINGER_PHONEMES, singerPhones, type SungNote } from '../../src/core/singer.ts';
import { LANGUAGES } from '../../src/core/languages.ts';
import { octavesFor, SINGERS, singersOf } from '../../src/core/singers.ts';
import { PHONEMES } from '../../src/core/speech.ts';

const note = (start: number, length: number, note: number, text?: string): SungNote => ({ start, length, note, gain: 1, text });
const said = (phones: number[]) => phones.map((p) => SINGER_PHONEMES[p]).join(' ');

describe('cantar con una voz grabada', () => {
  it('los fonemas de un banco son los de la voz, en el mismo sitio, y los suyos detrás', () => {
    expect(SINGER_PHONEMES.slice(0, PHONEMES.length)).toEqual([...PHONEMES]);
    // `KINDS` de `sing.rs`.
    expect(SINGER_PHONEMES).toHaveLength(45);
  });

  it('dice cada sílaba con sus fonemas; en inglés, la r que se sostiene va en una pieza', () => {
    expect(said(singerPhones('can', 'es'))).toBe('k a n');
    expect(said(singerPhones('burn', 'en'))).toBe('b ɚ n');
    expect(said(singerPhones('time', 'en'))).toBe('t a j m');
    // Sin letra, y con algo que no se sabe leer, la de siempre.
    expect(said(singerPhones(undefined, 'es'))).toBe('l a');
    expect(said(singerPhones('123', 'es'))).toBe('l a');
  });

  it('una nota que solo sostiene la vocal sigue la sílaba de antes', () => {
    const [score] = scoresOf([note(0, 0.5, 60, 'sol'), note(0.5, 0.5, 62, '-o~'), note(1, 0.5, 60, 'mar')], 'es');
    expect(score.syllables.map((s) => [s.start, s.end, said(s.phones)])).toEqual([[0, 1, 's o l'], [1, 1.5, 'm a r']]);
    expect(score.notes).toEqual([[0, 60], [0.5, 62], [1, 60]]);
    // Tras un silencio ya no hay nada que sostener: se canta sola.
    expect(scoresOf([note(0, 0.5, 60, 'sol'), note(1, 0.5, 62, '-o~')], 'es')[0].syllables).toHaveLength(2);
  });

  it('un acorde son varias voces, y ninguna canta dos notas a la vez', () => {
    const scores = scoresOf([note(0, 2, 60, 'a'), note(0, 1, 64, 'a'), note(1, 1, 65, 'e')], 'es');
    expect(scores.map((s) => s.notes.map(([, n]) => n))).toEqual([[64, 65], [60]]);
    // La de antes acaba donde empieza la siguiente.
    expect(scoresOf([note(0, 3, 60, 'a'), note(1, 1, 62, 'e')], 'es')[0].syllables.map((s) => s.end)).toEqual([1, 2]);
  });

  it('un paso del rack, que no dice lo que dura, llega hasta el siguiente', () => {
    expect(scoresOf([note(0, 0, 60, 'a'), note(0.25, 0, 60, 'a')], 'es')[0].syllables.map((s) => s.end)).toEqual([0.25, 0.75]);
  });
});

describe('las voces grabadas', () => {
  it('cada una dice en qué idiomas canta, y ninguna en uno que no existe', () => {
    for (const s of SINGERS) for (const l of s.languages) expect(LANGUAGES).toContain(l);
    for (const l of ['es', 'gl', 'eu', 'it', 'pt', 'en'] as const) expect(singersOf(l).map((s) => s.woman), l).toEqual([true, false]);
    for (const l of ['ca', 'ja'] as const) expect(singersOf(l).map((s) => s.woman), l).toEqual([true]);
    // Su «u» y su «eu» no las tiene ninguna.
    expect(singersOf('fr')).toEqual([]);
    expect(new Set(SINGERS.map((s) => s.id)).size).toBe(SINGERS.length);
  });

  it('la melodía se lleva a la octava donde esa voz canta bien', () => {
    expect(octavesFor([], { note: 55 })).toBe(0);
    expect(octavesFor([57, 60, 62], { note: 55 })).toBe(0);
    expect(octavesFor([72, 76, 79], { note: 55 })).toBe(-1);
    expect(octavesFor([40, 43, 45], { note: 55 })).toBe(1);
  });
});
