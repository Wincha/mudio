import { ownTable } from './own-tables.ts';
import { VOICE_PARAMS } from './voice.ts';
import { DRUM_PARAMS, drumSeconds } from './drum.ts';
import { FM_PARAMS, fmRelease } from './fm.ts';
import { GRAIN_PARAMS } from './grain.ts';
import { GUITAR_PARAMS, pedalTail } from './guitar.ts';
import { KICK_PARAMS } from './kick.ts';
import { MULTI_PARAMS } from './multi.ts';
import { plugins, readPlugin, type PluginState } from './plugins.ts';
import { adsr, DRIVES, FILTERS, inEngine, LFO_SHAPES, list, MODES, percent, readSpecs, seconds, SYNTH_SHAPES, TABLES, type SynthSpec } from './synth-spec.ts';
import { OSCILLATORS, WAVE_PARAMS } from './wave.ts';
import { factoryTable } from './wave-tables.ts';

/** Los ajustes de un sintetizador, por identificador de parámetro. Están siempre todos. */
export type SynthParams = Readonly<Record<string, number>>;

const oscillator = (n: number, reset: { shape: number; level: number; coarse: number; fine: number }): SynthSpec[] => [
  { id: `shape${n}`, label: 'shape', ...list(SYNTH_SHAPES), reset: reset.shape },
  { id: `level${n}`, label: 'level', ...percent, reset: reset.level },
  { id: `coarse${n}`, label: 'coarse', min: -36, max: 36, step: 1, unit: 'semitones', reset: reset.coarse },
  { id: `fine${n}`, label: 'fine', min: -100, max: 100, step: 1, unit: 'cents', reset: reset.fine },
  { id: `pan${n}`, label: 'pan', min: -1, max: 1, step: 0.01, unit: 'pan', reset: 0 },
  { id: `width${n}`, label: 'width', min: 0.05, max: 0.95, step: 0.01, unit: 'percent', reset: 0.5 },
];

/**
 * Los parámetros del de tres osciladores, en el orden y las unidades que espera el motor (`synth.rs`). Los
 * identificadores se guardan en los proyectos y en los presets del usuario.
 */
const TRIO_PARAMS: readonly SynthSpec[] = [
  ...oscillator(1, { shape: 2, level: 0.7, coarse: 0, fine: 0 }),
  ...oscillator(2, { shape: 2, level: 0.5, coarse: 0, fine: 8 }),
  ...oscillator(3, { shape: 0, level: 0, coarse: -12, fine: 0 }),
  { id: 'voices', label: 'voices', min: 1, max: 8, step: 1, unit: 'count', reset: 1 },
  { id: 'detune', label: 'detune', min: 0, max: 100, step: 1, unit: 'cents', reset: 15 },
  { id: 'spread', label: 'spread', ...percent, reset: 0.5 },
  { id: 'random', label: 'random', ...percent, reset: 0 },
  { id: 'mono', label: 'mode', ...list(MODES), reset: 0 },
  { id: 'glide', label: 'glide', min: 0, max: 2, step: 0.01, unit: 'seconds', reset: 0 },
  { id: 'filter', label: 'type', ...list(FILTERS), reset: 1 },
  { id: 'cutoff', label: 'cutoff', min: 20, max: 20000, exp: true, unit: 'hertz', reset: 8000 },
  { id: 'resonance', label: 'resonance', ...percent, reset: 0.1 },
  { id: 'amount', label: 'amount', min: -8, max: 8, step: 0.1, unit: 'octaves', reset: 0 },
  { id: 'tracking', label: 'tracking', ...percent, reset: 0 },
  ...adsr('filter', [0.005, 0.4, 0, 0.3]),
  ...adsr('amp', [0.005, 0.3, 0.8, 0.15]),
  { id: 'lfoShape', label: 'shape', ...list(LFO_SHAPES), reset: 0 },
  { id: 'lfoRate', label: 'rate', min: 0.05, max: 30, exp: true, unit: 'hertz', reset: 5 },
  { id: 'lfoFade', label: 'fade', min: 0, max: 5, step: 0.05, unit: 'seconds', reset: 0 },
  { id: 'lfoPitch', label: 'pitch', min: 0, max: 24, step: 0.1, unit: 'semitones', reset: 0 },
  { id: 'lfoCutoff', label: 'cutoff', min: 0, max: 4, step: 0.05, unit: 'octaves', reset: 0 },
  { id: 'lfoLevel', label: 'level', ...percent, reset: 0 },
  { id: 'pitchAmount', label: 'sweep', min: -48, max: 48, step: 0.1, unit: 'semitones', reset: 0 },
  { id: 'pitchTime', label: 'time', ...seconds(0.005, 5), reset: 0.1 },
  { id: 'drive', label: 'drive', min: 0, max: 48, step: 0.1, unit: 'decibels', reset: 0 },
  { id: 'driveShape', label: 'shape', ...list(DRIVES), reset: 0 },
  { id: 'lowCut', label: 'lowCut', min: 10, max: 2000, exp: true, unit: 'hertz', reset: 10 },
  { id: 'output', label: 'output', min: -24, max: 12, step: 0.1, unit: 'decibels', reset: 0 },
];

/** Los instrumentos. `kind` es su número en el motor. Los identificadores se guardan en los proyectos. */
export const SYNTHS = {
  trio: { kind: 0, params: TRIO_PARAMS },
  kick: { kind: 1, params: KICK_PARAMS },
  wave: { kind: 2, params: WAVE_PARAMS },
  guitar: { kind: 3, params: GUITAR_PARAMS },
  voice: { kind: 4, params: VOICE_PARAMS },
  multi: { kind: 5, params: MULTI_PARAMS },
  fm: { kind: 6, params: FM_PARAMS },
  drum: { kind: 7, params: DRUM_PARAMS },
  grain: { kind: 8, params: GRAIN_PARAMS },
  // Un plugin instalado, en la aplicación de escritorio. Sus mandos son suyos: aquí no hay ninguno.
  plugin: { kind: 9, params: [] },
} as const satisfies Record<string, { kind: number; params: readonly SynthSpec[] }>;
export type SynthId = keyof typeof SYNTHS;

/** Los que tocan el sample del canal: sin uno, no suenan. */
export const playsSample = (id: SynthId) => id === 'multi' || id === 'grain';

/** Un instrumento con sus ajustes. */
export interface SynthState {
  readonly id: SynthId;
  readonly params: SynthParams;
  /** El de `plugin`, cuál es. */
  readonly plugin?: PluginState;
}

/** Todos los parámetros, con los que falten o no valgan como de fábrica. */
export const readSynthParams = (id: SynthId, raw: Readonly<Record<string, unknown>> = {}): SynthParams =>
  readSpecs(SYNTHS[id].params, raw);
export const createSynth = (id: SynthId, changes?: SynthParams, plugin?: PluginState): SynthState => ({ id, params: readSynthParams(id, changes), ...(plugin && { plugin }) });

/** El instrumento de un canal guardado. Nada si el canal no tiene, o si es uno que aquí no se conoce. */
export function readSynth(raw: unknown): SynthState | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { id, params } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !Object.hasOwn(SYNTHS, id)) return undefined;
  const plugin = id === 'plugin' ? readPlugin((raw as Record<string, unknown>).plugin) : undefined;
  if (id === 'plugin' && !plugin) return undefined;
  return createSynth(id as SynthId, (params ?? {}) as SynthParams, plugin);
}

export const synthToDsp = ({ id, params, plugin }: SynthState) =>
  ({ kind: SYNTHS[id].kind, params: plugin ? [plugins.numberOf(plugin.key)] : (SYNTHS[id].params as readonly SynthSpec[]).filter(inEngine).map((p) => params[p.id]) });

/** Las tablas de ondas que usa cada oscilador, si usa. Mientras sean las mismas, es el mismo objeto. */
export const tablesOf = ({ id, params }: SynthState): Float32Array[] =>
  (id === 'wave' ? OSCILLATORS.map((n) => {
    const own = TABLES[params[`table${n}`]] === 'own' ? ownTable(params[`own${n}`]) : undefined;
    return own?.data ?? factoryTable(params[`table${n}`]);
  }) : []);

/** Segundos que puede sonar una nota cuya tecla dura `key`. */
export function synthSeconds({ id, params: p }: SynthState, key: number): number {
  // Las cuerdas se apagan solas, las graves (hasta tres octavas por debajo de C5) más tarde.
  if (id === 'guitar') return Math.min(key, p.decay * 2 ** (3 * p.tracking)) + p.release + pedalTail(p);
  // Con lo que tarda en cerrar la sílaba.
  if (id === 'voice') return key + p.release + 0.4;
  // Sin mirar lo que diga cada zona: eso, `bankSeconds`.
  if (id === 'drum') return (p.mode === 1 ? Math.min(key, drumSeconds(p)) : drumSeconds(p)) + p.release;
  // No se sabe: lo que dejaría sonar un delay suyo.
  if (id === 'plugin') return key + 5;
  if (id === 'fm') return key + fmRelease(p);
  if (id === 'multi') return key + p.release;
  if (id !== 'kick') return key + p.ampRelease;
  return (p.mode === 1 ? Math.min(key, p.length) : p.length) + p.release;
}
