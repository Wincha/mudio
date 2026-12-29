import { READINGS, sayWith, type Language } from './languages.ts';

/**
 * Del texto a lo que canta la voz: separar en sílabas y pasar cada una a fonemas. Aquí van las reglas del castellano, que se
 * lee como se escribe; las de los demás, en `languages.ts`. Puro. Una sílaba que no empieza palabra lleva un guion delante («ca», «-ra»): sin él no se sabría si
 * su erre es suave o fuerte.
 */

/** En el orden de `PHONEMES` de `voice.rs`: solo se añade al final. */
export const PHONEMES = [
  '', 'a', 'e', 'i', 'o', 'u', 'j', 'w', 'm', 'n', 'ñ', 'l', 'r', 'rr', 'y', 'p', 't', 'k', 'b', 'd', 'g', 'ch', 'f', 's', 'z', 'x', 'sh', 'zz', 'v',
  'ə', 'ɛ', 'ɔ',
  'ɪ', 'ʊ', 'ʌ', 'æ', 'ü', 'ø', 'ɹ', 'ʒ', 'ŋ', 'ð', 'h', 'ʰ',
] as const;
export type Phoneme = (typeof PHONEMES)[number];
/** Al final de lo que canta una nota, si solo sostiene la vocal de la de antes. */
const HOLD = '~';
/** Las vocales. */
export const SUNG: ReadonlySet<Phoneme> = new Set(['a', 'e', 'i', 'o', 'u', 'ə', 'ɛ', 'ɔ', 'ɪ', 'ʊ', 'ʌ', 'æ', 'ü', 'ø']);

/** Los números de cada sílaba en la tabla del motor, y las que caben. */
export const SLOT = 16;
const TABLE = 8 * 2048;
export const MAX_WORDS = TABLE / SLOT;
/** Lo que canta una nota sin letra. */
export const PLAIN = 'la';
/** Lo más largo que se guarda en una nota. */
export const MAX_SYLLABLE = 24;

const VOWELS = 'aeiouáéíóúüàèòïâêôãõìùîûëœ';
const isVowel = (c: string | undefined) => c !== undefined && VOWELS.includes(c);
/** Las que se juntan con otra vocal en una sílaba, si no llevan acento. */
const isWeak = (c: string) => 'iuüï'.includes(c);
/** Consonantes que empiezan sílaba juntas. */
const PAIRS = new Set(['pr', 'br', 'tr', 'dr', 'cr', 'kr', 'gr', 'fr', 'pl', 'bl', 'cl', 'kl', 'gl', 'fl', 'vr']);

const plain = (word: string) => word.toLowerCase().normalize('NFC');

/** Las letras de una palabra, con las que suenan como una sola juntas: las del castellano, o las que se digan. */
function units(word: string, joined?: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < word.length; i++) {
    const own = joined?.find((u) => word.startsWith(u, i) && (!/[qg]u$/.test(u) || /[eiéèêìí]/.test(word[i + 2] ?? '')));
    if (own) {
      out.push(own);
      i += own.length - 1;
      continue;
    }
    if (joined) {
      out.push(word[i]);
      continue;
    }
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
export function syllablesOf(word: string, language: Language = 'es'): string[] {
  const reading = language === 'es' ? undefined : READINGS[language];
  if (reading?.split) return reading.split(plain(word));
  const letters = units(plain(word), reading?.units);
  // La y final suena como una i: «muy», «rey».
  const vocal = letters.map((c, i) => [...c].every(isVowel) || (c === 'y' && !isVowel(letters[i + 1])));
  /** Dónde empieza y acaba cada núcleo. */
  const cores: [number, number][] = [];
  for (let i = 0; i < letters.length; i++) {
    if (!vocal[i]) continue;
    const last = cores.at(-1);
    const [before, now] = [letters[i - 1], letters[i]];
    const together = last !== undefined && last[1] === i - 1 && (isWeak(before) || isWeak(now) || now === 'y') && !(isWeak(before) && !isWeak(now) && 'íú'.includes(now));
    // Entre dos vocales, la i va con la segunda: «pla-ya», «pa-ra-no-ia».
    if (together && last[1] > last[0] && before === 'i' && !isWeak(now) && isVowel(letters[i - 2]) && !isWeak(letters[i - 2])) {
      last[1] = i - 2;
      cores.push([i - 1, i]);
    } else if (together) last[1] = i;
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

/** Lo que canta una nota que sostiene la vocal de esa sílaba. Con su símbolo: lo que se sostiene en «love» no es lo que se escribe. */
export const hold = (syllable: string, language: Language) => `-${phonemesOf(syllable, language).find((p) => SUNG.has(p)) ?? 'a'}${HOLD}`;

/** Las sílabas de un texto y de qué letras sale cada una. Un guion suelto, «so - le», sostiene la de antes una nota más. */
function piecesOf(text: string, language: Language): { syllable: string; from: number; to: number }[] {
  const out: { syllable: string; from: number; to: number }[] = [];
  for (const { 0: word, index } of text.matchAll(/[\p{L}\p{M}'’]+|(?<=^|\s)-(?=\s|$)/gu)) {
    if (word === '-') {
      const last = out.at(-1);
      if (last) out.push({ syllable: hold(last.syllable, language), from: index, to: index + 1 });
      continue;
    }
    const parts = syllablesOf(word.replace(/['’]/g, ''), language);
    // Si al leerla cambia de largo, la palabra entera va con la primera.
    const exact = parts.join('').length === word.length;
    let at = index;
    parts.forEach((s, i) => {
      const to = exact ? at + s.length : index + word.length;
      out.push({ syllable: (i === 0 ? s : `-${s}`).slice(0, MAX_SYLLABLE), from: at, to });
      at = to;
    });
  }
  return out;
}

/** Lo mismo, tal como está escrito: con sus mayúsculas y sus signos. */
export function writtenSyllables(text: string, language: Language = 'es'): string[] {
  const pieces = piecesOf(text, language);
  return pieces.map(({ syllable, from, to }, i) => {
    if (syllable.endsWith(HOLD)) return syllable;
    const inside = syllable.startsWith('-');
    // Los signos van con la palabra a la que están pegados.
    const before = inside ? '' : /\S*$/.exec(text.slice(pieces[i - 1]?.to ?? 0, from))![0];
    const after = pieces[i + 1]?.syllable.startsWith('-') && !pieces[i + 1].syllable.endsWith(HOLD) ? '' : /^\S*/.exec(text.slice(to, pieces[i + 1]?.from))![0];
    return `${inside ? '-' : ''}${before}${text.slice(from, to)}${after}`;
  });
}

/** Un texto entero en sílabas, con su guion las que no empiezan palabra. */
export const splitText = (text: string, language: Language = 'es'): string[] => piecesOf(text, language).map((p) => p.syllable);

const SIMPLE: Record<string, Phoneme[]> = {
  a: ['a'], á: ['a'], à: ['a'], â: ['a'], ã: ['a'], e: ['e'], é: ['e'], ê: ['e'], è: ['ɛ'], í: ['i'], ï: ['i'], o: ['o'], ó: ['o'], ô: ['o'], õ: ['o'], ò: ['ɔ'], ú: ['u'], ü: ['u'],
  b: ['b'], ch: ['ch'], d: ['d'], f: ['f'], gu: ['g'], h: [], j: ['x'], k: ['k'], l: ['l'], ll: ['y'], m: ['m'], n: ['n'], ñ: ['ñ'], ny: ['ñ'], p: ['p'], q: ['k'], qu: ['k'], rr: ['rr'],
  s: ['s'], sh: ['sh'], t: ['t'], v: ['b'], w: ['w'], x: ['k', 's'], z: ['z'], ç: ['s'],
};

/** Los fonemas de una sílaba. */
export function phonemesOf(syllable: string, language: Language = 'es'): Phoneme[] {
  const alone = syllable.endsWith(HOLD) ? PHONEMES.find((p) => SUNG.has(p) && syllable === `-${p}${HOLD}`) : undefined;
  if (alone) return [alone];
  if (language !== 'es') return sayWith(READINGS[language], plain(syllable)).slice(0, SLOT - 1);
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
export function wordTable(words: readonly string[], language: Language = 'es'): Float32Array {
  const table = new Float32Array(TABLE);
  [PLAIN, ...words.slice(1, MAX_WORDS)].forEach((word, i) => {
    const said = phonemesOf(word, language);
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
export function spread(starts: readonly number[], text: string, language: Language = 'es'): (string | undefined)[] {
  const syllables = splitText(text, language);
  if (syllables.length === 0) return starts.map(() => undefined);
  const moments = [...new Set(starts)].sort((a, b) => a - b);
  const held = hold(syllables.at(-1)!, language);
  return starts.map((start) => syllables[moments.indexOf(start)] ?? held);
}

type Sung = readonly { start: number; text?: string }[];

/** Las sílabas que cantan esas notas, sin las del final que solo sostienen. */
function sungBy(notes: Sung): string[] {
  const seen = new Set<number>();
  const all = [...notes].sort((a, b) => a.start - b.start).flatMap((n) => {
    if (!n.text || seen.has(n.start)) return [];
    seen.add(n.start);
    return [n.text];
  });
  return all.slice(0, all.findLastIndex((s) => !s.endsWith(HOLD)) + 1);
}

/** Lo que cantan esas notas, para volver a enseñarlo como texto. */
export const joinText = (notes: Sung): string => sungBy(notes)
  .reduce((text, s, i, all) => {
    if (s.endsWith(HOLD)) return `${text} -`;
    const inside = s.startsWith('-') && !all[i - 1]?.endsWith(HOLD);
    return inside ? text + s.slice(1) : `${text} ${s.replace(/^-/, '')}`;
  }, '').trim();

/**
 * La letra que cantan esas notas, tal como se escribió (`words`): con sus renglones, sus mayúsculas y lo que aún no tenga nota.
 * Si se han quitado o repetido notas, con eso cambiado; y si no se parece a lo escrito, lo que se canta.
 */
export function writtenText(notes: Sung, words: string | undefined, language: Language = 'es'): string {
  if (!words) return joinText(notes);
  const sung = sungBy(notes);
  const pieces = piecesOf(words, language);
  const gone: typeof pieces = [];
  let at = 0;
  for (const p of pieces) {
    if (at === sung.length) break;
    if (p.syllable === sung[at]) at++;
    else gone.push(p);
  }
  if (at < sung.length) {
    // Lo escrito, y detrás lo que se haya copiado.
    const more = gone.length === 0 ? sung.slice(at) : undefined;
    return more ? `${words.trimEnd()}\n${joinText(more.map((text, start) => ({ start, text })))}` : joinText(notes);
  }
  return gone.reduceRight((text, { from, to }) => text.slice(0, from) + text.slice(to), words).replace(/[^\S\n]{2,}/g, ' ');
}

/** Si a la letra escrita le quedan sílabas sin nota y han llegado notas sin letra, la vuelve a repartir en todas. */
export function fillText(notes: { start: number; text?: string }[], words: string, language: Language = 'es'): void {
  if (notes.every((n) => n.text)) return;
  const written = writtenText(notes, words, language);
  if (splitText(written, language).length <= sungBy(notes).length) return;
  const said = spread(notes.map((n) => n.start), written, language);
  notes.forEach((n, i) => { n.text = said[i]; });
}
