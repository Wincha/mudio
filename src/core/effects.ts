import { SCALES } from './melody.ts';
import { DYNAMIC_EQ_PARAMS } from './dynamic-eq.ts';
import { MULTIBAND_PARAMS } from './multiband.ts';
import { PARAMETRIC_PARAMS } from './parametric.ts';
import { plugins, readPlugin, type PluginState } from './plugins.ts';
import { readMark, type PresetMark } from './presets.ts';
import { impulseSeconds, SPACES, type ImpulseShape } from './impulse.ts';

/** Ranuras de cada pista. Tiene que coincidir con `SLOTS` de `mixer.rs`. */
export const SLOTS = 10;
/** El delay más largo que hace el motor, en segundos. */
const LONGEST = 4;

/** `steps` llega al motor en segundos; `grid`, en pasos, para los que siguen la canción con su reloj. */
/** `track` es una pista del mixer, y 0, ninguna. */
export type Unit = 'percent' | 'seconds' | 'hertz' | 'pitch' | 'bpm' | 'decibels' | 'steps' | 'grid' | 'beats' | 'semitones' | 'cents' | 'octaves' | 'pan' | 'count'
  | 'ratio' | 'track' | 'note';

export interface Spec {
  id: string;
  min: number;
  max: number;
  reset: number;
  unit?: Unit;
  /** El mando recorre proporciones y no distancias, como se oyen las frecuencias. */
  exp?: boolean;
  /** Distancia entre dos valores seguidos. */
  step?: number;
  /** Nombres de los valores, si son una lista. */
  choices?: readonly string[];
  /** Cambiarlo obliga a calcular algo largo: ni se graba ni se enlaza. */
  fixed?: true;
}

const percent = { min: 0, max: 1, unit: 'percent', step: 0.01 } as const;
const hertz = { unit: 'hertz', exp: true } as const;
const gain = { min: -18, max: 18, reset: 0, unit: 'decibels', step: 0.1 } as const;

/**
 * Los efectos y sus parámetros, en el orden y las unidades que espera el motor. `kind` es su número
 * allí y `mix`, la mezcla con la que entran. Los identificadores se guardan en los proyectos.
 */
/** Las doce notas, y las escalas en las que se corrige. */
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const SCALE_IDS = Object.keys(SCALES) as (keyof typeof SCALES)[];

export const EFFECTS = {
  reverb: {
    kind: 1, mix: 0.3, params: [
      { id: 'size', ...percent, reset: 0.5 },
      { id: 'seconds', min: 0.1, max: 20, reset: 2, unit: 'seconds', exp: true },
      { id: 'predelay', min: 0, max: 0.25, reset: 0.02, unit: 'seconds', step: 0.001 },
      { id: 'lowCut', min: 20, max: 1000, reset: 120, ...hertz },
      { id: 'highCut', min: 500, max: 20000, reset: 8000, ...hertz },
      // Cuánto tarda en volver, y cuánto dura abierta tras cada golpe. A cero, siempre.
      { id: 'return', min: 0, max: 16, reset: 0, unit: 'steps', step: 0.25 },
      { id: 'gate', min: 0, max: 16, reset: 0, unit: 'steps', step: 0.25 },
    ],
  },
  distortion: {
    kind: 2, mix: 1, params: [
      { id: 'drive', min: 0, max: 48, reset: 18, unit: 'decibels', step: 0.1 },
      { id: 'shape', min: 0, max: 3, reset: 0, step: 1, choices: ['soft', 'hard', 'tube', 'fold'] },
      { id: 'tone', min: 500, max: 20000, reset: 12000, ...hertz },
      { id: 'output', min: -24, max: 12, reset: -6, unit: 'decibels', step: 0.1 },
    ],
  },
  delay: {
    kind: 3, mix: 0.3, params: [
      { id: 'time', min: 0.25, max: 16, reset: 3, unit: 'steps', step: 0.25 },
      { id: 'feedback', ...percent, reset: 0.4 },
      { id: 'highCut', min: 200, max: 20000, reset: 6000, ...hertz },
      { id: 'repeats', min: 0, max: 1, reset: 0, step: 1, choices: ['straight', 'pingpong'] },
      { id: 'lowCut', min: 20, max: 2000, reset: 20, ...hertz },
      // En pasos, o con el tiempo suelto de detrás.
      { id: 'free', min: 0, max: 1, reset: 0, step: 1, choices: ['inSteps', 'inTime'] },
      { id: 'ms', min: 0.001, max: 2, reset: 0.25, unit: 'seconds', exp: true },
    ],
  },
  eq: {
    kind: 4, mix: 1, params: [
      { id: 'low', ...gain },
      { id: 'lowFreq', min: 20, max: 1000, reset: 100, ...hertz },
      { id: 'mid', ...gain },
      { id: 'midFreq', min: 100, max: 10000, reset: 1000, ...hertz },
      { id: 'high', ...gain },
      { id: 'highFreq', min: 1000, max: 20000, reset: 8000, ...hertz },
    ],
  },
  // Cada vuelta, en su tramo, repite el primer trozo que entra. Va con el reloj de la canción: parada, no hace nada.
  repeater: {
    kind: 5, mix: 1, params: [
      { id: 'every', min: 0, max: 4, reset: 2, step: 1, choices: ['beat', 'halfBar', 'bar', 'twoBars', 'fourBars'] },
      { id: 'offset', min: 0, max: 63, reset: 12, step: 1, unit: 'grid' },
      { id: 'length', min: 1, max: 64, reset: 4, step: 1, unit: 'grid' },
      { id: 'slice', min: 0, max: 5, reset: 2, step: 1, choices: ['n64', 'n32', 'n16', 'n8', 'n4', 'n2'] },
      { id: 'decay', ...percent, reset: 0 },
      { id: 'pitch', min: -12, max: 12, reset: 0, step: 1, unit: 'semitones' },
      { id: 'chance', ...percent, reset: 1 },
      { id: 'direction', min: 0, max: 2, reset: 0, step: 1, choices: ['forward', 'reverse', 'pingpong'] },
    ],
  },
  // Con «Cadena lateral» en otra pista, lo que manda es esa: el bombo que hace bombear el bajo. La pista que escucha va
  // antes que esta en el motor, aunque no vaya a la general.
  compressor: {
    meter: true, kind: 6, mix: 1, params: [
      { id: 'threshold', min: -60, max: 0, reset: -18, unit: 'decibels', step: 0.1 },
      { id: 'ratio', min: 1, max: 20, reset: 4, unit: 'ratio', exp: true },
      { id: 'attack', min: 0.0005, max: 0.2, reset: 0.01, unit: 'seconds', exp: true },
      { id: 'release', min: 0.01, max: 2, reset: 0.15, unit: 'seconds', exp: true },
      { id: 'knee', min: 0, max: 12, reset: 6, unit: 'decibels', step: 0.1 },
      { id: 'makeup', min: 0, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
      // Hasta la última pista: `TRACKS` - 1.
      { id: 'sidechain', min: 0, max: 125, reset: 0, step: 1, unit: 'track' },
      // Lo más grave que escucha para decidir. Al mínimo, todo.
      { id: 'listenFrom', min: 20, max: 2000, reset: 20, ...hertz },
    ],
  },
  // Copias que se adelantan y se atrasan, cada una a su ritmo. Lo que sale es solo el efecto: la mezcla pone el resto.
  chorus: {
    kind: 7, mix: 0.5, params: [
      { id: 'rate', min: 0.05, max: 5, reset: 0.8, ...hertz },
      { id: 'depth', min: 0, max: 0.01, reset: 0.003, unit: 'seconds', step: 0.0001 },
      { id: 'delay', min: 0.002, max: 0.04, reset: 0.015, unit: 'seconds', step: 0.0005 },
      { id: 'voices', min: 1, max: 4, reset: 2, step: 1, unit: 'count' },
      { id: 'spread', ...percent, reset: 0.5 },
    ],
  },
  // «Retardo» es el más largo; la profundidad dice cuánto baja desde ahí.
  flanger: {
    kind: 8, mix: 0.5, params: [
      { id: 'rate', min: 0.02, max: 5, reset: 0.25, ...hertz },
      { id: 'depth', ...percent, reset: 0.7 },
      { id: 'delay', min: 0.0005, max: 0.02, reset: 0.005, unit: 'seconds', exp: true },
      { id: 'feedback', min: -0.95, max: 0.95, reset: 0.5, unit: 'percent', step: 0.01 },
      { id: 'spread', ...percent, reset: 0.25 },
    ],
  },
  phaser: {
    kind: 9, mix: 0.5, params: [
      { id: 'rate', min: 0.02, max: 5, reset: 0.4, ...hertz },
      { id: 'depth', ...percent, reset: 1 },
      { id: 'from', min: 20, max: 5000, reset: 200, ...hertz },
      { id: 'to', min: 200, max: 18000, reset: 3000, ...hertz },
      { id: 'stages', min: 2, max: 12, reset: 4, step: 2, unit: 'count' },
      { id: 'feedback', min: -0.95, max: 0.95, reset: 0.3, unit: 'percent', step: 0.01 },
      { id: 'spread', ...percent, reset: 0.25 },
    ],
  },
  // El LFO va con el reloj de la canción: cada vuelta empieza en su sitio del compás. Parada, sigue sola.
  autoFilter: {
    kind: 10, mix: 1, params: [
      { id: 'type', min: 0, max: 2, reset: 0, step: 1, choices: ['low12', 'band', 'high'] },
      { id: 'cutoff', min: 40, max: 16000, reset: 800, ...hertz },
      { id: 'resonance', ...percent, reset: 0.4 },
      { id: 'depth', min: 0, max: 6, reset: 2, unit: 'octaves', step: 0.1 },
      { id: 'cycle', min: 0, max: 7, reset: 5, step: 1, choices: ['n32', 'n16', 'n8', 'n4', 'n2', 'bar', 'twoBars', 'fourBars'] },
      { id: 'shape', min: 0, max: 4, reset: 0, step: 1, choices: ['sine', 'triangle', 'saw', 'square', 'noise'] },
      { id: 'phase', ...percent, reset: 0 },
      { id: 'spread', ...percent, reset: 0 },
      // Cuánto lo mueve lo que entra, como un wah automático.
      { id: 'follow', min: -6, max: 6, reset: 0, unit: 'octaves', step: 0.1 },
      { id: 'release', min: 0.01, max: 2, reset: 0.15, unit: 'seconds', exp: true },
    ],
  },
  // Con «Cadena lateral», se abre cuando suena esa otra pista. A -80 dB de rango, cerrada no deja pasar nada.
  gate: {
    meter: true, kind: 11, mix: 1, params: [
      { id: 'threshold', min: -80, max: 0, reset: -40, unit: 'decibels', step: 0.1 },
      { id: 'attack', min: 0.0001, max: 0.05, reset: 0.0005, unit: 'seconds', exp: true },
      { id: 'hold', min: 0, max: 0.5, reset: 0.05, unit: 'seconds', step: 0.001 },
      { id: 'release', min: 0.005, max: 2, reset: 0.1, unit: 'seconds', exp: true },
      { id: 'range', min: -80, max: 0, reset: -80, unit: 'decibels', step: 0.1 },
      { id: 'sidechain', min: 0, max: 125, reset: 0, step: 1, unit: 'track' },
      { id: 'listenFrom', min: 20, max: 2000, reset: 20, ...hertz },
    ],
  },
  deEsser: {
    meter: true, kind: 12, mix: 1, params: [
      { id: 'frequency', min: 2000, max: 12000, reset: 6000, ...hertz },
      { id: 'threshold', min: -60, max: 0, reset: -30, unit: 'decibels', step: 0.1 },
      { id: 'range', min: 0, max: 24, reset: 8, unit: 'decibels', step: 0.1 },
      { id: 'mode', min: 0, max: 1, reset: 0, step: 1, choices: ['highs', 'all'] },
    ],
  },
  // De fábrica no mira hacia delante: así no retrasa nada. Si mira, el mixer hace esperar a las demás pistas.
  limiter: {
    meter: true, kind: 13, mix: 1, params: [
      { id: 'gain', min: 0, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
      { id: 'ceiling', min: -24, max: 0, reset: -0.3, unit: 'decibels', step: 0.1 },
      { id: 'release', min: 0.005, max: 1, reset: 0.1, unit: 'seconds', exp: true },
      { id: 'ahead', min: 0, max: 0.01, reset: 0, unit: 'seconds', step: 0.0005 },
      { id: 'peaks', min: 0, max: 1, reset: 0, step: 1, choices: ['samples', 'truePeak'] },
    ],
  },
  // La pista es la voz. La portadora llega de otra pista por la cadena lateral (un pad con los acordes) o, sin
  // ella, es una sierra propia a la nota. El ruido ayuda a que se entiendan las consonantes.
  vocoder: {
    kind: 14, mix: 1, params: [
      { id: 'bands', min: 4, max: 32, reset: 16, step: 4, unit: 'count' },
      { id: 'from', min: 40, max: 1000, reset: 120, ...hertz },
      { id: 'to', min: 2000, max: 16000, reset: 8000, ...hertz },
      { id: 'shift', min: -12, max: 12, reset: 0, step: 1, unit: 'semitones' },
      { id: 'resonance', ...percent, reset: 0.5 },
      { id: 'attack', min: 0.0005, max: 0.1, reset: 0.005, unit: 'seconds', exp: true },
      { id: 'release', min: 0.005, max: 0.5, reset: 0.05, unit: 'seconds', exp: true },
      { id: 'noise', ...percent, reset: 0.1 },
      { id: 'note', min: 24, max: 96, reset: 48, step: 1, unit: 'note' },
      { id: 'output', min: -24, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
      { id: 'carrier', min: 0, max: 125, reset: 0, step: 1, unit: 'track' },
    ],
  },
  // Trocea al compás con un patrón de 16 trozos. En los cortados: silencio, el último trozo que pasó (tal cual o al
  // revés) o un glitch distinto en cada uno. La densidad es para el patrón al azar. Parada la canción, deja pasar todo.
  cutter: {
    kind: 15, mix: 1, params: [
      { id: 'grid', min: 0, max: 3, reset: 1, step: 1, choices: ['n32', 'n16', 'n8', 'n4'] },
      { id: 'pattern', min: 0, max: 6, reset: 0, step: 1, choices: ['everyOther', 'offbeats', 'halfAndHalf', 'gallop', 'threes', 'stutterEnd', 'random'] },
      { id: 'density', ...percent, reset: 0.5 },
      { id: 'fade', min: 0.0005, max: 0.02, reset: 0.003, unit: 'seconds', exp: true },
      { id: 'depth', ...percent, reset: 1 },
      { id: 'fill', min: 0, max: 3, reset: 0, step: 1, choices: ['silence', 'repeat', 'reverse', 'glitch'] },
    ],
  },
  // Deja pasar todo tal cual: su ventana pinta el espectro, la onda o el estéreo de lo que pasa por ese punto de la
  // pista. Sus parámetros son de la ventana, y no tiene mando de mezcla.
  analyzer: {
    scope: true, kind: 16, mix: 1, params: [
      { id: 'view', min: 0, max: 3, reset: 0, step: 1, choices: ['spectrum', 'wave', 'stereo', 'loudness'] },
      { id: 'floor', min: -120, max: -30, reset: -90, step: 1, unit: 'decibels' },
      { id: 'smoothing', ...percent, reset: 0.6 },
      { id: 'span', min: 0.002, max: 0.04, reset: 0.01, unit: 'seconds', exp: true },
    ],
  },
  // Corrector de tono: lleva una voz a la nota de la escala. Las escalas, en el orden de `SCALES`, que solo crece.
  pitcher: {
    kind: 18, mix: 1, params: [
      { id: 'key', min: 0, max: 11, reset: 0, step: 1, choices: KEYS },
      { id: 'scale', min: 0, max: SCALE_IDS.length - 1, reset: 0, step: 1, choices: SCALE_IDS },
      { id: 'retune', min: 0, max: 0.4, reset: 0.03, step: 0.005, unit: 'seconds' },
      { id: 'amount', ...percent, reset: 1 },
      { id: 'transpose', min: -12, max: 12, reset: 0, step: 1, unit: 'semitones' },
      { id: 'tuning', min: -100, max: 100, reset: 0, step: 1, unit: 'cents' },
    ],
  },
  // Reverb por convolución. Los tres primeros van en la respuesta que calcula la página (`impulse.ts`): el motor no los mira.
  convolver: {
    kind: 19, mix: 0.3, params: [
      { id: 'space', min: 0, max: SPACES.length - 1, reset: 3, step: 1, choices: SPACES, fixed: true },
      { id: 'size', min: 0.25, max: 4, reset: 1, unit: 'percent', exp: true, fixed: true },
      { id: 'length', min: 0.05, max: 1, reset: 1, unit: 'percent', step: 0.01, fixed: true },
      { id: 'predelay', min: 0, max: 0.25, reset: 0, unit: 'seconds', step: 0.001 },
      { id: 'lowCut', min: 20, max: 1000, reset: 80, ...hertz },
      { id: 'highCut', min: 500, max: 20000, reset: 20000, ...hertz },
    ],
  },
  // Más o menos golpe y más o menos cola, sin umbral.
  transient: {
    kind: 20, mix: 1, params: [
      { id: 'attack', min: -1, max: 1, reset: 0, unit: 'percent', step: 0.01 },
      { id: 'sustain', min: -1, max: 1, reset: 0, unit: 'percent', step: 0.01 },
      { id: 'time', min: 0.005, max: 0.1, reset: 0.02, unit: 'seconds', exp: true },
      { id: 'output', min: -24, max: 12, reset: 0, unit: 'decibels', step: 0.1 },
    ],
  },
  crusher: {
    kind: 21, mix: 1, params: [
      { id: 'bits', min: 1, max: 16, reset: 8, unit: 'count', step: 0.1 },
      { id: 'sampling', min: 200, max: 48000, reset: 12000, ...hertz },
      { id: 'jitter', ...percent, reset: 0 },
      { id: 'highCut', min: 500, max: 20000, reset: 20000, ...hertz },
    ],
  },
  stereo: {
    kind: 22, mix: 1, params: [
      { id: 'monoBelow', min: 20, max: 500, reset: 120, ...hertz },
      { id: 'width', min: 0, max: 2, reset: 1, unit: 'percent', step: 0.01 },
      { id: 'highWidth', min: 0, max: 2, reset: 1, unit: 'percent', step: 0.01 },
      { id: 'highFreq', min: 1000, max: 12000, reset: 4000, ...hertz },
      { id: 'middle', min: -12, max: 12, reset: 0, unit: 'decibels', step: 0.1 },
    ],
  },
  // Siete bandas del tipo que se quiera. Su ventana pinta la curva y, detrás, lo que suena (`ui/parametric.ts`).
  parametric: { scope: true, kind: 23, mix: 1, params: PARAMETRIC_PARAMS },
  // Deja pasar todo y mueve otros mandos (`core/followers.ts`), con lo que suena por él, con un LFO al compás o con los dos.
  controller: {
    kind: 25, mix: 1, params: [
      { id: 'base', ...percent, reset: 0 },
      { id: 'level', min: -1, max: 1, reset: 1, unit: 'percent', step: 0.01 },
      { id: 'attack', min: 0.0005, max: 1, reset: 0.005, unit: 'seconds', exp: true },
      { id: 'release', min: 0.005, max: 4, reset: 0.15, unit: 'seconds', exp: true },
      { id: 'lfo', ...percent, reset: 0 },
      { id: 'cycle', min: 0, max: 7, reset: 5, step: 1, choices: ['n32', 'n16', 'n8', 'n4', 'n2', 'bar', 'twoBars', 'fourBars'] },
      { id: 'shape', min: 0, max: 4, reset: 0, step: 1, choices: ['sine', 'triangle', 'saw', 'square', 'noise'] },
      { id: 'phase', ...percent, reset: 0 },
    ],
  },
  // Tres bandas, cada una con su compresor, que también puede subir lo flojo. Su ventana las pone cada una en su caja.
  multiband: { meter: true, kind: 24, mix: 1, params: MULTIBAND_PARAMS },
  // Para masterizar: armónicos nuevos por abajo y por arriba, recorte a cuatro veces la frecuencia, cinta y campanas que solo
  // actúan cuando hace falta.
  exciter: {
    kind: 26, mix: 1, params: [
      { id: 'warmth', ...percent, reset: 0.2 },
      { id: 'lowFreq', min: 40, max: 300, reset: 120, ...hertz },
      { id: 'air', ...percent, reset: 0.25 },
      { id: 'highFreq', min: 1500, max: 12000, reset: 5000, ...hertz },
      { id: 'color', ...percent, reset: 0.5 },
      { id: 'listen', min: 0, max: 1, reset: 0, step: 1, choices: ['whole', 'onlyNew'] },
    ],
  },
  clipper: {
    meter: true, kind: 27, mix: 1, params: [
      { id: 'gain', min: 0, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
      { id: 'ceiling', min: -24, max: 0, reset: 0, unit: 'decibels', step: 0.1 },
      { id: 'softness', ...percent, reset: 0.3 },
    ],
  },
  tape: {
    kind: 28, mix: 1, params: [
      { id: 'drive', min: 0, max: 24, reset: 6, unit: 'decibels', step: 0.1 },
      { id: 'speed', min: 0, max: 2, reset: 1, step: 1, choices: ['slowTape', 'midTape', 'fastTape'] },
      { id: 'bump', min: 0, max: 6, reset: 1.5, unit: 'decibels', step: 0.1 },
      { id: 'wow', ...percent, reset: 0 },
      { id: 'output', min: -12, max: 12, reset: 0, unit: 'decibels', step: 0.1 },
    ],
  },
  dynamicEq: { meter: true, kind: 29, mix: 1, params: DYNAMIC_EQ_PARAMS },
  // De guitarra y de bajo: las válvulas, los tonos y el altavoz con un micro delante. El empuje cambia el carácter y no el volumen.
  amp: {
    kind: 30, mix: 1, params: [
      { id: 'type', min: 0, max: 3, reset: 1, step: 1, choices: ['cleanAmp', 'crunchAmp', 'leadAmp', 'forBass'] },
      { id: 'drive', ...percent, reset: 0.35 },
      { id: 'low', ...gain, min: -12, max: 12 },
      { id: 'mid', ...gain, min: -12, max: 12 },
      { id: 'high', ...gain, min: -12, max: 12 },
      { id: 'presence', ...percent, reset: 0.5 },
      { id: 'cab', min: 0, max: 4, reset: 2, step: 1, choices: ['noCab', 'cab1', 'cab2', 'cab4', 'forBass'] },
      { id: 'mic', ...percent, reset: 0.3 },
      { id: 'output', min: -24, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
    ],
  },
  // Afinador: deja pasar todo y enseña la nota de lo que pasa por su ranura y cuánto se desvía, con el La del tono
  // general. Por dentro es el analizador (lo mismo que mandar), con otra ventana.
  tuner: {
    scope: true, kind: 17, mix: 1, params: [
      { id: 'tolerance', min: 1, max: 20, reset: 5, step: 1, unit: 'cents' },
      { id: 'smoothing', ...percent, reset: 0.5 },
    ],
  },
  // Un plugin instalado, en la aplicación de escritorio. Sus mandos son suyos: aquí no hay ninguno.
  plugin: { kind: 31, mix: 1, params: [] },
} as const satisfies Record<string, { kind: number; mix: number; params: readonly Spec[]; meter?: true; scope?: true }>;

export type EffectId = keyof typeof EFFECTS;
type AnyParam = (typeof EFFECTS)[EffectId]['params'][number];
export type ParamId = AnyParam['id'];
export type ChoiceId = Extract<AnyParam, { choices: readonly string[] }>['choices'][number];
export type ParamSpec = Omit<Spec, 'id' | 'choices'> & { id: ParamId; choices?: readonly ChoiceId[] };
/** Lo que hace falta para pasar de la posición de un mando a su valor. */
export type Range = Pick<Spec, 'min' | 'max' | 'reset' | 'step' | 'exp'>;
type OfBand = 'type' | 'freq' | 'gain' | 'q';
type OfMultiband = 'range' | 'threshold' | 'ratio' | 'below' | 'lift' | 'attack' | 'release';
/** Cómo se llama un parámetro: los de las bandas, igual en todas. */
export const nameOfParam = (id: ParamId) => id.replace(/^(type|freq|gain|q)\d$/, 'band.$1').replace(/^(range|threshold|ratio|below|lift|attack|release)\d$/, '$1') as
  Exclude<ParamId, `${OfBand | OfMultiband}${number}`> | `band.${OfBand}` | OfMultiband;
/** Los efectos por lo que hacen, para el menú. Todos están en uno, menos los plugins, que tienen sus propias clases. */
export const EFFECT_GROUPS = {
  tone: ['eq', 'parametric', 'dynamicEq', 'exciter', 'tape', 'amp', 'distortion', 'crusher'],
  dynamics: ['compressor', 'multiband', 'limiter', 'clipper', 'transient', 'gate', 'deEsser'],
  space: ['reverb', 'convolver', 'delay', 'stereo'],
  movement: ['chorus', 'flanger', 'phaser', 'autoFilter', 'cutter', 'repeater', 'controller'],
  voice: ['pitcher', 'vocoder'],
  tools: ['analyzer', 'tuner'],
} as const satisfies Record<string, readonly EffectId[]>;
export const EFFECT_IDS = Object.keys(EFFECTS) as EffectId[];
export const paramsOf = (id: EffectId): readonly ParamSpec[] => EFFECTS[id].params;
/** Los que bajan la señal enseñan cuánto en su ventana. */
export const hasMeter = (id: EffectId) => 'meter' in EFFECTS[id];
/** Los que enseñan lo que pasa por ellos (el analizador) lo pintan en su ventana, en vez del mando de mezcla. */
export const hasScope = (id: EffectId) => 'scope' in EFFECTS[id];

export interface Effect {
  id: EffectId;
  on: boolean;
  /** Cuánto se oye del efecto, de 0 a 1. */
  mix: number;
  params: Partial<Record<ParamId, number>>;
  /** El archivo de la reverb por convolución, si tiene uno. */
  impulse?: ImpulseFile;
  /** El de `plugin`, cuál es. */
  plugin?: PluginState;
  /** El preset que se eligió. */
  preset?: PresetMark;
}
/** Un sample de la biblioteca que hace de respuesta al impulso, y lo que dura. */
export interface ImpulseFile { id: string; name: string; seconds: number }
/** Lo que decide la respuesta de una reverb por convolución. */
export const impulseShape = ({ params, impulse }: Pick<Effect, 'params' | 'impulse'>): ImpulseShape => {
  const space = SPACES[params.space ?? 0];
  return { space: space === 'file' && !impulse ? 'room' : space, size: params.size ?? 1, length: params.length ?? 1 };
};
export const impulseTime = (e: Pick<Effect, 'params' | 'impulse'>) => impulseSeconds(impulseShape(e), e.impulse?.seconds);
export interface EffectState extends Effect { slot: number }

export const createEffect = (id: EffectId, plugin?: PluginState): Effect => ({
  id, on: true, mix: EFFECTS[id].mix, params: Object.fromEntries(paramsOf(id).map((p) => [p.id, p.reset])), ...(plugin && { plugin }),
});

/** Última posición de su mando, contando desde 0. */
export const positionsOf = (p: Range) => (p.step ? Math.round((p.max - p.min) / p.step) : 1000);
export function positionOf(p: Range, value: number): number {
  const fraction = p.exp ? Math.log(value / p.min) / Math.log(p.max / p.min) : (value - p.min) / (p.max - p.min);
  return Math.round(fraction * positionsOf(p));
}
export function valueAt(p: Range, position: number): number {
  // El redondeo no debe impedir volver al valor de fábrica.
  if (position === positionOf(p, p.reset)) return p.reset;
  const fraction = position / positionsOf(p);
  return Number((p.exp ? p.min * (p.max / p.min) ** fraction : p.min + (p.max - p.min) * fraction).toPrecision(4));
}

/** Los parámetros como los quiere el motor: en orden y con los tiempos musicales en segundos. */
export const toDsp = (e: Effect, bpm: number): number[] => (e.plugin ? [plugins.numberOf(e.plugin.key)] : []).concat(paramsOf(e.id).map((p) => paramToDsp(p, e.params[p.id] ?? p.reset, bpm)));
export const paramToDsp = (p: ParamSpec, value: number, bpm: number) => (p.unit === 'steps' ? Math.min(LONGEST, value * 15 / bpm) : value);
export const followsTempo = (e: Effect) => paramsOf(e.id).some((p) => p.unit === 'steps');

export const number = (x: unknown, min: number, max: number, otherwise: number) =>
  (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : otherwise);

/** Todos los parámetros de un efecto, con los que falten o no valgan como de fábrica. */
export const readParams = (id: EffectId, raw: Readonly<Record<string, unknown>>): Record<string, number> =>
  Object.fromEntries(paramsOf(id).map((p) => {
    const value = number(raw[p.id], p.min, p.max, p.reset);
    return [p.id, p.choices || p.unit === 'track' ? Math.round(value) : value];
  }));

function readImpulse(raw: unknown): ImpulseFile | undefined {
  const { id, name, seconds } = (raw ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id) return undefined;
  return { id, name: typeof name === 'string' ? name : '', seconds: number(seconds, 0, 3600, 0) };
}

/** Lee los efectos de una pista, que pueden venir de cualquier sitio. Los desconocidos se descartan. */
export function readEffects(raw: unknown): EffectState[] {
  const found = new Map<number, EffectState>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const { slot, id, on, mix, params, impulse, preset, plugin: raw } = (item ?? {}) as Record<string, unknown>;
    const known = EFFECT_IDS.find((e) => e === id);
    if (!known || !Number.isInteger(slot) || (slot as number) < 0 || (slot as number) >= SLOTS || found.has(slot as number)) continue;
    const plugin = known === 'plugin' ? readPlugin(raw) : undefined;
    if (known === 'plugin' && !plugin) continue;
    found.set(slot as number, {
      slot: slot as number, id: known, on: on === true, mix: number(mix, 0, 1, EFFECTS[known].mix),
      params: readParams(known, (params ?? {}) as Record<string, unknown>),
      ...(known === 'convolver' && readImpulse(impulse) && { impulse: readImpulse(impulse) }),
      ...(plugin && { plugin }),
      ...(readMark(preset) && { preset: readMark(preset) }),
    });
  }
  return [...found.values()];
}
