import type { Spec } from './effects.ts';

const flag = { min: 0, max: 1, reset: 0, step: 1 } as const;
const percent = { min: 0, max: 1, reset: 0, unit: 'percent', step: 0.01 } as const;
const bipolar = { ...percent, min: -1 } as const;

/**
 * Efectos que se calculan una vez sobre el sample: al tocar no gastan. Van en el orden que espera el
 * motor (`fx/sample.rs`), que no es el de aplicación. Los identificadores se guardan en los proyectos.
 */
export const SAMPLE_FX = [
  { id: 'dc', ...flag },
  { id: 'normalize', ...flag },
  { id: 'reverse', ...flag },
  { id: 'polarity', ...flag },
  { id: 'fadeStereo', ...flag },
  { id: 'swap', ...flag },
  // Parte del sample que dura cada fundido.
  { id: 'fadeIn', ...percent },
  { id: 'fadeOut', ...percent },
  // Por debajo de este nivel respecto al pico, el final sobra. En el mínimo, apagado.
  { id: 'trim', min: -96, max: -12, reset: -96, unit: 'decibels', step: 1 },
  { id: 'boost', min: 0, max: 24, reset: 0, unit: 'decibels', step: 0.1 },
  { id: 'clip', ...flag },
  { id: 'eq', min: -12, max: 12, reset: 0, unit: 'decibels', step: 0.1 },
  { id: 'ring', ...percent },
  { id: 'ringFreq', min: 20, max: 8000, reset: 200, unit: 'hertz', exp: true },
  { id: 'cut', min: 20, max: 20000, reset: 20000, unit: 'hertz', exp: true },
  { id: 'res', ...percent },
  { id: 'room', ...flag },
  { id: 'reverb', ...percent },
  { id: 'stereo', min: -0.02, max: 0.02, reset: 0, unit: 'seconds', step: 0.0001 },
  { id: 'pogo', ...bipolar },
] as const satisfies readonly Spec[];

export type SampleFxId = (typeof SAMPLE_FX)[number]['id'];
export type SampleFx = Record<SampleFxId, number>;
/** Los que por sí solos no hacen nada: ajustan a otro. */
const HELPERS: readonly SampleFxId[] = ['ringFreq', 'res', 'room'];

export const specOf = (id: SampleFxId): Spec => SAMPLE_FX.find((p) => p.id === id)!;
export const defaultSampleFx = (): SampleFx => Object.fromEntries(SAMPLE_FX.map((p) => [p.id, p.reset])) as SampleFx;
export const sameSampleFx = (a: SampleFx, b: SampleFx) => SAMPLE_FX.every(({ id }) => a[id] === b[id]);
/** Si algún efecto, o alguno de esos, cambia el sonido. */
export const changesSound = (fx: SampleFx, among?: readonly SampleFxId[]) =>
  SAMPLE_FX.some(({ id, reset }) => !HELPERS.includes(id) && fx[id] !== reset && (!among || among.includes(id)));

/** Los valores como los quiere el motor. La resonancia va de no realzar nada a un pico de unos 20 dB. */
export const toRender = (fx: SampleFx): number[] =>
  SAMPLE_FX.map(({ id }) => (id === 'res' ? Math.SQRT1_2 * (12 / Math.SQRT1_2) ** fx.res : fx[id]));

/** Lee unos efectos que pueden venir de cualquier sitio. */
export function readSampleFx(raw: unknown): SampleFx {
  const own = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(SAMPLE_FX.map((p: Spec) => {
    const x = own[p.id];
    const value = typeof x === 'number' && Number.isFinite(x) ? Math.min(p.max, Math.max(p.min, x)) : p.reset;
    return [p.id, p.unit ? value : Math.round(value)];
  })) as SampleFx;
}
