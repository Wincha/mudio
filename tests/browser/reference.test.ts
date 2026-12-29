import { expect, test, type Page } from '@playwright/test';
import { sent, spyMail } from './mail.ts';

/** Un wav con un seno de esos segundos, para abrirlo de referencia. */
function wav(hz: number, amplitude: number, seconds: number): Buffer {
  const rate = 48000;
  const pcm = Buffer.alloc(rate * seconds * 2);
  for (let i = 0; i < rate * seconds; i++) pcm.writeInt16LE(Math.round(32767 * amplitude * Math.sin((2 * Math.PI * hz * i) / rate)), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
const open = async (page: Page) => {
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.keyboard.press('F9');
  await page.locator('.strip-name').first().click();
  await page.getByRole('button', { name: 'Comparar con otra canción…' }).click();
};

test('lo que no es de la canción solo suena si se pide, en su lugar y sin los efectos ni el volumen de Master', async ({ page }) => {
  await page.goto('/bench.html');
  const [own, aside] = await page.evaluate(() => Promise.all([false, true].map(async (on) => {
    const { Channel, createInstrument, createMaster, Mixer, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 24000, 48000);
    const master = await createMaster(ctx);
    const mixer = new Mixer(master);
    mixer.change(0, { volume: 0.5 });
    const tone = await Channel.create(ctx, '', synthSample(() => 0.8, 1), master);
    const other = await createInstrument(ctx, synthSample(() => 0.25, 1), {}, master);
    other.route(126);
    mixer.listenAside(on);
    tone.noteOn(60);
    other.noteOn(60);
    await new Promise((done) => setTimeout(done, 100));
    return (await ctx.startRendering()).getChannelData(0)[20000];
  })));
  expect(aside).toBeCloseTo(0.25, 3);
  expect(own).toBeGreaterThan(0);
  expect(own).toBeLessThan(0.15);
});

test('se abre una canción de referencia, se mide, suena en lugar de la propia y a su mismo volumen', async ({ page }) => {
  await page.goto('/');
  await spyMail(page);
  await page.locator('.channel .step').first().click();
  await open(page);
  const view = page.locator('.tab-reference');
  const other = view.getByRole('button', { name: 'La referencia' });
  await expect(other).toBeDisabled();
  await expect(view).toContainText('Haz sonar tu canción para medirla');
  const chooser = page.waitForEvent('filechooser');
  await page.evaluate(() => 0);
  await view.getByRole('button', { name: 'Abrir…' }).click();
  await (await chooser).setFiles({ name: 'acabada.wav', mimeType: 'audio/wav', buffer: wav(1000, 0.5, 4) });
  await expect(view).toContainText('acabada.wav');
  // Un seno de 1 kHz a −6 dB en los dos lados.
  await expect(view).toContainText(/la referencia: -6,\d LUFS/);
  await expect(other).toBeEnabled();

  await page.keyboard.press('Space');
  await expect(view).toContainText(/Tu canción: -\d+,\d LUFS/, { timeout: 10_000 });
  await expect(view).toContainText(/graves [+-]\d+,\d dB/);
  await sent(page);
  await other.click();
  await expect(other).toHaveAttribute('aria-pressed', 'true');
  const mail = await sent(page, 'aside', 'gains', 'note');
  expect(mail.filter((m) => m.type === 'aside')).toEqual([{ type: 'aside', mail: [1] }]);
  const [gain] = mail.find((m) => m.type === 'gains')!.mail;
  const lufs = Number(/Tu canción: (-\d+,\d)/.exec((await view.textContent())!)![1].replace(',', '.'));
  expect(20 * Math.log10(gain)).toBeCloseTo(lufs - Number(/referencia: (-\d+,\d)/.exec((await view.textContent())!)![1].replace(',', '.')), 0);
  // El cabezal anda, y se le puede decir por dónde ir.
  const slider = view.getByRole('slider', { name: 'Por dónde va la referencia' });
  await slider.click({ position: { x: 200, y: 20 } });
  await expect.poll(async () => (await sent(page, 'note')).length).toBeGreaterThan(0);
  // Cerrarla vuelve a la canción.
  await page.locator('.window', { has: view }).locator('.window-title > .window-button').last().click();
  await expect.poll(async () => (await sent(page, 'aside')).map((m) => m.mail[0])).toEqual([0]);
  // La que se abrió sigue ahí hasta que se recargue la página.
  await page.getByRole('button', { name: 'Comparar con otra canción…' }).click();
  await expect(view).toContainText('acabada.wav');
});

test('lo que no es una canción no se abre, y se dice', async ({ page }) => {
  await page.goto('/');
  await open(page);
  const view = page.locator('.tab-reference');
  const chooser = page.waitForEvent('filechooser');
  await page.evaluate(() => 0);
  await view.getByRole('slider').click();
  await (await chooser).setFiles({ name: 'roto.wav', mimeType: 'audio/wav', buffer: Buffer.from('nada') });
  await expect(page.locator('#hint')).toContainText('«roto.wav» no es una canción');
  await expect(view.getByRole('button', { name: 'La referencia' })).toBeDisabled();
});
