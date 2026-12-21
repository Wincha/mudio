import type { Pattern } from '../core/song.ts';
import { MASTER } from '../core/mixer.ts';
import { t } from '../i18n/index.ts';

/** El nombre que le puso el usuario o, si no, el automático. */
export const patternName = (p: Pick<Pattern, 'id' | 'name'>) => p.name || t('pattern.name', { n: p.id });
export const trackName = (track: number, name = '') => name || (track === MASTER ? t('master') : t('track', { n: track }));
