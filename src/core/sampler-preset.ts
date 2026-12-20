import { number } from './effects.ts';
import { DEFAULTS, type SamplerParams } from './instrument.ts';
import type { Values } from './presets.ts';
import { readSampleFx, type SampleFx } from './sample-fx.ts';
import type { Envelope } from './types.ts';

/** De qué son los presets de un canal de sample. Se guarda en el entorno y en los archivos. */
export const SAMPLER = 'sampler';

/** Los ajustes de sonido de un canal de sample, en números. Lo que depende de cada sample, como su recorte, no está. */
export const samplerValues = (fx: SampleFx, { envelopeOn, envelope }: SamplerParams): Values => Object.fromEntries([
  ['envelopeOn', Number(envelopeOn)],
  ...Object.entries(envelope).map(([id, value]) => [`envelope.${id}`, value]),
  ...Object.entries(fx).map(([id, value]) => [`fx.${id}`, value]),
]);

/** Al revés. Lo que falta o no vale queda como de fábrica. */
export function readSamplerValues(values: Values): { fx: SampleFx; params: Pick<SamplerParams, 'envelopeOn' | 'envelope'> } {
  const fx = Object.fromEntries(Object.entries(values).flatMap(([id, v]) => (id.startsWith('fx.') ? [[id.slice(3), v]] : [])));
  const envelope = Object.fromEntries(Object.entries(DEFAULTS.envelope).map(([id, reset]) =>
    [id, number(values[`envelope.${id}`], 0, id === 'sustain' ? 1 : 60, reset)])) as unknown as Envelope;
  return { fx: readSampleFx(fx), params: { envelopeOn: values.envelopeOn === 1, envelope } };
}
