import { expect, test } from '@playwright/test';

test('lo que el servidor contesta que no ha cambiado también lleva el aislamiento', async ({ request }) => {
  const first = await request.get('/bench.html');
  const again = await request.get('/bench.html', { headers: { 'if-none-match': first.headers().etag } });
  expect([first.status(), again.status()]).toEqual([200, 304]);
  // Safari lo mira ahí: sin él, el segundo trabajador que se crea con el mismo archivo no arranca.
  for (const response of [first, again]) expect(response.headers()).toMatchObject({ 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-opener-policy': 'same-origin' });
});
