import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { LANGUAGES, type Language } from '../../src/core/languages.ts';
import { fillText, joinText, MAX_WORDS, phonemesOf, PHONEMES, SLOT, splitText, spread, syllablesOf, wordTable, writtenText } from '../../src/core/speech.ts';

test('separa en sílabas como en castellano', () => {
  const cases = {
    casa: 'ca-sa', canción: 'can-ción', estrella: 'es-tre-lla', corazón: 'co-ra-zón', transporte: 'trans-por-te', perro: 'pe-rro', poeta: 'po-e-ta',
    día: 'dí-a', aire: 'ai-re', cuando: 'cuan-do', queso: 'que-so', guitarra: 'gui-ta-rra', construir: 'cons-truir', obra: 'o-bra', atleta: 'at-le-ta',
    ahora: 'a-ho-ra', rey: 'rey', muy: 'muy', leyes: 'le-yes', baúl: 'ba-úl', noche: 'no-che', agua: 'a-gua', y: 'y', sol: 'sol', instante: 'ins-tan-te',
  };
  expect(Object.fromEntries(Object.keys(cases).map((w) => [w, syllablesOf(w).join('-')]))).toEqual(cases);
});

test('cada sílaba suena como se lee', () => {
  const cases = {
    ca: 'k a', ce: 'z e', que: 'k e', gui: 'g i', ge: 'x e', güe: 'g w e', cho: 'ch o', lla: 'y a', ho: 'o', '-ra': 'r a', ra: 'rr a', '-rra': 'rr a',
    tie: 't j e', hue: 'w e', ai: 'a j', rey: 'rr e j', muy: 'm w i', y: 'i', ya: 'y a', cons: 'k o n s', trans: 't r a n s', '-ción': 'z j o n', '-xi': 'k s i', va: 'b a', ñu: 'ñ u',
    sol: 's o l', '-dí': 'd i', '-a': 'a', ciu: 'z j u', cui: 'k w i',
  };
  expect(Object.fromEntries(Object.keys(cases).map((s) => [s, phonemesOf(s).join(' ')]))).toEqual(cases);
});

test('un texto se reparte en las notas, y vuelve a leerse', () => {
  expect(splitText('¡Hola, cara mía!')).toEqual(['ho', '-la', 'ca', '-ra', 'mí', '-a']);
  // El acorde canta lo mismo; la nota que sobra sigue con la vocal.
  expect(spread([0, 4, 4, 8, 12], 'hola sol')).toEqual(['ho', '-la', '-la', 'sol', '-o~']);
  expect(spread([8, 0], 'uno dos tres')).toEqual(['-no', 'u']);
  expect(spread([0], '  ')).toEqual([undefined]);
  expect(joinText([{ start: 4, text: '-la' }, { start: 0, text: 'ho' }, { start: 0, text: 'ho' }, { start: 8, text: 'sol' }, { start: 9 }, { start: 10, text: '-o~' }])).toBe('hola sol');
});

test('la tabla lleva cada sílaba en su hueco, y lo ilegible canta como una nota sin letra', () => {
  const table = wordTable(['', 'sol', '¿?']);
  const at = (i: number) => [...table.subarray(i * SLOT + 1, i * SLOT + 1 + table[i * SLOT])].map((p) => PHONEMES[p]).join(' ');
  expect([at(0), at(1), at(2)]).toEqual(['l a', 's o l', 'l a']);
  expect(table.length).toBe(MAX_WORDS * SLOT);
  // Más de las que caben no se sale.
  expect(() => wordTable(Array.from({ length: MAX_WORDS + 50 }, () => 'constreñimientos'))).not.toThrow();
});

test('los fonemas son los mismos que en el motor, y en su orden', () => {
  const rust = readFileSync('crates/dsp/src/voice.rs', 'utf8');
  const rows = /const PHONEMES: \[Phoneme; (\d+)\] = \[\n([\s\S]*?)\n\];/.exec(rust)!;
  expect(Number(rows[1])).toBe(PHONEMES.length);
  const names = rows[2].split('\n').map((r) => r.split('// ')[1].split(':')[0]);
  const said: Record<string, string> = { silencio: '', 'y, ll': 'y', j: 'j', 's con voz': 'zz', 'vocal neutra': 'ə', 'e abierta': 'ɛ', 'o abierta': 'ɔ' };
  expect(names.map((n) => said[n] ?? n)).toEqual(PHONEMES.map((p, i) => (i === 25 ? 'j' : p)));
});

/** Lo que canta un texto en ese idioma: las sílabas, y a qué suenan. */
const sung = (language: Language, text: string) => text.split(' ').map((w) => {
  const parts = splitText(w, language);
  return `${parts.join(' ').replace(/ -/g, '-')} ${parts.map((s) => phonemesOf(s, language).join('')).join('.')}`;
});

test('cada idioma se parte y se lee a su manera', () => {
  expect(sung('ca', 'cançó passar casa caixa puig')).toEqual(['can-çó kan.so', 'pa-ssar pa.sa', 'ca-sa ka.zzə', 'ca-ixa ka.sha', 'puig puch']);
  expect(sung('gl', 'unha xeito choiva')).toEqual(['u-nha u.ŋa', 'xei-to shej.to', 'choi-va choj.ba']);
  expect(sung('eu', 'etxera bihotza begiak')).toEqual(['e-txe-ra e.che.ra', 'bi-ho-tza bi.o.tsa', 'be-giak be.gjak']);
  expect(sung('it', 'ciao famiglia bagno che gioia')).toEqual(['cia-o cha.o', 'fa-mi-glia fa.mi.lja', 'ba-gno ba.ño', 'che ke', 'gio-ia dʒo.ja']);
  expect(sung('pt', 'olha coração não gente')).toEqual(['o-lha o.lja', 'co-ra-ção ko.ra.sawŋ', 'não nawŋ', 'gen-te ʒeŋ.ti']);
  expect(sung('fr', 'je petite rose beaucoup nuit soleil quand')).toEqual(['je ʒø', 'pe-tite pø.tit', 'rose rɔzz', 'beau-coup bo.ku', 'nuit nwi', 'so-leil so.lɛj', 'quand kaŋ']);
  expect(sung('en', 'you love never making light table wanted phone sunshine nation')).toEqual([
    'you ju', 'love lʌv', 'nev-er nɛv.əɹ', 'ma-king mej.kɪŋ', 'light lajt', 'ta-ble tʰej.bəl', 'wan-ted wæn.tɪd', 'phone fown', 'sun-shine sʌn.shajn', 'na-tion na.shən']);
  expect(sung('ja', 'さくら きょう kimi ラーメン がっこう shinjitsu')).toEqual(['さ-く-ら sa.ku.ra', 'きょ-う kjo.u', 'ki-mi ki.mi', 'らー-め-ん ra.me.ŋ', 'が-っこ-う ga.ko.u', 'shi-n-ji-tsu shi.ŋ.dʒi.tsu']);
});

test('lo que sobra sigue con la vocal que se canta, no con la que se escribe, y en todos sale algo que cantar', () => {
  expect(spread([0, 4], 'love', 'en')).toEqual(['love', '-ʌ~']);
  expect(phonemesOf('-ʌ~', 'en')).toEqual(['ʌ']);
  expect(spread([0, 4], 'く', 'ja')).toEqual(['く', '-u~']);
  for (const language of LANGUAGES) {
    for (const word of ['strengths', 'aeiou', 'x', 'œuvre', 'ñandú', 'ß', '漢字', 'l’eau', 'rhythm', 'ee', 'yyy', 'queue']) {
      for (const s of splitText(word, language)) for (const p of phonemesOf(s, language)) expect(PHONEMES, `${language} ${word} ${s}`).toContain(p);
      expect(splitText(word, language).join('').replace(/-/g, '')).not.toBe('');
    }
    const table = wordTable(['', '漢'], language);
    expect(table[0]).toBe(2);
    expect(table[SLOT]).toBe(2);
  }
});

test('un guion suelto sostiene la sílaba de antes una nota más, y vuelve a leerse', () => {
  const said = spread([0, 4, 8, 12], 'so - le');
  expect(said).toEqual(['so', '-o~', 'le', '-e~']);
  expect(joinText(said.map((text, start) => ({ start, text })))).toBe('so - le');
  expect(splitText('- a')).toEqual(['a']);
});

test('la letra se enseña como se escribió: con renglones, mayúsculas y lo que aún no tiene nota', () => {
  const words = 'Hola, sol\nque vienes ya';
  const notes = (starts: number[], text = words) => spread(starts, text).map((text, i) => ({ start: starts[i], text }));
  expect(writtenText([], words)).toBe(words);
  expect(writtenText(notes([0, 1, 2]), words)).toBe(words);
  expect(writtenText(notes([0, 1, 2, 3, 4, 5, 6, 7, 8]), words)).toBe(words);
  // Sin letra escrita, la que cantan.
  expect(writtenText(notes([0, 1, 2]), undefined)).toBe('hola sol');
  // Al quitar una nota se va su sílaba; al copiar un trozo, va detrás.
  const all = notes([0, 1, 2, 3, 4, 5, 6]);
  expect(writtenText(all.toSpliced(2, 1), words)).toBe('Hola, \nque vienes ya');
  expect(writtenText([...all, { start: 8, text: 'ho' }, { start: 9, text: '-la' }], words)).toBe(`${words}\nhola`);
  expect(writtenText(notes([0, 1], 'otra cosa'), words)).toBe('otra');
});

test('la letra escrita antes que las notas se reparte en cuanto llegan, y lo que ya tenía la suya no se toca', () => {
  const notes: { start: number; text?: string }[] = [{ start: 0 }];
  fillText(notes, 'Hola sol');
  expect(notes).toEqual([{ start: 0, text: 'ho' }]);
  notes.push({ start: 4 }, { start: 8 }, { start: 12 });
  fillText(notes, 'Hola sol');
  expect(notes.map((n) => n.text)).toEqual(['ho', '-la', 'sol', '-o~']);
  // Copiadas, con su letra: se quedan como están.
  const copied = [...notes, { start: 16, text: 'ho' }, { start: 20 }];
  fillText(copied, 'Hola sol');
  expect(copied.map((n) => n.text)).toEqual(['ho', '-la', 'sol', '-o~', 'ho', undefined]);
});
