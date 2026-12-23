import type { Phoneme } from './speech.ts';

/**
 * Cómo se leen cantando otros idiomas: dónde se parte una palabra y a qué suena cada sílaba. Son reglas y listas propias, sin
 * diccionario: lo que se escribe como se dice sale bien, y en inglés y en francés, casi todo. Lo que falle se arregla
 * escribiendo la sílaba como suena.
 */

/** Se guarda el lugar: solo se añade al final. El primero, el castellano, lo lee `speech.ts`. */
export const LANGUAGES = ['es', 'ca', 'gl', 'eu', 'it', 'pt', 'fr', 'en', 'ja'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Un trozo de la sílaba y los fonemas que da, separados por espacios. Vale la primera que encaja. */
type Rule = readonly [string, string];

export interface Reading {
  /** Lo que se escribe con varias letras y suena como una, para no partirlo. Las reglas de las vocales son las del castellano. */
  units?: readonly string[];
  /** O cómo partir una palabra, si no va así. */
  split?(word: string): string[];
  rules: readonly Rule[];
  /** Sílabas que no siguen las reglas. */
  odd?: Readonly<Record<string, string>>;
}

const list = (text: string): Record<string, string> => Object.fromEntries(text.trim().split(/\s*;\s*/).map((x) => x.split('=') as [string, string]));

/** Consonantes que suenan como se escriben en todos. */
const PLAIN: readonly Rule[] = [...'bdfklmnpstvw'].map((c): Rule => [`${c}+`, c]);
const VOWELS: readonly Rule[] = [
  ['[iíï](?=[aeouáéóúàèòâêôãõ])', 'j'], ['[uúü](?=[aeioáéíóàèòâêôãõ])', 'w'], ['(?<=[aeoáéóàèòâêôãõ])[iï]', 'j'], ['(?<=[aeoáéóàèòâêôãõ])[uü]', 'w'],
  ['[aáàâ]', 'a'], ['[èê]', 'ɛ'], ['[eé]', 'e'], ['[iíìï]', 'i'], ['[ò]', 'ɔ'], ['[oóô]', 'o'], ['[uúùü]', 'u'],
];

/**
 * Parte por los grupos de vocales de `core`, sin los mudos: los de `mute`, que dice dónde empieza el que se calla del final.
 * Entre dos, lo más largo de `onsets` va con la segunda.
 */
function splitter(core: RegExp, mute: RegExp, onsets: ReadonlySet<string>, exceptions: Readonly<Record<string, string>> = {}) {
  return (word: string): string[] => {
    if (Object.hasOwn(exceptions, word)) return exceptions[word].split('-');
    const all = [...word.matchAll(core)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
    const silent = mute.exec(word)?.index;
    const heard = all.filter((c) => c.start !== silent);
    const cores = heard.length > 0 ? heard : all;
    const cuts = cores.slice(1).map(({ start }, i) => {
      let cut = start;
      // Al menos una consonante, y todas las que puedan empezar sílaba.
      for (let at = start - 1; at >= cores[i].end; at--) if (at === start - 1 || onsets.has(word.slice(at, start))) cut = at;
      return cut;
    });
    return [0, ...cuts].map((from, i) => word.slice(from, cuts[i] ?? word.length)).filter(Boolean);
  };
}
const set = (text: string) => new Set(text.split(' '));

const catalan: Reading = {
  units: ['ny', 'll', 'rr', 'ss', 'tx', 'ix', 'qu', 'gu', 'tg', 'tj', 'l·l'],
  rules: [
    ['^-ix', 'sh'], ['^-', ''], ['u(?=ig$)', 'u'], ['(?<=[aeiou])ig$', 'ch'], ['ny', 'ñ'], ['l·l', 'l'], ['ll', 'y'], ['t[xg]', 'ch'], ['tj', 'd ʒ'], ['(?<=[aeou])ix', 'sh'], ['ss', 's'], ['rr', 'rr'],
    ['qu(?=[eiéèí])', 'k'], ['gu(?=[eiéèí])', 'g'], ['[qg]ü', 'k w'], ['q', 'k'], ['c(?=[eiéèí])', 's'], ['c', 'k'], ['ç', 's'],
    ['g(?=[eiéèí])', 'ʒ'], ['j', 'ʒ'], ['g', 'g'], ['x', 'sh'], ['z', 'zz'], ['(?<=^-)s(?=[aeiouàèéíòóú])', 'zz'], ['v', 'b'], ['h', ''],
    // Al final de palabra no se sabe si lo es, pero lo átono es lo corriente.
    ['(?<=^-[^aeiou]*)a(?=s?$)', 'ə'], ['(?<=^-[^aeiou]*)e(?=s?$)', 'ə'],
    ['r$', ''], ['^r', 'rr'], ['r', 'r'], ['y', 'i'], ...VOWELS, ...PLAIN,
  ],
};

const galician: Reading = {
  units: ['ch', 'll', 'rr', 'nh', 'qu', 'gu'],
  rules: [
    ['^-', ''], ['ch', 'ch'], ['ll', 'y'], ['nh', 'ŋ'], ['rr', 'rr'], ['qu', 'k'], ['gu(?=[eiéí])', 'g'], ['gü', 'g w'], ['c(?=[eiéí])', 'z'], ['[cq]', 'k'], ['z', 'z'],
    ['x', 'sh'], ['j', 'ʒ'], ['g', 'g'], ['ñ', 'ñ'], ['v', 'b'], ['h', ''], ['(?<=[aeiouáéíóú])n$', 'ŋ'], ['^r', 'rr'], ['r', 'r'], ['y', 'i'], ...VOWELS, ...PLAIN,
  ],
};

const basque: Reading = {
  units: ['tx', 'tz', 'ts', 'rr', 'll', 'dd', 'tt'],
  rules: [
    ['^-', ''], ['tx', 'ch'], ['t[sz]', 't s'], ['x', 'sh'], ['z', 's'], ['rr', 'rr'], ['ll|dd', 'y'], ['tt', 'ch'], ['j', 'y'], ['ñ', 'ñ'], ['g', 'g'], ['c', 'k'], ['v', 'b'], ['h', ''],
    ['^r', 'rr'], ['r', 'r'], ['y', 'y'], ...VOWELS, ...PLAIN,
  ],
};

const italian: Reading = {
  units: ['gli', 'gn', 'ch', 'gh', 'sc', 'qu'],
  rules: [
    ['^-', ''], ['sci(?=[aouàòù])', 'sh'], ['sc(?=[eièéì])', 'sh'], ['gli(?=[aeouàèéòù])', 'l j'], ['gli', 'l j i'], ['gn', 'ñ'],
    ['c+h', 'k'], ['g+h', 'g'], ['c+i(?=[aeouàòù])', 'ch'], ['c+(?=[eièéì])', 'ch'], ['g+i(?=[aeouàòù])', 'd ʒ'], ['g+(?=[eièéì])', 'd ʒ'], ['c*qu', 'k w'], ['c+', 'k'], ['g+', 'g'],
    ['z+', 't s'], ['h', ''], ['j', 'j'], ['x', 'k s'], ['y', 'i'], ['rr|^r', 'rr'], ['r', 'r'], ...VOWELS, ...PLAIN,
  ],
};

const portuguese: Reading = {
  units: ['lh', 'nh', 'ch', 'rr', 'ss', 'qu', 'gu', 'ão', 'ãe', 'õe'],
  rules: [
    ['^-', ''], ['ão', 'a w ŋ'], ['ãe', 'a j ŋ'], ['õe', 'o j ŋ'], ['ã', 'a ŋ'], ['õ', 'o ŋ'], ['em$', 'e j ŋ'], ['(?<=[aeiouâêô])[mn](?![aeiou])', 'ŋ'],
    ['lh', 'l j'], ['nh', 'ñ'], ['ch', 'sh'], ['rr|^r', 'rr'], ['ss', 's'], ['qu(?=[eiéêí])', 'k'], ['gu(?=[eiéêí])', 'g'], ['q', 'k'],
    ['c(?=[eiéêí])', 's'], ['c', 'k'], ['ç', 's'], ['g(?=[eiéêí])', 'ʒ'], ['j', 'ʒ'], ['g', 'g'], ['x', 'sh'], ['z', 'zz'], ['(?<=^-)s(?=[aeiouáéíóúâêôãõ])', 'zz'], ['h', ''],
    ['(?<=^-[^aeiou]*)o(?=s?$)', 'u'], ['(?<=^-[^aeiou]*)e(?=s?$)', 'i'], ['é', 'ɛ'], ['ê', 'e'], ['ó', 'ɔ'], ['r', 'r'], ['y', 'i'], ...VOWELS, ...PLAIN,
  ],
};

const NASAL = '(?![aeiouyéèêàâîôûhmn])';
const french: Reading = {
  // La e del final no se canta sola: va con lo de antes. La de «je» y «le», sí.
  split: splitter(/eau|œu|oin|ou[aiéè]?|ie[nu]?|i[oaéè]|(?<![qg])ui|eu|[ao][iîuû]|ei|ay|(?<!q|g(?=u[eiéèêy]))[aeiouyàâéèêëîïôûùü]/g, /es?$/,
    set('bl br ch cl cr dr fl fr gl gn gr gu ph pl pr qu ss th tr vr')),
  rules: [
    ['^-', ''], ['tion', 's j o ŋ'], ['eau', 'o'], ['ail(?:le?s?)?$', 'a j'], ['euil(?:le?s?)?$', 'ø j'], ['ouil(?:le?s?)?$', 'u j'], ['eil(?:le?s?)?$', 'ɛ j'], ['au', 'o'], ['(?<=[aeou])ill', 'j'], ['ille?s?$', 'i j'], ['œu|eu', 'ø'], ['ou(?=[aeiéè])', 'w'], ['o[uùû]', 'u'],
    ['oin', 'w ɛ ŋ'], [`(?:ai|ei|[iy])[nm]${NASAL}`, 'ɛ ŋ'], ['ien$', 'j ɛ ŋ'], [`u[nm]${NASAL}`, 'ø ŋ'], [`[ae][nm]${NASAL}`, 'a ŋ'], [`o[nm]${NASAL}`, 'o ŋ'],
    ['o[iî]', 'w a'], ['a[iî]|e[iî]|[èêë]', 'ɛ'], ['é', 'e'], ['e[rz]$', 'e'], ['et$', 'ɛ'], ['ui', 'w i'],
    ['ch', 'sh'], ['ph', 'f'], ['th', 't'], ['gn', 'ñ'], ['qu?', 'k'], ['gu(?=[eiéèêy])', 'g'], ['ge(?=[aou])', 'ʒ'], ['g(?=[eiéèêy])', 'ʒ'], ['j', 'ʒ'], ['g+', 'g'],
    ['c+(?=[eiéèêy])', 's'], ['ç', 's'], ['c+', 'k'], ['h', ''],
    // Lo último no suena, salvo lo que se lee: «sac», «fil», «neuf», «mer».
    ['(?<=[aeiouyàâéèêëîïôûùüœnrl])[dtpsxz]+$', ''], ['(?<=[aeiouyàâéèêëîïôûùüœ].*)es?$', ''],
    ['ss', 's'], ['(?<=^-)s(?=[aeiouyéèêàâîôû])', 'zz'], ['(?<=[aeiouyéèêàâîôû])s(?=e)', 'zz'], ['x', 'k s'], ['z', 'zz'],
    ['e(?=(?:ll|tt|ss|[^aeiouy]{2}|[clfr]$))', 'ɛ'], ['e', 'ø'], ['[uûùü]', 'ü'], ['[iîïy](?=es?$)', 'i'], ['[iîïy](?=[eéoaè])', 'j'], ['[iîïy]', 'i'], ['[aàâ]', 'a'], ['o(?=.*[^aeiou].*$)', 'ɔ'], ['[oô]', 'o'],
    ['r+', 'r'], ...PLAIN,
  ],
  odd: list('est=ɛ;et=e;les=l e;des=d e;mes=m e;tes=t e;ses=s e;ces=s e;je=ʒ ø;eux=ø;yeux=j ø;un=ø ŋ;femme=f a m;mer=m ɛ r;hier=j ɛ r;fier=f j ɛ r;cher=sh ɛ r;fils=f i s;œil=ø j;ville=v i l;mille=m i l;sens=s a ŋ s;plus=p l ü;tous=t u s;dix=d i s;six=s i s;eu=ü;pays=p e i;temps=t a ŋ;corps=k ɔ r;-ment=m a ŋ;pied=p j e;clef=k l e;nuit=n w i'),
};

/** Palabras en las que una consonante suelta se queda con la vocal de antes, que por eso es breve; y otras que no se ven venir. */
const ENGLISH_SPLITS = Object.fromEntries((`nev-er ev-er ev-ery ev-ery-thing ev-ery-one for-ev-er riv-er heav-en heav-y sev-en giv-en liv-ing giv-ing lov-er lov-ing lov-ers com-ing some-thing some-one some-times some-where
 an-y man-y bod-y an-y-one an-y-thing no-thing noth-ing oth-er moth-er broth-er fath-er an-oth-er to-geth-er whe-ther feath-er weath-er mon-ey hon-ey sto-ry sor-ry mem-ory min-ute sec-ond shad-ow
 wom-an wom-en cit-y pit-y pret-ty lit-tle mid-dle peo-ple an-gel dan-ger strang-er fin-ger sing-er sing-ing long-ing bring-ing cry-ing fly-ing try-ing say-ing play-ing go-ing do-ing be-ing see-ing
 ho-ly o-nly ear-ly real-ly love-ly lone-ly ba-by lad-y lat-er cra-zy whis-per whis-per-ing ti-ny e-nough be-fore be-cause be-lieve be-gin be-long to-night to-day to-mor-row a-gain a-round a-bout a-bove a-way a-lone a-live
 mu-sic plan-et spir-it lim-it vis-it mir-a-cle beau-ti-ful won-der-ful dif-fer-ent fam-i-ly hap-py hap-pen sum-mer win-ter for-get for-give in-side out-side with-out with-in in-to on-to
 re-mem-ber re-al ide-a i-de-a ra-di-o vid-e-o o-cean di-a-mond qui-et sci-ence sud-den-ly ques-tion heart-beat hand-some eyes eye peace-ful care-ful wa-ter wait-ing
 prom-ise prom-is-es hon-est mod-ern trav-el sev-er-al gen-er-al nat-u-ral im-ag-ine mag-ic trag-ic mel-o-dy har-mo-ny chem-is-try for-ev-er-more what-ev-er how-ev-er who-ev-er ho-tel mo-tel`)
  .split(/\s+/).map((w) => [w.replace(/-/g, ''), w]));

const english: Reading = {
  split: splitter(
    // La y y la w que cierran van con su vocal; delante de otra, son consonantes.
    /(?:(?<=[ct])i[aou]|i(?=[aou])|(?<!q)u(?=[ae](?!$))|[aeiou](?=ing$)|(?<=q)u[aeiou]+|[aeiou]+)(?:[yw](?![aeiou]))?|y(?![aeiou])/g,
    // La e muda del final, y la de «-ed» y «-es»; la de «ta-ble» no lo es.
    /(?<=[^aeiou])(?<![^aeiouy]l)e$|(?<=[^aeioutd])ed$|(?<=[^aeiouszxcgh])es$/,
    set('bl br ch cl cr dl dr fl fr gl gr kl kn ph pl pr qu sc sch scr sh shr sk sl sm sn sp spl spr squ st str sw th thr tl tr tw wh wr zl'), ENGLISH_SPLITS),
  rules: [
    // Finales que no llevan el acento.
    ['(?<=^-)(?:[tcs]i(?:on|an))(?=s?$)', 'sh ə n'], ['(?<=^-)[tc]i(?=al|ous)', 'sh'], ['(?<=^-)ture(?=s?$)', 'ch ə ɹ'], ['(?<=^-.*)ous$', 'ə s'], ['(?<=^-.*)(?:e|o|a)(?=[nl]s?$)', 'ə'],
    ['(?<=^-(?:[tdszcgx]|ch|sh))e(?=[ds]$)', 'ɪ'], ['(?<=^-(?:[szcgx]|ch|sh)e)s$', 'zz'], ['(?<=^-m)e(?=nt)', 'ə'], ['(?<=^-n)e(?=ss)', 'ə'], ['(?<=^-f)u(?=ll?$)', 'ə'], ['(?<=[^aeiouy])le(?=[sd]?$)', 'ə l'], ['(?<=^-)th(?=er)', 'ð'], ['^-', ''],
    // Vocales con su r.
    ['air|are$|(?<=[wt]h)ere$', 'ɛ ɹ'], ['eer|ere$|ear(?=s?$)', 'i ɹ'], ['ear', 'ə ɹ'], ['ire', 'a j ɹ'], ['oor|oar|our|ore|or', 'ɔ ɹ'], ['ure', 'u ɹ'], ['ar', 'a ɹ'], ['[eiu]rr?', 'ə ɹ'],
    // Las que van juntas.
    ['eigh', 'e j'], ['igh', 'a j'], ['[ao]ugh', 'ɔ'], ['eau', 'j u'], ['a[iy]|(?<=^[^-]*)ey', 'e j'], ['ey', 'i'], ['ee|ea|ie(?!$)|ei', 'i'], ['ie$', 'a j'], ['oa|oe$', 'o w'],
    ['oo(?=k)', 'ʊ'], ['oo', 'u'], ['o[iy]', 'ɔ j'], ['ow$', 'o w'], ['o[uw]', 'a w'], ['a[uw]', 'ɔ'], ['ew|ue|ui|eu', 'u'],
    ['a(?=lk|ll|lt)', 'ɔ'], ['l(?=k)(?<=[ao]l)', ''], ['i(?=nd$|ld$)', 'a j'], ['o(?=ld|lt|ll)', 'o w'],
    // Con una e muda detrás, o al final de la sílaba, la vocal es la de su nombre.
    ['a(?=[^aeiouywx]e[sd]?$|ste$|nge)', 'e j'], ['i(?=[^aeiouywx]e[sd]?$)', 'a j'], ['o(?=[^aeiouywx]e[sd]?$)', 'o w'], ['u(?=[^aeiouywx]e[sd]?$)', 'u'], ['e(?=[^aeiouywx]e[sd]?$)', 'i'], ['y(?=[^aeiouywx]e[sd]?$)', 'a j'],
    ['^a$', 'ə'], ['a$', 'e j'], ['(?<![aeiouy].*)e$', 'i'], ['i$', 'a j'], ['o$', 'o w'], ['(?<!q)u$', 'u'], ['(?<=[^aeiou])y$', 'a j'],
    // Lo que ya no suena.
    ['(?<=[pkfsxh])ed$(?<=[aeiouy].*ed)', 't'], ['(?<=[bgvzmnlrwyc])ed$(?<=[aeiouy].*ed)', 'd'], ['(?<=[^aeiouy])e(?=[sd]?$)(?<=[aeiouy].*e)', ''],
    // Consonantes.
    ['tch|ch', 'ch'], ['sh', 'sh'], ['ph', 'f'], ['th(?=e$)', 'ð'], ['th', 'z'], ['wh', 'w'], ['qu', 'k w'], ['ck', 'k'], ['^kn', 'n'], ['^wr', 'ɹ'], ['gh', ''],
    ['ng(?=s?$|th)', 'ŋ'], ['n(?=k)', 'ŋ'], ['dg(?=e)', 'd ʒ'], ['gg', 'g'], ['g(?=[eiy])', 'd ʒ'], ['g', 'g'], ['c(?=[eiy])', 's'], ['c+', 'k'], ['j', 'd ʒ'], ['x', 'k s'], ['zz?', 'zz'],
    ['(?<=[bdgvmnlrwy]e?|[aeiou]{2})s$', 'zz'], ['(?<=[aeiou])s(?=e$)', 'zz'], ['(?<=m)b$', ''],
    ['w(?=[aeiouy])', 'w'], ['w', ''], ['y(?=[aeiou])', 'j'], ['h(?=[aeiouy])', 'h'], ['h', ''], ['r+', 'ɹ'],
    ['a', 'æ'], ['e', 'ɛ'], ['[iy]', 'ɪ'], ['o', 'a'], ['u', 'ʌ'], ...PLAIN,
  ],
  odd: list(`the=ð ə;a=ə;i=a j;you=j u;your=j ɔ ɹ;yours=j ɔ ɹ zz;we=w i;they=ð e j;them=ð ɛ m;their=ð ɛ ɹ;there=ð ɛ ɹ;theyre=ð ɛ ɹ;this=ð ɪ s;that=ð æ t;thats=ð æ t s;these=ð i zz;those=ð o w zz;then=ð ɛ n;than=ð æ n;though=ð o w;
    are=a ɹ;were=w ə ɹ;was=w ʌ zz;is=ɪ zz;his=h ɪ zz;as=æ zz;has=h æ zz;have=h æ v;had=h æ d;of=ʌ v;off=ɔ f;to=t u;too=t u;two=t u;do=d u;does=d ʌ zz;done=d ʌ n;dont=d o w n t;wont=w o w n t;cant=k æ n t;who=h u;whose=h u zz;what=w ʌ t;
    one=w ʌ n;once=w ʌ n s;none=n ʌ n;gone=g ɔ n;some=s ʌ m;come=k ʌ m;-come=k ʌ m;love=l ʌ v;loves=l ʌ v zz;loved=l ʌ v d;lov=l ʌ v;above=ə b ʌ v;-bove=b ʌ v;glove=g l ʌ v;dove=d ʌ v;move=m u v;prove=p ɹ u v;lose=l u zz;give=g ɪ v;giv=g ɪ v;-give=g ɪ v;live=l ɪ v;liv=l ɪ v;lives=l a j v zz;
    said=s ɛ d;says=s ɛ zz;been=b ɪ n;could=k ʊ d;would=w ʊ d;should=sh ʊ d;good=g ʊ d;stood=s t ʊ d;wood=w ʊ d;foot=f ʊ t;put=p ʊ t;full=f ʊ l;pull=p ʊ l;push=p ʊ sh;through=z ɹ u;enough=ɪ n ʌ f;-nough=n ʌ f;rough=ɹ ʌ f;tough=t ʌ f;touch=t ʌ ch;young=j ʌ ŋ;soul=s o w l;
    heart=h a ɹ t;hearts=h a ɹ t s;head=h ɛ d;dead=d ɛ d;bread=b ɹ ɛ d;breath=b ɹ ɛ z;death=d ɛ z;heav=h ɛ v;wear=w ɛ ɹ;bear=b ɛ ɹ;tear=t ɛ ɹ;great=g ɹ e j t;break=b ɹ e j k;feath=f ɛ ð;weath=w ɛ ð;
    now=n a w;how=h a w;cow=k a w;wow=w a w;down=d a w n;town=t a w n;own=o w n;known=n o w n;grown=g ɹ o w n;blown=b l o w n;-low=l o w;
    want=w a n t;war=w ɔ ɹ;warm=w ɔ ɹ m;wa=w ɔ;watch=w a ch;word=w ə ɹ d;words=w ə ɹ d zz;world=w ə ɹ l d;work=w ə ɹ k;worth=w ə ɹ z;girl=g ə ɹ l;girls=g ə ɹ l zz;get=g ɛ t;-get=g ɛ t;gift=g ɪ f t;-gin=g ɪ n;-ger=g ə ɹ;
    eye=a j;eyes=a j zz;wind=w ɪ n d;lost=l ɔ s t;cost=k ɔ s t;most=m o w s t;ghost=g o w s t;both=b o w z;-nly=n l i;al=ɔ l;lad=l e j d;lat=l e j t;on=a n;-ly=l i;an=æ n;man=m æ n;wom=w ʊ m;-y=i;-ny=n i;-ty=t i;-dy=d i;-by=b i;-ry=ɹ i;-zy=zz i;-py=p i;-vy=v i;-sy=s i;-ky=k i;-ney=n i;-day=d e j;-ways=w e j zz;
    moth=m ʌ ð;broth=b ɹ ʌ ð;oth=ʌ ð;-oth=ʌ ð;fath=f a ð;-geth=g ɛ ð;noth=n ʌ z;mon=m ʌ n;hon=h ʌ n;son=s ʌ n;won=w ʌ n;-mon=m ə n;-a=ə;-i=i;-ti=t ɪ;-la=l ə;-na=n ə;-ma=m ə;ev=ɛ v;-e=i;be=b i;beau=b j u;us=ʌ s;bus=b ʌ s;yes=j ɛ s;house=h a w s;mouse=m a w s;else=ɛ l s;
    friend=f ɹ ɛ n d;friends=f ɹ ɛ n d zz;blood=b l ʌ d;flood=f l ʌ d;door=d ɔ ɹ;poor=p ɔ ɹ;floor=f l ɔ ɹ;four=f ɔ ɹ;hour=a w ɹ;our=a w ɹ;ours=a w ɹ zz;laugh=l æ f;walk=w ɔ k;talk=t ɔ k;half=h æ f;calm=k a m;climb=k l a j m;child=ch a j l d;wild=w a j l d;build=b ɪ l d;
    hey=h e j;yeah=j ɛ;oh=o w;ooh=u;ah=a;uh=ʌ;la=l a;na=n a;da=d a;ha=h a;im=a j m;ill=a j l;ive=a j v;its=ɪ t s;hes=h i zz;shes=sh i zz;youre=j ɔ ɹ;were=w ə ɹ;whats=w ʌ t s;lets=l ɛ t s;peo=p i;-cause=k ʌ zz;-gain=g ɛ n;-ple=p ə l;an=æ n;mu=m j u;-sic=zz ɪ k`),
};

/** Las kanas, en las letras con que se transcriben. */
const KANA = list(`あ=a;い=i;う=u;え=e;お=o;か=ka;き=ki;く=ku;け=ke;こ=ko;さ=sa;し=shi;す=su;せ=se;そ=so;た=ta;ち=chi;つ=tsu;て=te;と=to;な=na;に=ni;ぬ=nu;ね=ne;の=no;は=ha;ひ=hi;ふ=fu;へ=he;ほ=ho;ま=ma;み=mi;む=mu;め=me;も=mo;
  や=ya;ゆ=yu;よ=yo;ら=ra;り=ri;る=ru;れ=re;ろ=ro;わ=wa;を=o;ん=n;が=ga;ぎ=gi;ぐ=gu;げ=ge;ご=go;ざ=za;じ=ji;ず=zu;ぜ=ze;ぞ=zo;だ=da;ぢ=ji;づ=zu;で=de;ど=do;ば=ba;び=bi;ぶ=bu;べ=be;ぼ=bo;ぱ=pa;ぴ=pi;ぷ=pu;ぺ=pe;ぽ=po;ゔ=vu`);
const SMALL = list('ゃ=ya;ゅ=yu;ょ=yo;ぁ=a;ぃ=i;ぅ=u;ぇ=e;ぉ=o');
const hiragana = (text: string) => text.replace(/[ァ-ヴ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** «きゃ», «kya»: una kana y lo pequeño que lleve detrás. */
export function romaji(text: string): string {
  let out = '';
  for (const c of hiragana(text)) {
    const small = SMALL[c];
    if (small) out = `${out.slice(0, -1)}${/(?:sh|ch|j).$/.test(out) ? small.replace('y', '') : small}`;
    else if (c === 'ー') out += '';
    else out += c === 'っ' ? '' : KANA[c] ?? c;
  }
  return out;
}

const japanese: Reading = {
  // Cada mora, una nota. La consonante doble va con la que sigue y la raya, con la de antes.
  split: (word) => hiragana(word).match(/っ?[ぁ-ゔ][ゃゅょぁぃぅぇぉ]?ー*|(?:[kstpcgzjdb]?(?:ch|sh|ts|[kgnhmrbpj]y|[bcdfghjkmnprstvwyz]))?[aeiouāīūēōâîûêô]|n(?![aeiouy])'?|./gu) ?? [word],
  rules: [
    ['^-', ''], ['ch|tch', 'ch'], ['s+h', 'sh'], ['t+s', 't s'], ['j', 'd ʒ'], ['y', 'j'], ['r', 'r'], ['f', 'f'], ['h(?=i)', 'x'], ['h', 'h'], ['g+', 'g'], ['z', 'zz'], ['k+', 'k'], ['c', 'k'],
    ['[aāâ]', 'a'], ['[iīî]', 'i'], ['[uūû]', 'u'], ['[eēê]', 'e'], ['[oōô]', 'o'], ['n$', 'ŋ'], ...PLAIN,
  ],
};

export const READINGS: Readonly<Record<Exclude<Language, 'es'>, Reading>> = {
  ca: catalan, gl: galician, eu: basque, it: italian, pt: portuguese, fr: french, en: english, ja: japanese,
};

const compiled = new Map<Reading, (readonly [RegExp, Phoneme[]])[]>();

/** En inglés, la p, la t y la k que empiezan palabra sueltan aire antes de la voz: es lo que las distingue de la b, la d y la g. */
function puffed(said: Phoneme[]): Phoneme[] {
  return ['p', 't', 'k'].includes(said[0]) && said.length > 1 ? [said[0], 'ʰ', ...said.slice(1)] : said;
}

/** Los fonemas de una sílaba, que lleva un guion delante si no empieza palabra. */
export function sayWith(reading: Reading, syllable: string): Phoneme[] {
  const own = reading.odd;
  const known = own && Object.hasOwn(own, syllable) ? own[syllable] : undefined;
  const finish = (said: Phoneme[]) => (reading === english && !syllable.startsWith('-') ? puffed(said) : said);
  if (known !== undefined) return finish(known.split(' ') as Phoneme[]);
  let rules = compiled.get(reading);
  if (!rules) compiled.set(reading, rules = reading.rules.map(([from, to]) => [new RegExp(from, 'yu'), to.split(' ').filter(Boolean) as Phoneme[]]));
  const text = reading === japanese ? syllable.replace(/[^-]+/, romaji) : syllable;
  const out: Phoneme[] = [];
  for (let at = 0; at < text.length;) {
    const next = rules.find(([rule]) => {
      rule.lastIndex = at;
      return (rule.exec(text)?.[0].length ?? 0) > 0;
    });
    // Lo que no se conoce no suena.
    if (next) out.push(...next[1]);
    at = next ? next[0].lastIndex : at + 1;
  }
  return finish(out);
}
