import { expect, test } from 'vitest';
import { accept, AGREEMENT_VERSION, isCurrent, readAgreement } from '../../src/core/agreement.ts';

test('la aceptación guarda la versión, la fecha y el idioma en que se leyó', () => {
  const a = accept('eu', new Date(Date.UTC(2026, 11, 19, 10, 30)));
  expect(a).toEqual({ version: AGREEMENT_VERSION, date: '2026-12-19T10:30:00.000Z', language: 'eu' });
  expect(isCurrent(a)).toBe(true);
  expect(readAgreement(JSON.parse(JSON.stringify(a)))).toEqual(a);
});

test('sin aceptar, o con un acuerdo de otra versión, hay que preguntar', () => {
  expect(isCurrent(undefined)).toBe(false);
  expect(isCurrent({ ...accept('es'), version: AGREEMENT_VERSION - 1 })).toBe(false);
});

test.each([undefined, null, 'sí', {}, { version: 1 }, { version: 1, date: 'ayer', language: 'es' }, { version: '1', date: '2026-12-19T10:30:00.000Z', language: 'es' }])(
  'una aceptación mal escrita no cuenta: %j', (raw) => expect(readAgreement(raw)).toBeUndefined());
