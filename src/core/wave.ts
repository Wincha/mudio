import {
  adsr, BEATS, FILTER_ROUTES, list, LFO_MODES, MODES, percent, SERIES, SUB_SHAPES, TABLES, WARPS, WAVE_FILTERS, type SynthSpec,
} from './synth-spec.ts';

/** La que pone el usuario, en la lista de tablas. */
export const OWN_TABLE = 0;
export const OSCILLATORS = [1, 2] as const;
export const LFOS = [1, 2, 3, 4] as const;
export const MACROS = [1, 2, 3, 4] as const;
export const ROWS = 16;
export const POINTS = 12;

/** De dónde puede salir una modulación, en el orden del motor. Se guarda su número, así que solo se añaden al final. */
export const MOD_SOURCES = [
  'none', 'env1', 'env2', 'env3', 'lfo1', 'lfo2', 'lfo3', 'lfo4', 'macro1', 'macro2', 'macro3', 'macro4', 'velocity', 'note', 'chance',
] as const;
export type ModSource = (typeof MOD_SOURCES)[number];

const perOscillator = ['level', 'position', 'coarse', 'fine', 'pan', 'warpAmount', 'detune', 'spread', 'blend'];
/** A qué mandos puede llegar, también en el orden del motor y solo con añadidos al final. El 0 es ninguno. */
export const TARGETS: readonly string[] = [
  '', ...OSCILLATORS.flatMap((n) => perOscillator.map((id) => id + n)), 'subLevel', 'noiseLevel', 'noiseTone', 'noisePan',
  ...OSCILLATORS.flatMap((n) => ['cutoff', 'resonance', 'drive', 'mix'].map((id) => id + n)), ...LFOS.map((n) => `lfoRate${n}`), 'pitch',
];

const oscillator = (n: number, level: number): SynthSpec[] => [
  { id: `table${n}`, label: 'table', ...list(TABLES), reset: 1 },
  { id: `level${n}`, label: 'level', ...percent, reset: level },
  { id: `position${n}`, label: 'position', ...percent, reset: 0.67 },
  { id: `coarse${n}`, label: 'coarse', min: -36, max: 36, step: 1, unit: 'semitones', reset: 0 },
  { id: `fine${n}`, label: 'fine', min: -100, max: 100, step: 1, unit: 'cents', reset: 0 },
  { id: `pan${n}`, label: 'pan', min: -1, max: 1, step: 0.01, unit: 'pan', reset: 0 },
  { id: `warp${n}`, label: 'warp', ...list(WARPS), reset: 0 },
  { id: `warpAmount${n}`, label: 'warpAmount', ...percent, reset: 0 },
  { id: `voices${n}`, label: 'voices', min: 1, max: 16, step: 1, unit: 'count', reset: 1 },
  { id: `detune${n}`, label: 'detune', min: 0, max: 100, step: 1, unit: 'cents', reset: 15 },
  { id: `spread${n}`, label: 'spread', ...percent, reset: 0.6 },
  { id: `blend${n}`, label: 'blend', ...percent, reset: 1 },
  { id: `phase${n}`, label: 'phase', ...percent, reset: 0 },
  { id: `random${n}`, label: 'random', ...percent, reset: 1 },
  { id: `route${n}`, label: 'route', ...list(FILTER_ROUTES), reset: 0 },
];

const filter = (n: number, kind: number): SynthSpec[] => [
  { id: `filter${n}`, label: 'type', ...list(WAVE_FILTERS), reset: kind },
  { id: `cutoff${n}`, label: 'cutoff', min: 20, max: 20000, exp: true, unit: 'hertz', reset: 20000 },
  { id: `resonance${n}`, label: 'resonance', ...percent, reset: 0.1 },
  { id: `drive${n}`, label: 'drive', ...percent, reset: 0 },
  { id: `mix${n}`, label: 'mix', ...percent, reset: 1 },
  { id: `tracking${n}`, label: 'tracking', ...percent, reset: 0 },
];

const lfo = (n: number): SynthSpec[] => [
  { id: `lfoRate${n}`, label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 2 },
  { id: `lfoBeat${n}`, label: 'beat', ...list(BEATS), reset: 0 },
  { id: `lfoMode${n}`, label: 'mode', ...list(LFO_MODES), reset: 0 },
  { id: `lfoFade${n}`, label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0 },
  { id: `lfoPoints${n}`, label: 'points', min: 2, max: POINTS, step: 1, unit: 'count', reset: 3 },
];

/** Sube hasta la mitad y baja. */
const TRIANGLE = [[0, 0], [0.5, 1]];
const points = (n: number): SynthSpec[] => Array.from({ length: POINTS }, (_, i) => {
  const [x, y] = TRIANGLE[i] ?? [1, 0];
  return [
    { id: `lfo${n}X${i}`, label: 'points', min: 0, max: 1, reset: x },
    { id: `lfo${n}Y${i}`, label: 'points', min: 0, max: 1, reset: y },
    { id: `lfo${n}C${i}`, label: 'points', min: -1, max: 1, reset: 0 },
  ] satisfies SynthSpec[];
}).flat();

/**
 * Los parámetros del de tablas de ondas, en el orden y las unidades que espera el motor (`wave.rs`). La matriz y los
 * puntos de los LFO también son números sueltos: así los presets, el proyecto y deshacer no tienen que saber de ellos.
 */
export const WAVE_PARAMS: readonly SynthSpec[] = [
  ...oscillator(1, 0.7), ...oscillator(2, 0),
  { id: 'subLevel', label: 'level', ...percent, reset: 0 },
  { id: 'subShape', label: 'shape', ...list(SUB_SHAPES), reset: 0 },
  { id: 'subCoarse', label: 'coarse', min: -36, max: 12, step: 1, unit: 'semitones', reset: -12 },
  { id: 'subRoute', label: 'route', ...list(FILTER_ROUTES), reset: 3 },
  { id: 'noiseLevel', label: 'level', ...percent, reset: 0 },
  { id: 'noiseTone', label: 'tone', ...percent, reset: 0.5 },
  { id: 'noisePan', label: 'pan', min: -1, max: 1, step: 0.01, unit: 'pan', reset: 0 },
  { id: 'noiseRoute', label: 'route', ...list(FILTER_ROUTES), reset: 0 },
  ...filter(1, 2), ...filter(2, 0),
  { id: 'series', label: 'series', ...list(SERIES), reset: 0 },
  ...adsr('amp', [0.005, 0.3, 0.8, 0.15]), ...adsr('env2', [0.005, 0.4, 0, 0.3]), ...adsr('env3', [0.005, 1, 0, 0.3]),
  ...LFOS.flatMap(lfo),
  ...MACROS.map((n): SynthSpec => ({ id: `macro${n}`, label: 'macro', ...percent, reset: 0 })),
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'output', label: 'output', ...percent, max: 2, reset: 0.8 },
  { id: 'pitch', label: 'pitch', min: -12, max: 12, step: 0.1, unit: 'semitones', reset: 0 },
  ...Array.from({ length: ROWS }, (_, i): SynthSpec[] => [
    { id: `modSource${i}`, label: 'points', min: 0, max: MOD_SOURCES.length - 1, step: 1, unit: 'count', reset: 0 },
    { id: `modTarget${i}`, label: 'points', min: 0, max: TARGETS.length - 1, step: 1, unit: 'count', reset: 0 },
    { id: `modAmount${i}`, label: 'modAmount', min: -1, max: 1, step: 0.01, unit: 'percent', reset: 0 },
    { id: `modBoth${i}`, label: 'points', min: 0, max: 1, step: 1, unit: 'count', reset: 0 },
  ]).flat(),
  ...LFOS.flatMap(points),
  // Qué tabla propia usa cada oscilador: ver `own-tables.ts`. Siempre los últimos, que el motor no los tiene.
  ...OSCILLATORS.map((n): SynthSpec => ({ id: `own${n}`, label: 'own', min: 0, max: Number.MAX_SAFE_INTEGER, step: 1, unit: 'count', reset: 0 })),
];

/** Una fila de la matriz, para escribir presets. `to` es el mando; `both`, si va a los dos lados. */
export type Mod = readonly [from: ModSource, to: string, amount: number, both?: boolean];
export const matrix = (...rows: Mod[]): Record<string, number> => Object.fromEntries(rows.flatMap(([from, to, amount, both], i) => [
  [`modSource${i}`, MOD_SOURCES.indexOf(from)], [`modTarget${i}`, TARGETS.indexOf(to)], [`modAmount${i}`, amount],
  ...(both ? [[`modBoth${i}`, 1]] : []),
]));

/** Un punto de un LFO: dónde, a qué altura, y la curva hasta el siguiente. */
export type LfoPoint = readonly [x: number, y: number, curve?: number];
/** Los ajustes que dibujan una forma. Los puntos que sobran quedan como de fábrica. */
export const lfoShape = (n: number, shape: readonly LfoPoint[]): Record<string, number> => ({
  [`lfoPoints${n}`]: shape.length,
  ...Object.fromEntries(Array.from({ length: POINTS }, (_, i) => {
    const [x, y, c = 0] = shape[i] ?? [1, 0];
    return [[`lfo${n}X${i}`, x], [`lfo${n}Y${i}`, y], [`lfo${n}C${i}`, c]];
  }).flat()),
});
export const readLfo = (n: number, p: Readonly<Record<string, number>>): LfoPoint[] =>
  Array.from({ length: p[`lfoPoints${n}`] }, (_, i) => [p[`lfo${n}X${i}`], p[`lfo${n}Y${i}`], p[`lfo${n}C${i}`]]);

/** La altura entre dos puntos. Como `shape` en el motor. */
export function lfoHeight([x0, y0, curve = 0]: LfoPoint, [x1, y1]: LfoPoint, x: number): number {
  const t = x1 > x0 ? (x - x0) / (x1 - x0) : 1;
  return y0 + (y1 - y0) * t ** (2 ** (curve * 3));
}

/** Lo que hace una fila de la matriz. */
export interface ActiveMod { row: number; source: ModSource; target: string; amount: number; both: boolean }
type Params = Readonly<Record<string, number>>;
/** Las filas que hacen algo. */
export const readMods = (p: Params): ActiveMod[] => Array.from({ length: ROWS }, (_, row) => ({
  row, source: MOD_SOURCES[p[`modSource${row}`]] ?? 'none', target: TARGETS[p[`modTarget${row}`]] ?? '',
  amount: p[`modAmount${row}`] ?? 0, both: p[`modBoth${row}`] === 1,
})).filter((m) => m.source !== 'none' && m.target !== '' && m.amount !== 0);

/** Lo que de por sí va a los dos lados de donde está el mando, si lo mueve un LFO. */
const CENTERED = /^(pitch|fine|coarse|pan|noisePan)/;
/**
 * Los cambios para que a un mando le llegue `amount` de una fuente: en la fila que ya tuvieran o, si no, en una libre.
 * Con cero, la fila se queda libre. Nada si no quedan.
 */
export function setMod(p: Params, source: ModSource, target: string, amount: number): Record<string, number> | undefined {
  const from = MOD_SOURCES.indexOf(source);
  const to = TARGETS.indexOf(target);
  const rows = Array.from({ length: ROWS }, (_, i) => i);
  const mine = rows.find((i) => p[`modSource${i}`] === from && p[`modTarget${i}`] === to);
  if (mine !== undefined) {
    return amount === 0 ? Object.fromEntries(['Source', 'Target', 'Amount', 'Both'].map((x) => [`mod${x}${mine}`, 0])) : { [`modAmount${mine}`]: amount };
  }
  if (amount === 0) return {};
  const free = rows.find((i) => !p[`modSource${i}`] && !p[`modTarget${i}`] && !p[`modAmount${i}`]);
  if (free === undefined) return undefined;
  return {
    [`modSource${free}`]: from, [`modTarget${free}`]: to, [`modAmount${free}`]: amount,
    [`modBoth${free}`]: Number(source.startsWith('lfo') && CENTERED.test(target)),
  };
}
