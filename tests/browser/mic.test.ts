import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

// Con un micro de pega que da un La de 440 Hz.
test.skip(({ browserName }) => browserName !== 'chromium', 'El micro de pega con un archivo es de Chromium');
test.use({
  launchOptions: {
    args: [
      '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve('tests/fixtures/sine.wav')}`,
    ],
  },
});

test('el afinador escucha el micro, y su La es el del tono general', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Afinador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Afinador', exact: true });
  const note = win.locator('.tuner-note');
  await expect(note).toHaveText('—');
  await win.getByRole('button', { name: 'Micro' }).click();
  await expect(note).toHaveText('A5');
  await expect(win.locator('.tuner')).toHaveClass(/in-tune/);
  await expect(win.locator('.tuner-status')).toBeHidden();
  const a4 = win.getByRole('slider', { name: 'Afinación' });
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  // A 441 Hz, el tono general sube 4 centésimas y el mismo La queda 4 por debajo.
  await a4.press('ArrowUp');
  await expect(a4).toHaveAttribute('aria-valuenow', '441');
  const pitch = page.getByRole('slider', { name: 'Tono general' });
  await expect(pitch).toHaveAttribute('aria-valuenow', '4');
  await expect(win.locator('.tuner-reading')).toHaveText(/^440\.\d Hz · −4 ct$/);
  await expect(note).toHaveText('A5');
  // Y al revés: el tono general a cero (doble clic) devuelve el La a 440.
  await pitch.dblclick();
  await expect(a4).toHaveAttribute('aria-valuenow', '440');
  await expect(win.locator('.tuner-reading')).toHaveText(/^440\.\d Hz · ±0 ct$/);
  // Al soltar el micro vuelve a mirar la pista, que no suena.
  await win.getByRole('button', { name: 'Micro' }).click();
  await expect(note).toHaveText('—', { timeout: 10_000 });
});

test('una pista con entrada suena con el micro y sus efectos, y sin ninguna que lo escuche se cierra', async ({ page }) => {
  // Para saber si el micro sigue abierto.
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const streams: MediaStream[] = [];
    Object.assign(window, { streams });
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      streams.push(stream);
      return stream;
    };
  });
  const live = () => page.evaluate(() => (window as unknown as { streams: MediaStream[] }).streams
    .flatMap((s) => s.getTracks()).filter((track) => track.readyState === 'live').length);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').nth(1).locator('.strip-name').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Afinador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Afinador', exact: true });
  const note = win.locator('.tuner-note');
  await expect(note).toHaveText('—');
  expect(await live()).toBe(0);
  const input = page.getByRole('button', { name: 'Entrada' });
  await input.click();
  await page.getByRole('menuitemcheckbox', { name: 'Estéreo' }).click();
  await expect(input).toHaveText('Estéreo');
  // Lo oye el afinador de la pista, sin su botón de micro.
  await expect(note).toHaveText('A5');
  await expect(win.getByRole('button', { name: 'Micro' })).toHaveAttribute('aria-pressed', 'false');
  expect(await live()).toBeGreaterThan(0);
  await input.click();
  await page.getByRole('menuitemcheckbox', { name: 'Ninguna' }).click();
  await expect(note).toHaveText('—', { timeout: 10_000 });
  await expect.poll(live).toBe(0);
});

test('si el micro no se puede conectar, se suelta y se dice', async ({ page }) => {
  await page.addInitScript(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (options) => {
      const stream = await open(options);
      (window as unknown as { given: MediaStream }).given = stream;
      return stream;
    };
    AudioContext.prototype.createMediaStreamSource = () => { throw new DOMException('', 'NotSupportedError'); };
  });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-mixer').click();
  await page.locator('.slot.empty .slot-name').first().click();
  await page.getByRole('menu').getByText('Afinador', { exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Afinador', exact: true });
  await win.getByRole('button', { name: 'Micro' }).click();
  await expect(win.locator('.tuner-status')).toContainText('Sin micro');
  expect(await page.evaluate(() => (window as unknown as { given: MediaStream }).given.getTracks().map((x) => x.readyState))).toEqual(['ended']);
});

test('lo que alcanza una voz se mide cantando', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: '3 Osc', exact: true }).click();
  await page.getByRole('dialog', { name: '3 Osc' }).getByRole('button', { name: 'Cerrar' }).click();
  await page.locator('.channel').nth(4).locator('.step').first().click();
  // Quien canta: un La de 220 y, un segundo después, uno de 440.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const voice = new OscillatorNode(ctx, { frequency: 220 });
      voice.frequency.setValueAtTime(440, ctx.currentTime + 1.5);
      const out = ctx.createMediaStreamDestination();
      voice.connect(out);
      voice.start();
      return out.stream;
    };
  });
  await page.locator('#open-roll').click();
  await page.getByRole('dialog', { name: 'Piano roll' }).getByRole('button', { name: 'Herramientas' }).click();
  await page.getByRole('menuitem', { name: 'Transportar la canción…' }).click();
  const box = page.getByRole('dialog', { name: 'Transportar la canción' });
  await box.getByRole('button', { name: 'Buscar el tono de tu voz' }).click();
  const sing = box.getByRole('button', { name: 'Medir cantando' });
  await sing.click();
  await expect(sing).toHaveAttribute('aria-pressed', 'true');
  await expect(box.getByRole('slider', { name: 'Tu más grave' })).toHaveAttribute('aria-valuetext', 'A4');
  await expect(box.getByRole('slider', { name: 'Tu más aguda' })).toHaveAttribute('aria-valuetext', 'A5');
  await sing.click();
  await expect(sing).toHaveAttribute('aria-pressed', 'false');
  await expect(box.locator('.transpose-voice p')).toHaveText('La melodía va de C5 a C5. Te va mejor en su tono.');
});
