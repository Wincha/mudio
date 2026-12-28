import { VOICE_PRESETS } from './voice-presets.ts';
import { DRUM_PRESETS } from './drum-presets.ts';
import { FM_PRESETS } from './fm-presets.ts';
import { GRAIN_PRESETS } from './grain-presets.ts';
import { GUITAR_PRESETS } from './guitar-presets.ts';
import { KICK_PRESETS } from './kick-presets.ts';
import { MAKINA_PRESETS } from './makina-presets.ts';
import { WAVE_PRESETS } from './wave-presets.ts';
import type { PresetMark } from './presets.ts';
import { createSynth, type SynthId, type SynthState } from './synth.ts';

/** Formas de onda y filtros, por el número que tienen en `synth.ts`. */
const [SINE, TRIANGLE, , PULSE, NOISE] = [0, 1, 2, 3, 4];
const [LOW12, LOW24, BAND, HIGH] = [1, 2, 3, 4];
const [LFO_TRIANGLE, LFO_SAW, LFO_SQUARE] = [1, 2, 3];
const MONO = 1;

/** Los presets de fábrica del de tres osciladores, por categorías. Lo que no dicen queda como de fábrica. */
export const SYNTH_PRESETS = {
  basses: {
    sub: { shape1: SINE, level1: 1, shape2: TRIANGLE, level2: 0.3, fine2: 0, mono: MONO, glide: 0.03, filter: LOW24, cutoff: 500, ampSustain: 0.9, ampRelease: 0.08 },
    acid: { level1: 0.75, level2: 0, mono: MONO, glide: 0.06, filter: LOW24, cutoff: 260, resonance: 0.72, amount: 3.4, filterDecay: 0.35, ampDecay: 0.5, ampSustain: 0.5, ampRelease: 0.05 },
    saw303: { level1: 0.85, level2: 0, mono: MONO, glide: 0.06, filter: LOW24, cutoff: 190, resonance: 0.8, amount: 4, filterAttack: 0.001, filterDecay: 0.22, filterSustain: 0, ampAttack: 0.002, ampDecay: 0.9, ampSustain: 0.3, ampRelease: 0.02 },
    square303: { shape1: PULSE, level1: 0.8, level2: 0, mono: MONO, glide: 0.06, filter: LOW24, cutoff: 170, resonance: 0.82, amount: 3.6, filterAttack: 0.001, filterDecay: 0.28, filterSustain: 0, ampAttack: 0.002, ampDecay: 0.9, ampSustain: 0.3, ampRelease: 0.02 },
    squelch303: { level1: 0.8, level2: 0, mono: MONO, glide: 0.08, filter: LOW24, cutoff: 320, resonance: 0.9, amount: 4.6, filterAttack: 0.001, filterDecay: 0.5, filterSustain: 0.1, ampAttack: 0.002, ampDecay: 1.2, ampSustain: 0.5, ampRelease: 0.02 },
    reese: { level1: 0.7, fine1: -14, level2: 0.7, fine2: 14, level3: 0.6, random: 1, mono: MONO, filter: LOW24, cutoff: 700, resonance: 0.2, ampRelease: 0.12 },
    wobble: { level1: 0.5, shape2: PULSE, level2: 0.35, coarse2: -12, fine2: 0, level3: 0.4, mono: MONO, filter: LOW24, cutoff: 350, resonance: 0.45, lfoShape: LFO_TRIANGLE, lfoRate: 4.333, lfoCutoff: 2.5 },
    rubber: { shape1: PULSE, width1: 0.35, level1: 0.7, shape2: SINE, level2: 0.4, coarse2: -12, fine2: 0, mono: MONO, glide: 0.04, filter: LOW24, cutoff: 280, resonance: 0.35, amount: 2.6, filterAttack: 0.001, filterDecay: 0.18, filterSustain: 0.15, ampAttack: 0.002, ampDecay: 0.6, ampSustain: 0.6, ampRelease: 0.07 },
    garage: { shape1: PULSE, level1: 0.6, shape2: PULSE, level2: 0.3, coarse2: 12, fine2: 3, mono: MONO, filter: LOW24, cutoff: 420, resonance: 0.2, amount: 2, filterDecay: 0.12, filterSustain: 0, ampAttack: 0.001, ampDecay: 0.35, ampSustain: 0.35, ampRelease: 0.05 },
    synthwave: { level1: 0.7, level2: 0.6, coarse2: -12, fine2: 4, mono: MONO, filter: LOW24, cutoff: 650, resonance: 0.18, amount: 1.8, filterAttack: 0.001, filterDecay: 0.2, filterSustain: 0.1, ampAttack: 0.002, ampDecay: 0.4, ampSustain: 0.5, ampRelease: 0.06 },
  },
  leads: {
    supersaw: { level1: 0.7, level2: 0.4, coarse2: 12, fine2: 0, voices: 7, detune: 22, spread: 0.9, random: 1, cutoff: 12000, resonance: 0, ampRelease: 0.35 },
    square: { shape1: PULSE, level1: 0.7, shape2: PULSE, level2: 0.35, coarse2: 12, fine2: 5, mono: MONO, glide: 0.08, cutoff: 4500, lfoPitch: 0.2, lfoFade: 0.4 },
    chip: { shape1: PULSE, width1: 0.25, level1: 0.7, level2: 0, filter: 0, ampAttack: 0.001, ampDecay: 0.2, ampSustain: 0.6, ampRelease: 0.02, lfoPitch: 0.3, lfoRate: 6.5, lfoFade: 0.25 },
    soft: { shape1: TRIANGLE, level1: 0.9, shape2: SINE, level2: 0.3, coarse2: 12, fine2: 0, mono: MONO, glide: 0.12, cutoff: 5000, ampAttack: 0.03, ampRelease: 0.25, lfoPitch: 0.25, lfoFade: 0.6 },
    brass: { level1: 0.7, level2: 0.6, fine2: 9, level3: 0.3, shape3: 2, coarse3: -12, voices: 2, detune: 8, spread: 0.5, random: 1, filter: LOW24, cutoff: 900, resonance: 0.1, amount: 2.6, filterAttack: 0.07, filterDecay: 0.5, filterSustain: 0.55, ampAttack: 0.03, ampDecay: 0.3, ampSustain: 0.85, ampRelease: 0.2 },
    theremin: { shape1: SINE, level1: 0.7, shape2: TRIANGLE, level2: 0.15, fine2: 0, mono: MONO, glide: 0.25, filter: 0, ampAttack: 0.08, ampSustain: 1, ampRelease: 0.3, lfoPitch: 0.45, lfoRate: 5.6, lfoFade: 0.3 },
  },
  pads: {
    strings: { level1: 0.6, level2: 0.5, coarse2: 12, fine2: 6, voices: 5, detune: 16, spread: 0.8, random: 1, cutoff: 3800, ampAttack: 0.35, ampDecay: 1, ampSustain: 0.85, ampRelease: 0.8 },
    clouds: { shape1: TRIANGLE, level1: 0.7, level2: 0.35, fine2: 7, shape3: NOISE, level3: 0.05, voices: 4, detune: 12, spread: 1, random: 1, filter: LOW24, cutoff: 900, amount: 1.5, filterAttack: 2, filterDecay: 4, filterSustain: 0.5, filterRelease: 3, ampAttack: 1.2, ampSustain: 0.9, ampRelease: 2.5, lfoRate: 0.2, lfoCutoff: 0.5 },
    hollow: { shape1: PULSE, level1: 0.6, shape2: PULSE, width2: 0.3, level2: 0.4, coarse2: 7, fine2: 0, voices: 3, detune: 10, spread: 0.7, random: 1, cutoff: 2200, ampAttack: 0.6, ampSustain: 0.85, ampRelease: 1.5, lfoRate: 0.4, lfoLevel: 0.25 },
    sweep: { level1: 0.6, level2: 0.6, fine2: -10, voices: 6, detune: 20, spread: 1, random: 1, filter: LOW24, cutoff: 300, resonance: 0.35, amount: 4.5, filterAttack: 3, filterDecay: 4, filterSustain: 0.3, filterRelease: 2, ampAttack: 0.8, ampSustain: 0.9, ampRelease: 2 },
    warmPad: { shape1: PULSE, width1: 0.4, level1: 0.5, level2: 0.5, fine2: 9, shape3: SINE, level3: 0.4, coarse3: -12, voices: 4, detune: 11, spread: 0.8, random: 1, filter: LOW12, cutoff: 1100, ampAttack: 0.7, ampSustain: 0.9, ampRelease: 1.6, lfoRate: 0.25, lfoCutoff: 0.5 },
  },
  keys: {
    organ: { shape1: SINE, level1: 0.7, shape2: SINE, level2: 0.5, coarse2: 12, fine2: 0, shape3: SINE, level3: 0.3, coarse3: 19, filter: 0, ampAttack: 0.004, ampSustain: 1, ampRelease: 0.04, lfoRate: 6.5, lfoLevel: 0.15 },
    electric: { shape1: SINE, level1: 0.9, shape2: TRIANGLE, level2: 0.25, coarse2: 12, fine2: 3, shape3: SINE, level3: 0.12, coarse3: 36, cutoff: 3000, amount: 1.5, filterDecay: 0.25, ampAttack: 0.002, ampDecay: 2.5, ampSustain: 0, ampRelease: 0.3 },
    house: { level1: 0.6, shape2: PULSE, level2: 0.5, coarse2: 12, fine2: 4, shape3: PULSE, level3: 0.35, coarse3: -12, voices: 2, detune: 8, spread: 0.6, cutoff: 2500, amount: 2, filterDecay: 0.3, ampDecay: 0.8, ampSustain: 0.3, ampRelease: 0.2 },
    piano80: { shape1: PULSE, width1: 0.3, level1: 0.6, shape2: TRIANGLE, level2: 0.6, coarse2: 12, fine2: 2, voices: 2, detune: 5, spread: 0.6, filter: LOW12, cutoff: 1600, amount: 2, filterAttack: 0.001, filterDecay: 0.5, filterSustain: 0.1, ampAttack: 0.002, ampDecay: 1.8, ampSustain: 0.1, ampRelease: 0.3 },
    stab: { level1: 1, shape2: PULSE, level2: 0.8, coarse2: 7, fine2: 0, level3: 0.3, voices: 3, detune: 14, spread: 0.7, random: 1, filter: LOW24, cutoff: 1100, resonance: 0.3, amount: 2.5, filterDecay: 0.18, ampAttack: 0.001, ampDecay: 0.32, ampSustain: 0, ampRelease: 0.12 },
  },
  plucks: {
    pluck: { level1: 0.7, level2: 0.5, filter: LOW24, cutoff: 400, resonance: 0.15, amount: 4, tracking: 0.5, filterDecay: 0.3, ampDecay: 0.7, ampSustain: 0, ampRelease: 0.3 },
    marimba: { shape1: SINE, level1: 1, shape2: SINE, level2: 0.3, coarse2: 24, fine2: 0, filter: 0, ampAttack: 0.001, ampDecay: 0.6, ampSustain: 0, ampRelease: 0.3 },
    trance: { level1: 1, level2: 0.7, coarse2: 12, fine2: 0, voices: 5, detune: 18, spread: 0.9, random: 1, filter: LOW24, cutoff: 1300, amount: 3.5, filterDecay: 0.3, ampDecay: 0.7, ampSustain: 0, ampRelease: 0.35 },
    musicBox: { shape1: SINE, level1: 0.9, shape2: SINE, level2: 0.35, coarse2: 24, fine2: 3, shape3: SINE, level3: 0.12, coarse3: 36, filter: 0, ampAttack: 0.001, ampDecay: 1.6, ampSustain: 0, ampRelease: 0.9 },
    drip: { shape1: SINE, level1: 0.9, shape2: PULSE, width2: 0.2, level2: 0.25, coarse2: 12, filter: LOW24, cutoff: 500, resonance: 0.65, amount: 3, filterAttack: 0.001, filterDecay: 0.08, filterSustain: 0, ampAttack: 0.001, ampDecay: 0.3, ampSustain: 0, ampRelease: 0.2 },
  },
  // Lo que daba el chip de sonido de una consola de los ochenta: pulsos de tres anchos y un triángulo, a palo seco.
  chip: {
    chipThin: { shape1: PULSE, width1: 0.13, level1: 0.8, level2: 0, filter: 0, ampAttack: 0.001, ampDecay: 0.12, ampSustain: 0.7, ampRelease: 0.01, lfoPitch: 0.25, lfoRate: 6, lfoFade: 0.3 },
    chipSquare: { shape1: PULSE, width1: 0.5, level1: 0.7, level2: 0, filter: 0, ampAttack: 0.001, ampDecay: 0.1, ampSustain: 0.75, ampRelease: 0.01, output: -2 },
    chipShort: { shape1: PULSE, width1: 0.25, level1: 0.8, level2: 0, filter: 0, ampAttack: 0.001, ampDecay: 0.11, ampSustain: 0, ampRelease: 0.01, output: 3 },
    chipDuo: { shape1: PULSE, width1: 0.25, level1: 0.5, shape2: PULSE, width2: 0.25, level2: 0.4, coarse2: 0, fine2: 12, filter: 0, ampAttack: 0.001, ampDecay: 0.2, ampSustain: 0.8, ampRelease: 0.015, output: -1 },
    chipBass: { shape1: TRIANGLE, level1: 1, level2: 0, mono: MONO, filter: 0, ampAttack: 0.001, ampDecay: 0.05, ampSustain: 1, ampRelease: 0.01 },
    chipSlap: { shape1: PULSE, width1: 0.25, level1: 0.8, level2: 0, mono: MONO, filter: 0, ampAttack: 0.001, ampDecay: 0.18, ampSustain: 0.35, ampRelease: 0.01, pitchAmount: 12, pitchTime: 0.02, output: 1.5 },
    chipJump: { shape1: PULSE, width1: 0.5, level1: 0.7, level2: 0, mono: MONO, filter: 0, ampAttack: 0.001, ampDecay: 0.3, ampSustain: 0, ampRelease: 0.02, pitchAmount: -18, pitchTime: 0.25, output: 1.5 },
  },
  effects: {
    wind: { shape1: NOISE, level1: 1, shape2: NOISE, level2: 1, shape3: NOISE, level3: 1, filter: BAND, cutoff: 800, resonance: 0.35, ampAttack: 1.5, ampSustain: 1, ampRelease: 2, lfoRate: 0.15, lfoCutoff: 1.5 },
    riser: { shape1: NOISE, level1: 0.6, level2: 0.6, coarse2: 12, voices: 6, detune: 40, spread: 1, random: 1, filter: HIGH, cutoff: 80, resonance: 0.3, amount: 6, filterAttack: 4, filterSustain: 1, ampAttack: 3, ampSustain: 1, ampRelease: 0.4 },
    laser: { shape1: PULSE, level1: 0.7, level2: 0, mono: MONO, filter: LOW12, cutoff: 9000, ampDecay: 0.35, ampSustain: 0, ampRelease: 0.05, lfoShape: LFO_SAW, lfoRate: 2.5, lfoPitch: 24 },
    siren: { shape1: TRIANGLE, level1: 0.8, shape2: PULSE, level2: 0.2, fine2: 0, filter: LOW12, cutoff: 3000, ampRelease: 0.2, lfoShape: LFO_SQUARE, lfoRate: 1.2, lfoPitch: 3 },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;

/** Sus sonidos salen de los archivos del usuario. */
const MULTI_PRESETS = {} as const;
/** Los de un plugin van en su ventana. */
const PLUGIN_PRESETS = {} as const;

type KeysOf<T> = T extends unknown ? keyof T & string : never;
type ValuesOf<T> = T extends unknown ? T[keyof T] : never;
type Groups = { trio: typeof SYNTH_PRESETS; kick: typeof KICK_PRESETS; wave: typeof WAVE_PRESETS; guitar: typeof GUITAR_PRESETS; voice: typeof VOICE_PRESETS; multi: typeof MULTI_PRESETS; fm: typeof FM_PRESETS; drum: typeof DRUM_PRESETS; grain: typeof GRAIN_PRESETS; plugin: typeof PLUGIN_PRESETS };
export type SynthCategory = KeysOf<ValuesOf<Groups>>;
/** Con el instrumento delante: dos pueden tener uno que se llame igual. */
export type NamedPreset = { [Id in SynthId]: `${Id}.${KeysOf<ValuesOf<Groups[Id]>>}` }[SynthId];
/** Las familias de presets numerados. */
export type PresetFamily = KeysOf<ValuesOf<typeof MAKINA_PRESETS>>;
export type FamilyCategory = ValuesOf<ValuesOf<typeof MAKINA_PRESETS>>['category'];
export type SynthPresetName = NamedPreset | { [Id in keyof typeof MAKINA_PRESETS]: `${Id}.${keyof (typeof MAKINA_PRESETS)[Id] & string}${number}` }[keyof typeof MAKINA_PRESETS];

export interface SynthPreset { name: SynthPresetName; params: Readonly<Record<string, number>>; family?: PresetFamily; n?: number }
/** `of`, si es de una familia: lo que tiene, y `category` no está. */
export type SynthPresetGroup = { category: SynthCategory; of?: undefined; presets: SynthPreset[] } | { category?: undefined; of: FamilyCategory; presets: SynthPreset[] };

/** Los de un instrumento, en orden y por categorías. */
export const synthPresets = (id: SynthId): SynthPresetGroup[] => [
  ...(Object.entries({ trio: SYNTH_PRESETS, kick: KICK_PRESETS, wave: WAVE_PRESETS, guitar: GUITAR_PRESETS, voice: VOICE_PRESETS, multi: MULTI_PRESETS, fm: FM_PRESETS, drum: DRUM_PRESETS, grain: GRAIN_PRESETS, plugin: PLUGIN_PRESETS }[id]) as [SynthCategory, Record<string, Record<string, number>>][])
    .map(([category, all]) => ({
      category, presets: Object.entries(all).map(([name, params]) => ({ name: `${id}.${name}` as SynthPresetName, params })),
    })),
  ...Object.entries(MAKINA_PRESETS[id as keyof typeof MAKINA_PRESETS] ?? {}).map(([family, { category, presets }]: [string, { category: string; presets: readonly Readonly<Record<string, number>>[] }]) => ({
    of: category as FamilyCategory,
    presets: presets.map((params, i) => ({ name: `${id}.${family}${i + 1}` as SynthPresetName, params, family: family as PresetFamily, n: i + 1 })),
  })),
];

const find = (name: SynthPresetName) => synthPresets(name.split('.')[0] as SynthId).flatMap((g) => g.presets).find((p) => p.name === name);

/** Con qué se apunta en un canal que tiene ese. Va en los proyectos: no se cambia. */
export const markOf = (name: SynthPresetName): PresetMark =>
  ({ kind: `synth.${name.split('.')[0]}`, id: find(name)?.family ? name : `preset.${name}` });

/** Uno por su nombre completo, listo para un canal. */
export function synthPreset(name: SynthPresetName): SynthState {
  return createSynth(name.split('.')[0] as SynthId, find(name)?.params);
}
