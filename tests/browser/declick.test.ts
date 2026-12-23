import { expect, test, type Page } from '@playwright/test';
import { reload } from './stored.ts';
import type { DeclickMode } from '../../src/core/instrument.ts';

/** Una nota de un sample constante a 0,5 recortado a los 50 ms. El nivel a esos milisegundos de la nota. */
const levels = (page: Page, declick: DeclickMode, at: number[]) =>
  page.evaluate(async ({ declick, at }) => {
    const { Channel, createMaster, synthSample, Transport } = window.studio;
    const ctx = new OfflineAudioContext(2, 38400, 48000);
    const master = await createMaster(ctx);
    const transport = new Transport(ctx, 150);
    const c = await Channel.create(ctx, '', synthSample(() => 0.5, 1), master);
    c.volume = 1;
    c.setParams({ end: 0.05, declick });
    c.setStep(0, true);
    transport.play();
    c.follow(transport.segment);
    await c.flush();
    const x = (await ctx.startRendering()).getChannelData(0);
    const start = Math.round(transport.segment!.time * 48000);
    return at.map((ms) => x[start + ms * 48]);
  }, { declick, at });

const near = (got: number[], want: number[]) => got.forEach((x, i) => expect(x, `${i}: ${got.join(', ')}`).toBeCloseTo(want[i], 1));

test('cada modo suaviza la entrada y la salida a su manera, y sangrando sigue tras el fin', async ({ page }) => {
  await page.goto('/bench.html');
  const at = [0, 10, 30, 45, 49, 51, 60, 71];
  // De fábrica, el golpe entero y el final fundido antes del fin.
  near(await levels(page, 'out', at), [0.5, 0.5, 0.5, 0.25, 0.01, 0, 0, 0]);
  near(await levels(page, 'transient', [0, 1, 45, 51]), [0, 0.5, 0.25, 0]);
  // Genérico: 20 ms para entrar y 20 para salir, después del fin.
  near(await levels(page, 'generic', at), [0, 0.25, 0.5, 0.5, 0.5, 0.5, 0.25, 0]);
  near(await levels(page, 'transientBleed', [0, 1, 49, 60, 71]), [0, 0.5, 0.5, 0.25, 0]);
});

const open = async (page: Page, channel: number) => {
  const name = page.locator('.channel').nth(channel).locator('.name');
  const title = await name.textContent();
  await name.click();
  return page.getByRole('dialog', { name: title!, exact: true });
};

test('se elige en el panel del archivo y se guarda', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  const select = (await open(page, 1)).getByRole('button', { name: 'Antichasquido' });
  await expect(select).toHaveText('Solo al final');
  await select.click();
  await page.getByRole('menu').getByText('Suave', { exact: true }).click();
  await expect(select).toHaveText('Suave');
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await expect(page.locator('.channel')).toHaveCount(4);
  await expect((await open(page, 1)).getByRole('button', { name: 'Antichasquido' })).toHaveText('Suave');
});

for (const [width, height] of [[320, 700], [700, 330], [568, 320]]) {
  test(`cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    const select = (await open(page, 0)).getByRole('button', { name: 'Antichasquido' });
    await select.scrollIntoViewIfNeeded();
    const box = (await select.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  });
}
