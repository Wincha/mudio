import type { ChannelState } from '../project-state.ts';
import { synthPresets, type SynthPresetName } from '../synth-presets.ts';
import type { SynthId } from '../synth.ts';

/** Qué sonido de aquí se parece más a cada uno de la lista General MIDI, y al revés. Puro. */

/**
 * Uno por cada familia de ocho: pianos, láminas, órganos, guitarras, bajos, cuerda, conjuntos, metales, lengüetas, flautas, solistas,
 * colchones, efectos, étnicos, percusión y ruidos.
 */
const FAMILIES: readonly SynthPresetName[] = [
  'trio.electric', 'wave.bells', 'trio.organ', 'guitar.steel', 'guitar.fingerBass', 'trio.strings', 'trio.strings', 'trio.supersaw',
  'trio.square', 'trio.soft', 'wave.syncLead', 'trio.clouds', 'wave.glass', 'guitar.koto', 'trio.marimba', 'trio.wind',
];
/** Los que se apartan de su familia. */
const PROGRAMS: Readonly<Record<number, SynthPresetName>> = {
  4: 'wave.tines', 5: 'wave.tines', 6: 'guitar.harp', 7: 'trio.marimba', 11: 'wave.tines', 12: 'trio.marimba', 13: 'trio.marimba', 15: 'guitar.mandolin',
  24: 'guitar.nylon', 26: 'guitar.jazz', 27: 'guitar.electric', 28: 'guitar.muted', 29: 'guitar.crunch', 30: 'guitar.rock', 31: 'guitar.lead',
  34: 'guitar.pickBass', 38: 'trio.sub', 39: 'wave.reese', 45: 'guitar.pizzicato', 46: 'guitar.harp', 52: 'voice.choir', 53: 'voice.pop', 54: 'voice.choir',
  80: 'trio.square', 81: 'wave.hyper', 105: 'guitar.banjo', 107: 'guitar.koto',
};
export const soundOf = (program: number): SynthPresetName => PROGRAMS[program] ?? FAMILIES[program >> 3];

/** Al revés: los que tienen el suyo claro. */
const OWN: Partial<Record<SynthPresetName, number>> = {
  'trio.brass': 62, 'trio.organ': 16, 'trio.electric': 4, 'trio.house': 0, 'trio.piano80': 2, 'trio.marimba': 12, 'trio.musicBox': 10, 'trio.strings': 48, 'trio.square': 80, 'trio.soft': 73,
  'wave.nylon': 24, 'wave.acoustic': 25, 'wave.clean': 27, 'wave.crunch': 29, 'wave.solo': 30, 'wave.choir': 52, 'wave.pwmStrings': 50, 'wave.drawbars': 16, 'wave.tines': 4, 'wave.bells': 14,
  'guitar.nylon': 24, 'guitar.lute': 24, 'guitar.jazz': 26, 'guitar.crunch': 29, 'guitar.rock': 30, 'guitar.metal': 30, 'guitar.grunge': 30, 'guitar.lead': 30, 'guitar.fingerBass': 33, 'guitar.pickBass': 34, 'guitar.muted': 28,
  'guitar.harp': 46, 'guitar.koto': 107, 'guitar.banjo': 105, 'guitar.pizzicato': 45, 'guitar.sitar': 104,
  'fm.clavinet': 7, 'fm.harpsichord': 6, 'fm.organ': 16, 'fm.jazzOrgan': 17, 'fm.musicBox': 10, 'fm.vibraphone': 11, 'fm.marimba': 12, 'fm.kalimba': 108,
  'fm.slap': 36, 'fm.brass': 61, 'fm.trumpet': 56, 'fm.flute': 73, 'fm.clarinet': 71,
};
/** Los demás, por la categoría en la que están. */
const CATEGORIES: Partial<Record<string, number>> = {
  basses: 38, leads: 81, pads: 89, keys: 4, plucks: 98, effects: 102, acoustic: 25, electric: 27, plucked: 46, voices: 53, choirs: 52, bells: 14, winds: 73, guitars: 27, acid: 38, stabs: 62, hoovers: 81,
};
const OTHERWISE: Readonly<Record<SynthId, number>> = { trio: 81, wave: 81, guitar: 25, voice: 52, multi: 0, fm: 5, kick: 0, drum: 0, grain: 89, plugin: 81 };

/** El sonido General MIDI de un canal: el que traía de su archivo, si sigue con el mismo preset; el de su equipo, o el que más se parezca. */
export function programOf({ synth, preset, midi }: Pick<ChannelState, 'synth' | 'preset' | 'midi'>): number {
  if (midi) return midi.program ?? 0;
  if (!synth) return 0;
  if (preset?.kind !== `synth.${synth.id}`) return OTHERWISE[synth.id];
  if (preset.program !== undefined) return preset.program;
  const name = preset.id.replace(/^preset\./, '') as SynthPresetName;
  const group = synthPresets(synth.id).find((g) => g.presets.some((p) => p.name === name));
  return OWN[name] ?? CATEGORIES[group?.category ?? group?.of ?? ''] ?? OTHERWISE[synth.id];
}
