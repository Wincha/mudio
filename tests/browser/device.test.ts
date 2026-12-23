import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';
import { reload } from './stored.ts';

type Got = { name: string; data: number[]; time: number };
const box = (page: Page) => page.locator('.box.midi');
const win = (page: Page) => page.getByRole('dialog', { name: 'Equipo MIDI' });
/** Lo que ha recibido el equipo desde la última vez. */
const received = (page: Page): Promise<Got[]> => page.evaluate(() => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.received.splice(0));
const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });

async function open(page: Page, connect = true) {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Sinte');window.fakeMidi.plug('Caja');`);
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  if (connect) {
    await page.locator('#settings').click();
    await box(page).getByRole('button', { name: 'Conectar' }).click();
    await expect(page.locator('.midi-device')).toHaveCount(2);
    await settings(page).getByRole('button', { name: 'Cerrar' }).click();
  }
  await page.locator('#add').click();
  await page.getByRole('menuitem', { name: 'Equipo MIDI', exact: true }).click();
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel').nth(4).getByRole('button', { name: 'Equipo MIDI', exact: true }).click();
  await expect(win(page)).toBeVisible();
}
const output = (page: Page) => win(page).getByRole('button', { name: 'Salida' });
const number = (page: Page, name: string) => win(page).getByRole('slider', { name, exact: true });

test('un canal toca un equipo externo: pasos a su hora, teclado, sonido, y se guarda', async ({ page }) => {
  await open(page);
  await expect(output(page)).toHaveText('Sinte');
  await output(page).click();
  await page.getByRole('menuitemcheckbox', { name: 'Caja' }).click();
  await expect(output(page)).toHaveText('Caja');
  await number(page, 'Canal MIDI').focus();
  await page.keyboard.press('ArrowUp');
  await number(page, 'Programa').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect((await received(page)).filter(({ data }) => data[0] === 0xc1).at(-1)).toMatchObject({ name: 'Caja', data: [0xc1, 1] });

  // Cuatro pasos, uno por negra.
  const row = page.locator('.channel').nth(4);
  await win(page).getByRole('button', { name: 'Cerrar' }).click();
  for (const step of [0, 4, 8, 12]) await row.locator('.step').nth(step).click();
  await received(page);
  await page.locator('#bpm').fill('150');
  await page.locator('#bpm').press('Enter');
  await page.locator('#play').click();
  await page.waitForTimeout(1500);
  await page.locator('#play').click();
  await page.waitForTimeout(200);
  const got = (await received(page)).filter(({ name }) => name === 'Caja');
  const on = got.filter(({ data }) => data[0] === 0x91);
  expect(on.length).toBeGreaterThanOrEqual(3);
  for (let i = 1; i < on.length; i++) expect(Math.abs(on[i].time - on[i - 1].time - 400)).toBeLessThan(15);
  expect(got.filter(({ data }) => data[0] === 0x81)).toHaveLength(on.length);

  // Con el teclado de la ventana se toca al momento, y el volumen también le llega.
  await row.getByRole('button', { name: 'Equipo MIDI', exact: true }).click();
  await win(page).locator('.piano [data-note]').first().scrollIntoViewIfNeeded();
  const key = (await win(page).locator('.piano').boundingBox())!;
  await page.mouse.move(key.x + key.width / 2, key.y + key.height * 0.8);
  await page.mouse.down();
  await expect.poll(async () => (await received(page)).map(({ data }) => data[0])).toContain(0x91);
  await page.mouse.up();
  await expect.poll(async () => (await received(page)).map(({ data }) => data[0])).toContain(0x81);
  await row.getByRole('slider', { name: 'Volumen' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect.poll(async () => (await received(page)).map(({ data }) => data.slice(0, 2))).toContainEqual([0xb1, 7]);

  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await reload(page);
  await row.getByRole('button', { name: 'Equipo MIDI', exact: true }).click();
  await expect(output(page)).toHaveText('Caja');
  await expect(number(page, 'Canal MIDI')).toHaveAttribute('aria-valuenow', '2');
  // Desenchufado se queda el nombre, y al volver sigue donde estaba.
  await page.evaluate(() => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.unplug('Caja'));
  await expect(output(page)).toHaveText('Caja (sin conectar)');
  await page.evaluate(() => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.plug('Caja'));
  await expect(output(page)).toHaveText('Caja');
  await expect.poll(async () => (await received(page)).map(({ name, data }) => [name, ...data])).toContainEqual(['Caja', 0xc1, 1]);
});

test('sin equipos conectados, la ventana lleva a conectarlos; y el tempo se manda si se elige', async ({ page }) => {
  await open(page, false);
  await expect(output(page)).toHaveText('Ninguna');
  await output(page).click();
  await page.getByRole('menuitem', { name: 'Conectar equipos…' }).click();
  await expect(box(page)).toBeInViewport();
  await box(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('.midi-device')).toHaveCount(2);
  const clock = box(page).getByLabel('Mandar el tempo a los equipos, para que vayan a la vez');
  await expect(clock).not.toBeChecked();
  await clock.check();
  await settings(page).getByRole('button', { name: 'Cerrar' }).click();
  await received(page);
  await page.locator('#play').click();
  await page.waitForTimeout(800);
  await page.locator('#play').click();
  const codes = (await received(page)).filter(({ name }) => name === 'Sinte').map(({ data }) => data[0]);
  expect(codes[0]).toBe(0xfa);
  expect(codes.at(-1)).toBe(0xfc);
  expect(codes.filter((c) => c === 0xf8).length).toBeGreaterThan(20);
});

for (const [width, height] of [[320, 700], [700, 330]]) {
  test(`la ventana cabe en ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, false);
    for (const control of [output(page), number(page, 'Canal MIDI'), number(page, 'Programa'), number(page, 'Retraso de las notas'), number(page, 'Duración máxima de las notas'), win(page).locator('.piano')]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 0.2 });
    }
    const { x, width: w } = (await number(page, 'Programa').boundingBox())!;
    expect(x + w).toBeLessThanOrEqual(width);
    expect(await win(page).locator('.device-row').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  });
}
