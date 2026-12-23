import { fft } from './analyzer.ts';
import { chordNotes, NOTE_NAMES, parseChord, type ChordSpan } from './chords.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEP_NOTE, type PatternNote } from './notes.ts';
import { detectPitch } from './pitch.ts';
import { sliceSample } from './slicer.ts';

/** Pasar a notas lo que suena en un sample: una melodía de una sola voz, unos acordes o una batería. Puro. */

export const TRANSCRIPTIONS = ['melody', 'chords', 'drums', 'markers'] as const;
export type Transcription = (typeof TRANSCRIPTIONS)[number];
/** Las piezas que se distinguen en una batería. */
export type DrumPart = 'kick' | 'snare' | 'hat';

/** A esta frecuencia se busca el tono: de sobra para una voz o un bajo, y cuesta la mitad. */
const RATE = 22050;
/** Cada cuánto se mira, en segundos, y cuánto se escucha cada vez. */
export const HOP = 0.01;
const WINDOW = 1536;
/** Lo más corto que cuenta como nota, y el hueco que la corta, en miradas. */
const SHORTEST = 6;
const GAP = 4;
/** Cuánto hay que alejarse de una nota, en semitonos, para que sea otra: un vibrato no la cambia. */
const LEAVES = 0.65;
/** Cuánto tiene que subir la fuerza en pocas miradas para que la misma nota se haya vuelto a dar. */
const AGAIN = 2;
/** Lo que tiene que llevar sonando para que cuente como otra: una sílaba sube dos veces, en la consonante y en la vocal. */
const REPEATS = 10;
/** Hasta dónde se busca hacia atrás el golpe con el que entró una nota: su tono se reconoce algo después, cuando calla la anterior. */
const LOOK_BACK = 9;

/** A menos muestras, promediando: quita lo más agudo, que no hace falta. */
function decimate(x: Float32Array, rate: number, to = RATE): { y: Float32Array; rate: number } {
  const by = Math.max(1, Math.floor(rate / to));
  if (by === 1) return { y: x, rate };
  const y = new Float32Array(Math.floor(x.length / by));
  for (let i = 0; i < y.length; i++) {
    let sum = 0;
    for (let k = 0; k < by; k++) sum += x[i * by + k];
    y[i] = sum / by;
  }
  return { y, rate: rate / by };
}

const rms = (x: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = Math.max(0, from); i < Math.min(to, x.length); i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

const note = (start: number, length: number, pitch: number, velocity: number): PatternNote =>
  ({ start, length, note: pitch, fine: 0, velocity: Math.round(Math.min(1, Math.max(0.1, velocity)) * 1000) / 1000, pan: 0 });
/** De lo fuerte que suena, comparado con lo más fuerte, a la fuerza de la nota. */
const strength = (level: number, loudest: number) => 0.95 * Math.sqrt(level / loudest);

/** Una nota de una voz: segundos, su tono de verdad, en semitonos con decimales, y lo fuerte que suena, de 0 a 1 de lo más fuerte. */
export interface Span { start: number; end: number; pitch: number; level: number }

/** Una melodía de una sola voz. `stepSeconds`, lo que dura un paso de la canción. */
export const melodyNotes = (source: Float32Array, rate: number, stepSeconds: number): PatternNote[] =>
  fitting(melodyTrack(source, rate).spans.map(({ start, end, pitch, level }) => note(start / stepSeconds, (end - start) / stepSeconds, Math.round(pitch), strength(level, 1))));

/** Las notas de una voz, y su tono en cada mirada. */
export function melodyTrack(source: Float32Array, sourceRate: number): { spans: Span[]; contour: (number | undefined)[] } {
  const { y: x, rate } = decimate(source, sourceRate);
  const hop = Math.round(rate * HOP);
  const count = Math.max(0, Math.ceil(x.length / hop));
  const levels = Array.from({ length: count }, (_, i) => rms(x, i * hop, (i + 1) * hop));
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0);
  if (loudest < 1e-4) return { spans: [], contour: [] };
  const frame = new Float32Array(WINDOW);
  const pitches = levels.map((level, i) => {
    // Lo que queda sonando muy por debajo no es otra nota.
    if (level < loudest * 0.03) return undefined;
    const from = i * hop + (hop >> 1) - (WINDOW >> 1);
    for (let k = 0; k < WINDOW; k++) frame[k] = x[from + k] ?? 0;
    const heard = detectPitch(frame, rate);
    return heard && 69 + 12 * Math.log2(heard.hz / 440);
  });
  // Una mirada suelta que se equivoca de octava no cuenta: vale la del medio de cinco.
  const steady = pitches.map((p, i) => {
    if (p === undefined) return undefined;
    const near = pitches.slice(Math.max(0, i - 2), i + 3).filter((q) => q !== undefined).sort((a, b) => a - b);
    return near[near.length >> 1];
  });
  // Lo fuerte que va, en periodos enteros: con un trozo cualquiera, un bajo subiría y bajaría en cada vuelta de la onda.
  const force = steady.map((p, i) => {
    if (p === undefined) return levels[i];
    const period = rate / (440 * 2 ** ((p - 69) / 12));
    return rms(x, i * hop, i * hop + Math.round(Math.ceil(hop / period) * period));
  });

  // La diferencia entre muestras: el golpe de una nota nueva trae agudos, aunque debajo siga sonando la de antes.
  const edge = levels.map((_, i) => {
    let sum = 0;
    for (let k = Math.max(1, i * hop); k < Math.min((i + 1) * hop, x.length); k++) sum += (x[k] - x[k - 1]) ** 2;
    return Math.sqrt(sum / hop) + loudest * 1e-3;
  });
  /** Dónde entró de verdad la nota que se reconoce en `i`, sin pasar de `least`. */
  const entry = (i: number, least: number) => {
    let [best, rise] = [i, 1.5];
    for (let k = Math.max(1, least, i - LOOK_BACK); k <= i; k++) {
      const up = edge[k] / Math.max(...edge.slice(Math.max(0, k - 2), k));
      if (up > rise) [best, rise] = [k, up];
    }
    return best;
  };

  const spans: Span[] = [];
  let from = -1;
  /** Desde cuándo se reconoce su tono. */
  let known = 0;
  let last = 0;
  let sum = 0;
  let heard = 0;
  let peak = 0;
  /** Miradas seguidas que ya suenan a otra cosa. */
  let away = 0;
  const close = (to: number) => {
    if (from >= 0 && to - known >= SHORTEST) {
      const pitch = sum / heard;
      if (pitch >= 0 && pitch <= 127) spans.push({ start: from * HOP, end: to * HOP, pitch, level: peak / loudest });
    }
    from = -1;
  };
  const open = (start: number, i: number) => {
    [from, known, last, sum, heard, peak, away] = [start, i, i, 0, 0, 0, 0];
  };
  for (let i = 0; i < count; i++) {
    const p = steady[i];
    if (p === undefined) {
      if (from >= 0 && i - last >= GAP) close(last + 1);
      continue;
    }
    if (from < 0) open(entry(i, last + 1), i);
    else if (i - from >= REPEATS && force[i] > loudest * 0.1 && force[i] > AGAIN * Math.min(...force.slice(Math.max(from, i - 3), i))) {
      close(i);
      open(i, i);
    } else if (heard > 0 && Math.abs(p - sum / heard) > LEAVES) {
      // Otra nota, si no es solo un momento: empieza donde se fue de la de antes.
      if (++away >= GAP) {
        const first = i - away + 1;
        const start = entry(first, from + 1);
        close(start);
        open(start, first);
        for (let k = first; k < i; k++) if (steady[k] !== undefined) [sum, heard] = [sum + steady[k]!, heard + 1];
      } else {
        last = i;
        continue;
      }
    } else away = 0;
    sum += p;
    heard++;
    peak = Math.max(peak, levels[i]);
    last = i;
  }
  close(last + 1);
  return { spans, contour: steady };
}

/** Lo que cabe en un patrón. */
const fitting = (notes: readonly PatternNote[]) => notes.filter((n) => n.start < MAX_STEPS).map((n) => ({ ...n, length: Math.min(n.length, MAX_STEPS - n.start) }));

/** Lo que se escucha para cada acorde: con menos no se distinguen las notas graves. */
const CHORD_WINDOW = 8192;
/** De Do2 a Do7: por debajo no se separan, y por encima ya son armónicos. */
const [LOW, HIGH] = [36, 96];

/** Cuánto hay de cada una de las doce notas en ese trozo. */
function chroma(x: Float32Array, rate: number, from: number, to: number): Float64Array {
  const re = new Float64Array(CHORD_WINDOW);
  const im = new Float64Array(CHORD_WINDOW);
  const length = Math.min(CHORD_WINDOW, to - from);
  for (let i = 0; i < length; i++) re[i] = (x[from + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
  fft(re, im);
  const all = new Float64Array(12);
  for (let k = 1; k < CHORD_WINDOW / 2; k++) {
    const pitch = 69 + 12 * Math.log2((k * rate) / CHORD_WINDOW / 440);
    if (pitch < LOW || pitch > HIGH) continue;
    const near = Math.round(pitch);
    // Lo de entre dos notas dice poco de ninguna. Con la raíz, una nota fuerte no tapa a las otras.
    const amount = Math.sqrt(Math.hypot(re[k], im[k])) * Math.max(0, 1 - 2 * Math.abs(pitch - near));
    all[near % 12] += amount;
  }
  return all;
}

/** Lo que ayuda a un acorde que el bajo toque su fundamental, y que ya fuera el que sonaba. */
const [BASS, STAYS] = [0.12, 0.07];
/** Con tan pocas muestras solo queda el bajo. */
const BASS_RATE = 1500;

/** Los que se distinguen con seguridad: con más, un armónico pasa por una séptima. */
const HEARD_TYPES = ['', 'm'] as const;

/** Los acordes que suenan, uno por tiempo como mucho, con los iguales juntos. */
export function heardChords(source: Float32Array, sourceRate: number, stepSeconds: number): ChordSpan[] {
  const { y: x, rate } = decimate(source, sourceRate);
  const low = decimate(x, rate, BASS_RATE);
  const beat = 4;
  const beats = Math.min(MAX_STEPS / beat, Math.ceil(x.length / rate / stepSeconds / beat - 0.25));
  const loudest = Array.from({ length: beats }, (_, b) => rms(x, Math.round(b * beat * stepSeconds * rate), Math.round((b + 1) * beat * stepSeconds * rate)));
  const quiet = Math.max(...loudest, 0) * 0.05;
  const names: (string | undefined)[] = [];
  /** Lo bien que encaja cada acorde en cada tiempo. */
  const scores = loudest.map((level, b) => {
    if (level <= quiet || level < 1e-4) return undefined;
    const [from, to] = [b * beat * stepSeconds, (b + 1) * beat * stepSeconds];
    const all = chroma(x, rate, Math.round(from * rate), Math.round(to * rate));
    const total = Math.hypot(...all) || 1;
    const under = detectPitch(low.y.subarray(Math.round(from * low.rate), Math.round(to * low.rate)), low.rate);
    const bass = under && (Math.round(69 + 12 * Math.log2(under.hz / 440)) + 120) % 12;
    return NOTE_NAMES.flatMap((name, root) => HEARD_TYPES.map((type) => {
      const { intervals } = parseChord(name + type)!;
      const fits = intervals.reduce((s, i) => s + all[(root + i) % 12], 0) / Math.sqrt(3) / total;
      return { name: name + type, score: fits + (bass === root ? BASS : 0) };
    }));
  });
  for (const [b, options] of scores.entries()) {
    const before = names[b - 1];
    // Se queda en el de antes si encaja casi igual: un acorde no cambia por una nota de paso.
    const best = options?.reduce((a, c) => (c.score + (c.name === before ? STAYS : 0) > a.score + (a.name === before ? STAYS : 0) ? c : a));
    names.push(best?.name);
  }
  const spans: ChordSpan[] = [];
  names.forEach((name, b) => {
    const last = spans.at(-1);
    if (name === undefined) return;
    if (last?.name === name && last.end === b * beat) last.end += beat;
    else spans.push({ ...parseChord(name)!, name, start: b * beat, end: (b + 1) * beat });
  });
  return spans;
}
export const chordsAsNotes = (source: Float32Array, rate: number, stepSeconds: number) => fitting(chordNotes(heardChords(source, rate, stepSeconds)));

/** Lo que se escucha de cada golpe, en muestras. */
const DRUM_WINDOW = 2048;
/** La energía de los graves, los medios y los agudos de ese trozo. */
function bands(x: Float32Array, rate: number, from: number, to: number): [number, number, number] {
  const re = new Float64Array(DRUM_WINDOW);
  const im = new Float64Array(DRUM_WINDOW);
  for (let i = Math.max(0, from); i < Math.min(to, x.length); i++) re[i - from] = x[i];
  fft(re, im);
  const out: [number, number, number] = [0, 0, 0];
  for (let k = 1; k < DRUM_WINDOW / 2; k++) {
    const hz = (k * rate) / DRUM_WINDOW;
    out[hz < 150 ? 0 : hz < 5000 ? 1 : 2] += re[k] * re[k] + im[k] * im[k];
  }
  return out;
}

const partOf = ({ low, high }: { low: number; high: number }): DrumPart => (low > 0.5 ? 'kick' : high > 0.6 ? 'hat' : 'snare');
/** Sin ninguno, infinito: nada llega. */
const median = (all: number[]) => all.sort((a, b) => a - b)[all.length >> 1] ?? Infinity;

/** Una batería: cada golpe, a la pieza a la que más se parece. */
export function drumNotes(x: Float32Array, rate: number, stepSeconds: number): Record<DrumPart, PatternNote[]> {
  const out: Record<DrumPart, PatternNote[]> = { kick: [], snare: [], hat: [] };
  const hits = sliceSample(x, rate, { mode: 'transients', sensitivity: 0.75, minimum: 0.05 }, { start: 0, end: x.length / rate });
  const heard = hits.map((at, i) => {
    const from = Math.round(at * rate);
    const now = bands(x, rate, from, Math.min(from + DRUM_WINDOW, Math.round((hits[i + 1] ?? Infinity) * rate)));
    // Lo que ya sonaba no es del golpe: la cola de una caja debajo de un charles.
    const before = bands(x, rate, from - DRUM_WINDOW, from);
    const [low, middle, top] = now.map((v, k) => Math.max(0, v - before[k]));
    const all = low + middle + top;
    return { at, level: Math.sqrt(all), bottom: low, middle, top, low: low / all, high: top / all };
  }).filter((h) => h.level > 0);
  const loudest = Math.max(...heard.map((h) => h.level), 0);
  const loud = heard.filter((h) => h.level >= loudest * 0.02);
  const [kicks, hats] = [loud.filter((h) => partOf(h) === 'kick'), loud.filter((h) => partOf(h) === 'hat')];
  const snares = loud.filter((h) => partOf(h) === 'snare');
  // Lo que un bombo trae de suyo, según lo fuerte que va: lo que pase de ahí es otra pieza que suena con él.
  const [ownMiddle, ownTop] = [Math.min(...kicks.map((h) => h.middle / h.bottom)), Math.min(...kicks.map((h) => h.top / h.bottom))];
  const [snare, hat] = [median(snares.map((h) => h.middle)), median(hats.map((h) => h.top))];
  for (const h of loud) {
    const { at, level } = h;
    const step = at / stepSeconds;
    if (step >= MAX_STEPS) break;
    const add = (part: DrumPart, velocity: number) => out[part].push({ ...note(step, 0, STEP_NOTE, DEFAULT_VELOCITY), velocity });
    const part = partOf(h);
    add(part, level);
    if (part !== 'kick') continue;
    const [middle, top] = [Math.max(0, h.middle - ownMiddle * h.bottom), Math.max(0, h.top - ownTop * h.bottom)];
    if (top > hat * 0.25 && top > middle) add('hat', Math.sqrt(top));
    else if (middle > snare * 0.4 && middle > top) add('snare', Math.sqrt(middle));
  }
  // Cada pieza, con su propio máximo: un charles nunca suena tan fuerte como un bombo.
  for (const notes of Object.values(out)) {
    const most = Math.max(...notes.map((n) => n.velocity), 0);
    for (const n of notes) n.velocity = Math.round(Math.max(0.1, strength(n.velocity, most)) * 1000) / 1000;
  }
  return out;
}

/** Lo que ha salido, por piezas; una melodía o unos acordes son una sola. */
/** `markers` da los acordes por su nombre, para ponerlos en la regla de la canción. */
export type Transcribed = Partial<Record<DrumPart | 'notes', PatternNote[]>> & { chords?: ChordSpan[] };
export const transcribe = (kind: Transcription, x: Float32Array, rate: number, stepSeconds: number): Transcribed =>
  (kind === 'markers' ? { chords: heardChords(x, rate, stepSeconds) } : kind === 'drums' ? drumNotes(x, rate, stepSeconds) : { notes: (kind === 'melody' ? melodyNotes : chordsAsNotes)(x, rate, stepSeconds) });
