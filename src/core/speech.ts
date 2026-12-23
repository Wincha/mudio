/**
 * Del texto a lo que canta la voz: separar en sílabas y pasar cada una a fonemas, con las reglas del castellano, que se
 * lee como se escribe. Puro. Una sílaba que no empieza palabra lleva un guion delante («ca», «-ra»): sin él no se sabría si
 * su erre es suave o fuerte.
 */

/** En el orden de `PHONEMES` de `voice.rs`: solo se añade al final. */
export const PHONEMES = [
  '', 'a', 'e', 'i', 'o', 'u', 'j', 'w', 'm', 'n', 'ñ', 'l', 'r', 'rr', 'y', 'p', 't', 'k', 'b', 'd', 'g', 'ch', 'f', 's', 'z', 'x', 'sh', 'zz', 'v',
  'ə', 'ɛ', 'ɔ',
] as const;
export type Phoneme = (typeof PHONEMES)[number];

/** Los números de cada sílaba en la tabla del motor, y las que caben. */
export const SLOT = 16;
const TABLE = 8 * 2048;
export const MAX_WORDS = TABLE / SLOT;
/** Lo que canta una nota sin letra. */
export const PLAIN = 'la';
/** Lo más largo que se guarda en una nota. */
export const MAX_SYLLABLE = 24;

const VOWELS = 'aeiouáéíóúüàèòïâêôãõ';
const isVowel = (c: string | undefined) => c !== undefined && VOWELS.includes(c);
/** Las que se juntan con otra vocal en una sílaba, si no llevan acento. */
const isWeak = (c: string) => 'iuüï'.includes(c);
/** Consonantes que empiezan sílaba juntas. */
const PAIRS = new Set(['pr', 'br', 'tr', 'dr', 'cr', 'kr', 'gr', 'fr', 'pl', 'bl', 'cl', 'kl', 'gl', 'fl', 'vr']);

const plain = (word: string) => word.toLowerCase().normalize('NFC');

/** Las letras de una palabra, con las que suenan como una sola juntas. */
function units(word: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < word.length; i++) {
    const [two, next] = [word.slice(i, i + 2), word[i + 2]];
    if (['ch', 'll', 'rr', 'sh', 'ny'].includes(two) || (two === 'qu' && 'eéií'.includes(next ?? ' ')) || (two === 'gu' && 'eéií'.includes(next ?? ' '))) {
      out.push(two);
      i++;
    } else {
      out.push(word[i]);
    }
  }
  return out;
}

/** Las sílabas de una palabra, tal como está escrita. */
export function syllablesOf(word: string): string[] {
  const letters = units(plain(word));
  // La y final suena como una i: «muy», «rey».
  const vocal = letters.map((c, i) => isVowel(c) || (c === 'y' && !isVowel(letters[i + 1])));
  /** Dónde empieza y acaba cada núcleo. */
  const cores: [number, number][] = [];
  for (let i = 0; i < letters.length; i++) {
    if (!vocal[i]) continue;
    const last = cores.at(-1);
    const [before, now] = [letters[i - 1], letters[i]];
    const together = last !== undefined && last[1] === i - 1 && (isWeak(before) || isWeak(now) || now === 'y') && !(isWeak(before) && !isWeak(now) && 'íú'.includes(now));
    if (together) last[1] = i;
    else cores.push([i, i]);
  }
  if (cores.length < 2) return letters.length > 0 ? [letters.join('')] : [];
  const cuts = cores.slice(1).map(([start], k) => {
    const from = cores[k][1] + 1;
    const between = letters.slice(from, start);
    const pair = between.length > 1 && PAIRS.has(between.slice(-2).join(''));
    // Una consonante va con la siguiente; las que no se juntan, se reparten.
    return start - (between.length === 0 ? 0 : pair || between.length > 3 ? 2 : 1);
  });
  return [0, ...cuts].map((from, i) => letters.slice(from, cuts[i] ?? letters.length).join(''));
}

/** Un texto entero en sílabas, con su guion las que no empiezan palabra. */
export const splitText = (text: string): string[] => text.split(/[^\p{L}\p{M}'’]+/u).filter(Boolean)
  .flatMap((word) => syllablesOf(word.replace(/['’]/g, '')).map((s, i) => (i === 0 ? s : `-${s}`).slice(0, MAX_SYLLABLE)));

const SIMPLE: Record<string, Phoneme[]> = {
  a: ['a'], á: ['a'], à: ['a'], â: ['a'], ã: ['a'], e: ['e'], é: ['e'], ê: ['e'], è: ['ɛ'], í: ['i'], ï: ['i'], o: ['o'], ó: ['o'], ô: ['o'], õ: ['o'], ò: ['ɔ'], ú: ['u'], ü: ['u'],
  b: ['b'], ch: ['ch'], d: ['d'], f: ['f'], gu: ['g'], h: [], j: ['x'], k: ['k'], l: ['l'], ll: ['y'], m: ['m'], n: ['n'], ñ: ['ñ'], ny: ['ñ'], p: ['p'], q: ['k'], qu: ['k'], rr: ['rr'],
  s: ['s'], sh: ['sh'], t: ['t'], v: ['b'], w: ['w'], x: ['k', 's'], z: ['z'], ç: ['s'],
};

/** Los fonemas de una sílaba. */
export function phonemesOf(syllable: string): Phoneme[] {
  const inside = syllable.startsWith('-');
  const letters = units(plain(syllable).replace(/^-/, ''));
  const out: Phoneme[] = [];
  letters.forEach((c, i) => {
    const [before, next] = [letters[i - 1], letters[i + 1]];
    const soft = next !== undefined && 'eéèêiíï'.includes(next);
    if (c === 'c') out.push(soft ? 'z' : 'k');
    else if (c === 'g') out.push(soft ? 'x' : 'g');
    // Fuerte al empezar palabra; suave dentro, y al cerrar una sílaba.
    else if (c === 'r') out.push(i === 0 && !inside ? 'rr' : 'r');
    else if (c === 'y' && isVowel(next)) out.push('y');
    // Junto a otra vocal, la i y la u no se sostienen («tie», «hue», «ai»); de dos seguidas, manda la segunda («ciu», «cui»).
    else if ('iuüy'.includes(c)) {
      const [glide, whole]: Phoneme[] = c === 'i' || c === 'y' ? ['j', 'i'] : ['w', 'u'];
      const leads = isVowel(next) || next === 'y';
      const closes = isVowel(before) && !isWeak(before);
      out.push(leads || closes ? glide : whole);
    } else out.push(...SIMPLE[c] ?? []);
  });
  return out.slice(0, SLOT - 1);
}

/** La tabla de sílabas que recibe el motor. La primera es la de las notas sin letra. */
export function wordTable(words: readonly string[]): Float32Array {
  const table = new Float32Array(TABLE);
  [PLAIN, ...words.slice(1, MAX_WORDS)].forEach((word, i) => {
    const said = phonemesOf(word);
    // Lo que no se sabe leer se canta como una nota sin letra.
    const kept = said.length > 0 ? said : phonemesOf(PLAIN);
    table[i * SLOT] = kept.length;
    kept.forEach((p, k) => { table[i * SLOT + 1 + k] = PHONEMES.indexOf(p); });
  });
  return table;
}

/**
 * Reparte un texto en las notas, de la primera a la última; las que empiezan a la vez cantan lo mismo. Si sobran notas,
 * siguen con la última vocal; si sobran sílabas, se quedan fuera. Devuelve lo que canta cada una, en el orden recibido.
 */
export function spread(starts: readonly number[], text: string): (string | undefined)[] {
  const syllables = splitText(text);
  if (syllables.length === 0) return starts.map(() => undefined);
  const moments = [...new Set(starts)].sort((a, b) => a - b);
  const held = [...syllables.at(-1)!].filter((c) => isVowel(c)).at(-1) ?? 'a';
  return starts.map((start) => syllables[moments.indexOf(start)] ?? `-${held}`);
}

/** Lo que cantan esas notas, para volver a enseñarlo como texto. */
export function joinText(notes: readonly { start: number; text?: string }[]): string {
  const seen = new Set<number>();
  return [...notes].sort((a, b) => a.start - b.start).flatMap((n) => {
    if (!n.text || seen.has(n.start)) return [];
    seen.add(n.start);
    return [n.text];
  }).join(' ').replace(/ -/g, '');
}
