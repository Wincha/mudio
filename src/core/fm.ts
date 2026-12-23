import { ALGORITHMS, list, MODES, percent, seconds, type SynthSpec } from './synth-spec.ts';

/**
 * Quién mueve a quién, en el orden de `fm.rs`: se guarda por lugar, solo se añade. De cada operador, del primero al cuarto, a
 * cuáles mueve. Los que no mueven a ninguno son los que se oyen.
 */
export const ALGORITHM_ROUTES: readonly (readonly [readonly number[], readonly number[], readonly number[], readonly number[]])[] = [
  [[], [1], [2], [3]], [[], [1], [2], [2]], [[], [1], [1], [3]], [[], [1], [2], [1]], [[], [1], [], [3]], [[], [], [], [1, 2, 3]], [[], [], [], [3]], [[], [], [], []],
];
export const OPERATORS = [1, 2, 3, 4] as const;

const operator = (n: number): SynthSpec[] => [
  { id: `ratio${n}`, label: 'ratio', min: 0.25, max: 16, step: 0.25, unit: 'ratio', reset: 1 },
  { id: `fine${n}`, label: 'fine', min: -200, max: 200, step: 1, unit: 'cents', reset: 0 },
  { id: `level${n}`, label: 'level', ...percent, reset: [0.8, 0.35, 0, 0][n - 1] },
  { id: `velocity${n}`, label: 'velocity', ...percent, reset: n === 1 ? 1 : 0.5 },
  { id: `op${n}Attack`, label: 'attack', ...seconds(0.001, 20), reset: 0.002 },
  { id: `op${n}Decay`, label: 'decay', ...seconds(0.005, 20), reset: 1 },
  { id: `op${n}Sustain`, label: 'sustain', ...percent, reset: 0.5 },
  { id: `op${n}Release`, label: 'release', ...seconds(0.01, 20), reset: 0.2 },
];

/**
 * Los parámetros del sintetizador FM, en el orden y las unidades que espera el motor (`fm.rs`). Los identificadores se guardan en
 * los proyectos y en los presets del usuario.
 */
export const FM_PARAMS: readonly SynthSpec[] = [
  ...OPERATORS.flatMap(operator),
  { id: 'algorithm', label: 'algorithm', ...list(ALGORITHMS), reset: 4 },
  { id: 'feedback', label: 'selfMod', ...percent, reset: 0 },
  { id: 'bright', label: 'bright', min: 0, max: 2, step: 0.01, unit: 'percent', reset: 1 },
  { id: 'tracking', label: 'tracking', ...percent, reset: 0.3 },
  { id: 'voices', label: 'voices', min: 1, max: 4, step: 1, unit: 'count', reset: 1 },
  { id: 'detune', label: 'detune', min: 0, max: 100, step: 1, unit: 'cents', reset: 10 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.6 },
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'lfoRate', label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 5 },
  { id: 'lfoFade', label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0.3 },
  { id: 'lfoPitch', label: 'pitch', min: 0, max: 24, step: 0.01, unit: 'semitones', reset: 0 },
  { id: 'lfoLevel', label: 'level', ...percent, reset: 0 },
  { id: 'lfoTone', label: 'bright', ...percent, reset: 0 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
];

/** Los que se oyen con ese algoritmo. */
export const carriers = (algorithm: number) => OPERATORS.filter((n) => (ALGORITHM_ROUTES[algorithm] ?? ALGORITHM_ROUTES[0])[n - 1].length === 0);

/** Segundos que tarda en callar al soltar: lo que mande la relajación más larga de los que se oyen. */
export const fmRelease = (p: Readonly<Record<string, number>>) => Math.max(...carriers(p.algorithm).map((n) => (p[`level${n}`] > 0 ? p[`op${n}Release`] : 0)));
