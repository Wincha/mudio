import { readEnvelope } from './envelope.ts';
import { DEFAULTS, mergeParams, type SamplerParams } from './instrument.ts';
import type { Values } from './presets.ts';
import { readSampleFx, type SampleFx } from './sample-fx.ts';
import { readShape } from './sampler-shape.ts';

/** De qué son los presets de un canal de sample. Se guarda en el entorno y en los archivos. */
export const SAMPLER = 'sampler';

/** Los ajustes de sonido de un canal de sample, en números. Lo que depende de cada sample, como su recorte, no está. */
export const samplerValues = (fx: SampleFx, { envelopeOn, envelope, shape }: SamplerParams): Values => Object.fromEntries([
  ['envelopeOn', Number(envelopeOn)],
  ...Object.entries(envelope).map(([id, value]) => [`envelope.${id}`, value]),
  ...Object.entries(shape).map(([id, value]) => [`shape.${id}`, value]),
  ...Object.entries(fx).map(([id, value]) => [`fx.${id}`, value]),
]);

/** Al revés. Lo que falta o no vale queda como de fábrica. */
export function readSamplerValues(values: Values): { fx: SampleFx; params: Pick<SamplerParams, 'envelopeOn' | 'envelope' | 'shape'> } {
  const of = (prefix: string) => Object.fromEntries(Object.entries(values).flatMap(([id, v]) => (id.startsWith(prefix) ? [[id.slice(prefix.length), v]] : [])));
  return { fx: readSampleFx(of('fx.')), params: { envelopeOn: values.envelopeOn === 1, envelope: readEnvelope(of('envelope.'), DEFAULTS.envelope), shape: readShape(of('shape.')) } };
}

/** Con todos los ajustes de ahora, aunque se guardara cuando había menos. */
export function completeSamplerValues(values: Values): Values {
  const { fx, params } = readSamplerValues(values);
  return samplerValues(fx, mergeParams(DEFAULTS, params));
}
