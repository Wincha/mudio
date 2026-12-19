import { expect, test } from 'vitest';
import { es, type Key } from '../../src/i18n/es.ts';
import { LANGUAGES, loadMessages, pickLanguage, t, type Language } from '../../src/i18n/index.ts';

const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map(String).sort();

test.each(Object.keys(LANGUAGES) as Language[])('%s tiene todos los textos, con los mismos huecos', async (code) => {
  const messages = await loadMessages(code);
  expect(Object.keys(messages)).toEqual(Object.keys(es));
  for (const key of Object.keys(es) as Key[]) {
    expect(messages[key].trim(), key).not.toBe('');
    expect(holes(messages[key]), key).toEqual(holes(es[key]));
  }
});

test('rellena los huecos', () => {
  expect(t('steps.tip', { from: 1, to: 16, n: 512 })).toBe('Pasos 1 a 16 de 512. Arrastra para ver más');
  // Un nombre del usuario con llaves o con `$` no se vuelve a interpretar.
  expect(t('channel.remove', { name: '{name} $&' })).toBe('¿Eliminar «{name} $&» y sus pasos?');
});

test('elige el primer idioma del usuario que haya; si no, inglés', () => {
  expect(pickLanguage(['de-DE', 'gl', 'es'])).toBe('gl');
  expect(pickLanguage(['zh-TW'])).toBe('zh');
  expect(pickLanguage(['PT-br'])).toBe('pt');
  expect(pickLanguage(['de', 'constructor'])).toBe('en');
  expect(pickLanguage([])).toBe('en');
});
