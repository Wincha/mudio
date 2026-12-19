import { isLanguage, type Language } from '../i18n/index.ts';

/** Hay que subirla al cambiar lo que dice el acuerdo: se vuelve a preguntar a todo el mundo. */
export const AGREEMENT_VERSION = 1;

/** Constancia de que se aceptó el acuerdo de uso. No dice quién: va en archivos que se comparten. */
export interface Agreement {
  version: number;
  /** En ISO 8601, hora universal. */
  date: string;
  /** Idioma en que se leyó. */
  language: Language;
}

export const accept = (language: Language, now = new Date()): Agreement =>
  ({ version: AGREEMENT_VERSION, date: now.toISOString(), language });

export const isCurrent = (agreement: Agreement | undefined): agreement is Agreement => agreement?.version === AGREEMENT_VERSION;

/** De un archivo o de la base de datos. Nada si no está o está mal escrita. */
export function readAgreement(raw: unknown): Agreement | undefined {
  const { version, date, language } = (raw ?? {}) as Record<keyof Agreement, unknown>;
  return Number.isSafeInteger(version) && typeof date === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(date)
    && typeof language === 'string' && isLanguage(language) ? { version: version as number, date, language } : undefined;
}
