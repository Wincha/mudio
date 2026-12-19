import type { Pattern } from '../core/song.ts';
import { t } from '../i18n/index.ts';

/** El nombre que le puso el usuario o, si no, el automático. */
export const patternName = (p: Pattern) => p.name || t('pattern.name', { n: p.id });
