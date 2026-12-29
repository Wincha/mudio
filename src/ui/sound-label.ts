import { EFFECTS, type EffectId } from '../core/effects.ts';
import type { SoundOf } from '../core/channel-file.ts';
import { SAMPLER } from '../core/sampler-preset.ts';
import { SYNTHS, type SynthId } from '../core/synth.ts';
import { isVisual } from '../core/visual.ts';
import { t } from '../i18n/index.ts';

/** Lo que es un sonido, para una persona: «Sample», «3 Osc», el nombre de su plugin… Nada si aquí no se conoce. */
export function soundLabel({ kind, plugin }: SoundOf): string | undefined {
  if (plugin) return plugin;
  if (kind === SAMPLER) return t('sample');
  if (kind === 'midi') return t('device');
  const [type, id] = kind.split('.');
  if (type === 'synth' && Object.hasOwn(SYNTHS, id)) return t(`synth.${id as Exclude<SynthId, 'plugin'>}`);
  if (type === 'effect' && Object.hasOwn(EFFECTS, id)) return t(`effect.${id as Exclude<EffectId, 'plugin'>}`);
  return type === 'visual' && isVisual(id) ? t(`visual.${id}`) : undefined;
}
