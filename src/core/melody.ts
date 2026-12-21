/**
 * Generador de melodías del piano roll: notas al azar dentro de una escala, con su ritmo, su forma
 * y sus niveles. Con la misma semilla sale siempre lo mismo.
 */
import { DEFAULT_VELOCITY, STEPS, type PatternNote } from './notes.ts';

/** Intervalos desde la tónica, en semitonos. Los identificadores se guardan: solo se añade. */
export const SCALES = {
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  japanese: [0, 1, 5, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
} as const satisfies Record<string, readonly number[]>;
export type ScaleId = keyof typeof SCALES;

export const CONTOURS = ['random', 'up', 'down', 'arch', 'valley'] as const;
export type Contour = (typeof CONTOURS)[number];

/** Huecos de la rejilla, en pasos: 1/32, 1/16, tresillo de corchea, 1/8 y 1/4. */
export const GRIDS = [0.5, 1, 4 / 3, 2, 4] as const;

export interface MelodyOptions {
  /** Si se crean notas. Si no, solo se tocan los niveles de las que había. */
  notes: boolean;
  /** La más grave posible es la tónica de esta octava (C5 es 60). */
  octave: number;
  /** Octavas hacia arriba. */
  range: number;
  /** Tónica, de 0 (C) a 11 (B). */
  root: number;
  scale: ScaleId;
  bars: number;
  /** Rejilla, en pasos. */
  grid: number;
  /** De 0 a 1: cuántos huecos de la rejilla llevan nota. */
  population: number;
  /** De 0 a 1: de un cuarto de hueco a cuatro huecos. */
  length: number;
  /** De 0 a 1: cuánto cambia la duración de una nota a otra. */
  variation: number;
  /** El salto más grande entre dos notas seguidas, en grados de la escala. */
  leap: number;
  contour: Contour;
  /** Notas a la vez: 1 es una melodía; más, acordes de la escala. */
  stack: number;
  /** Las notas seguidas de la misma altura se juntan en una larga. */
  glue: boolean;
  startOnRoot: boolean;
  endOnRoot: boolean;
  /** De 0 a 1: probabilidad de que cada compás repita el primero. */
  repeat: number;
  /** De 0 a 1: cuánto más fuertes van los tiempos. */
  accent: number;
  seed: number;
  /** Si se cambian los niveles. */
  levels: boolean;
  /** De 0 a 1, cuánto se cambia cada uno. */
  velocity: number;
  pan: number;
  fine: number;
  /** Alrededor del valor; si no, desde el mínimo hasta donde diga el mando. */
  bipolar: boolean;
  /** Los niveles vuelven a los de fábrica antes de cambiarlos. */
  reset: boolean;
  levelsSeed: number;
}

export const MELODY_DEFAULTS: MelodyOptions = {
  notes: true, octave: 5, range: 2, root: 0, scale: 'minor', bars: 1, grid: 1,
  population: 0.5, length: 0.5, variation: 0.3, leap: 3, contour: 'random', stack: 1,
  glue: true, startOnRoot: true, endOnRoot: true, repeat: 0, accent: 0, seed: 1,
  levels: false, velocity: 0, pan: 0, fine: 0, bipolar: true, reset: false, levelsSeed: 1,
};

/** Lo más corto que dura una nota, en pasos: lo mismo que en el piano roll. */
const TICK = 1 / 24;
const EPSILON = 1e-9;

/** Números al azar de 0 a 1 que siempre salen iguales con la misma semilla (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

/** Hacia dónde tira el contorno en ese punto de la melodía, de 0 a 1: más uno, arriba. */
function pull(contour: Contour, at: number): number {
  switch (contour) {
    case 'up': return 1;
    case 'down': return -1;
    case 'arch': return at < 0.5 ? 1 : -1;
    case 'valley': return at < 0.5 ? -1 : 1;
    default: return 0;
  }
}

function createNotes(o: MelodyOptions): PatternNote[] {
  if (o.population <= 0) return [];
  const scale: readonly number[] = SCALES[o.scale];
  const low = clamp(o.octave * 12 + o.root, 0, 127);
  const high = clamp(low + 12 * o.range, 0, 127);
  // Las notas de la escala que caben, de grave a agudo: su posición es su grado.
  const pool: number[] = [];
  for (let n = low; n <= high; n++) if (scale.includes((((n - o.root) % 12) + 12) % 12)) pool.push(n);
  if (pool.length === 0) return [];
  const roots = pool.flatMap((n, i) => ((n - o.root) % 12 === 0 ? [i] : []));
  const nearestRoot = (from: number) => roots.reduce((best, i) => (Math.abs(i - from) < Math.abs(best - from) ? i : best), roots[0] ?? from);
  // Para un acorde, la nota de abajo deja sitio a las de encima.
  const top = Math.max(0, pool.length - 1 - 2 * (o.stack - 1));

  const rhythm = random(o.seed);
  const pitch = random(o.seed * 7919 + 1);
  const sizes = random(o.seed * 104729 + 2);
  const bar = STEPS;
  const total = o.bars * bar;
  const perBar = Math.floor(bar / o.grid + EPSILON);
  const base = 2 ** (o.length * 4 - 2) * o.grid;
  const velocityOf = (start: number) => {
    if (o.accent <= 0) return DEFAULT_VELOCITY;
    const strong = Math.abs(start / 4 - Math.round(start / 4)) < EPSILON;
    return strong ? DEFAULT_VELOCITY + o.accent * (1 - DEFAULT_VELOCITY) : DEFAULT_VELOCITY * (1 - 0.35 * o.accent);
  };

  let degree = o.startOnRoot ? nearestRoot(pool.length / 2) : Math.floor(pitch() * (top + 1));
  degree = Math.min(degree, top);
  let first = true;
  let motif: PatternNote[] | undefined;
  const notes: PatternNote[] = [];

  for (let b = 0; b < o.bars; b++) {
    const from = b * bar;
    if (motif && rhythm() < o.repeat) {
      notes.push(...motif.map((n) => ({ ...n, start: n.start + from })));
      continue;
    }
    // Un compás: dónde hay nota y a qué altura.
    const hits: { start: number; degree: number }[] = [];
    for (let i = 0; i < perBar; i++) {
      const start = from + i * o.grid;
      const forced = first && o.startOnRoot;
      if (!forced && rhythm() >= o.population) continue;
      if (!first) {
        let step = Math.round((pitch() * 2 - 1) * o.leap + pull(o.contour, start / total) * o.leap * 0.5);
        step = clamp(step, -o.leap, o.leap);
        // Al salirse, rebota.
        if (degree + step < 0 || degree + step > top) step = -step;
        degree = clamp(degree + step, 0, top);
      }
      first = false;
      hits.push({ start, degree });
    }
    const phrase: PatternNote[] = [];
    let previous: PatternNote | undefined;
    hits.forEach((hit, i) => {
      const end = hits[i + 1]?.start ?? from + bar;
      let length = base * 2 ** ((sizes() * 2 - 1) * o.variation * 2);
      length = clamp(length, Math.min(TICK, end - hit.start), end - hit.start);
      const note = pool[hit.degree];
      if (o.glue && o.stack === 1 && previous && previous.note === note) {
        previous.length = hit.start + length - previous.start;
        return;
      }
      for (let k = 0; k < o.stack; k++) {
        const made = { start: hit.start, length, note: pool[hit.degree + 2 * k], fine: 0, velocity: velocityOf(hit.start), pan: 0 };
        phrase.push(made);
        if (k === 0) previous = made;
      }
    });
    if (b === 0) motif = phrase.map((n) => ({ ...n }));
    notes.push(...phrase);
  }

  if (o.endOnRoot && notes.length > 0) {
    const lastStart = notes.at(-1)!.start;
    const chord = notes.filter((n) => n.start === lastStart).sort((a, c) => a.note - c.note);
    const at = Math.min(nearestRoot(pool.indexOf(chord[0].note)), top);
    chord.forEach((n, k) => { n.note = pool[at + 2 * k]; });
  }
  return notes;
}

function applyLevels(o: MelodyOptions, notes: PatternNote[]): void {
  const r = random(o.levelsSeed);
  const vary = (value: number, amount: number, min: number, max: number) => {
    const x = r();
    if (amount <= 0) return value;
    return o.bipolar ? clamp(value + (x * 2 - 1) * amount * (max - min) / 2, min, max) : min + x * amount * (max - min);
  };
  for (const n of notes) {
    if (o.reset) Object.assign(n, { velocity: DEFAULT_VELOCITY, pan: 0, fine: 0 });
    n.velocity = vary(n.velocity, o.velocity, 0, 1);
    n.pan = vary(n.pan, o.pan, -1, 1);
    n.fine = vary(n.fine, o.fine, -100, 100);
  }
}

/** Las notas que quedan en el canal. Sin crear notas, las que había con otros niveles. No cambia `existing`. */
export function generateMelody(o: MelodyOptions, existing: readonly PatternNote[]): PatternNote[] {
  const notes = o.notes ? createNotes(o) : existing.map((n) => ({ ...n }));
  if (o.levels) applyLevels(o, notes);
  return notes.sort((a, b) => a.start - b.start || a.note - b.note);
}
