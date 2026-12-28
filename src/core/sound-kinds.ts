import { synthPresets, type FamilyCategory, type SynthCategory, type SynthPreset } from './synth-presets.ts';
import { playsSample, SYNTHS, type SynthId } from './synth.ts';

/** Lo que puede ser un sonido, sea cual sea el instrumento que lo hace. No se guarda: se puede cambiar. */
export const SOUND_KINDS = ['kicks', 'snares', 'claps', 'hats', 'cymbals', 'toms', 'percussion', 'basses', 'keys', 'guitars', 'plucks', 'bells', 'winds', 'leads', 'pads', 'voices', 'chip', 'effects'] as const;
export type SoundKind = (typeof SOUND_KINDS)[number];

/** Las categorías que no se llaman como su clase. */
const KIND_OF: Partial<Record<SynthCategory | FamilyCategory, SoundKind>> = {
  acid: 'basses', stabs: 'leads', hoovers: 'leads', acoustic: 'guitars', electric: 'guitars', plucked: 'plucks', choirs: 'voices',
};
/** De los de estos instrumentos, su categoría dice el estilo y no lo que son. */
const ALWAYS: Partial<Record<SynthId, SoundKind>> = { kick: 'kicks', voice: 'voices' };

/** Con qué notas se prueba y lo que duran. Los que no salen, con la nota base y un golpe. */
const TRY: Partial<Record<SoundKind, { notes: readonly number[]; seconds: number }>> = {
  basses: { notes: [36], seconds: 0.7 }, keys: { notes: [60, 64, 67], seconds: 1 }, guitars: { notes: [52, 59, 64], seconds: 1.4 },
  plucks: { notes: [60], seconds: 0.7 }, bells: { notes: [72], seconds: 1 }, winds: { notes: [67], seconds: 1.2 }, leads: { notes: [64], seconds: 0.8 },
  pads: { notes: [48, 60, 64, 67], seconds: 2.2 }, voices: { notes: [60], seconds: 1.4 }, effects: { notes: [60], seconds: 1.6 },
};

/** Unos presets de un instrumento. `of`, si son de una familia numerada: lo que tiene. */
export interface SoundGroup { synth: SynthId; of?: FamilyCategory; presets: readonly SynthPreset[]; notes: readonly number[]; seconds: number }

/** Los presets de fábrica que son eso: primero los que tienen nombre y después las familias, que son largas. */
export function soundsOf(kind: SoundKind): SoundGroup[] {
  const { notes, seconds } = TRY[kind] ?? { notes: [60], seconds: 0.4 };
  const all = (Object.keys(SYNTHS) as SynthId[]).filter((id) => !playsSample(id)).flatMap((synth) => synthPresets(synth)
    .filter(({ category, of }) => (ALWAYS[synth] ?? KIND_OF[(category ?? of)!] ?? category ?? of) === kind)
    .map(({ of, presets }): SoundGroup => ({ synth, of, presets, notes, seconds })));
  return [...all.filter((g) => !g.of), ...all.filter((g) => g.of)];
}
