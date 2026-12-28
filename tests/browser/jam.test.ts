import { expect, test, type Page } from '@playwright/test';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';
import { reload, saved } from './stored.ts';

const win = (page: Page) => page.getByRole('dialog', { name: 'Lanzador' });
const pad = (page: Page, n: number) => win(page).locator('.jam-pad').and(page.locator(`[aria-label^="${n}:"]`));
const tool = (page: Page, name: string) => win(page).locator('.jam-tools').getByRole('button', { name, exact: true });
const choose = async (page: Page, name: string, value: string) => {
  await tool(page, name).click();
  await page.getByRole('menuitemcheckbox', { name: value, exact: true }).click();
};
const level = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

/** Dos patrones a 240: el bombo en los cuatro tiempos, y la caja. */
async function open(page: Page) {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  const step = (channel: number, n: number) => page.locator('.channel').nth(channel).getByRole('button', { name: `Paso ${n}`, exact: true });
  for (const n of [1, 5, 9, 13]) await step(0, n).click();
  await page.locator('#pattern-add').click();
  await step(3, 5).click();
  await page.locator('#open-jam').click();
  await expect(win(page)).toBeVisible();
}

test('los patrones suenan al pulsarlos y callan al volver a pulsar; con «Mantener», al soltar', async ({ page }) => {
  await open(page);
  await expect(pad(page, 1)).toContainText('Patrón 1');
  await expect(win(page).locator('.jam-pad.empty')).toHaveCount(14);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await pad(page, 1).click();
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await expect.poll(() => level(page)).toBeGreaterThan(-30);
  // Los dos a la vez: cada botón va por su cuenta.
  await pad(page, 2).click();
  await expect(pad(page, 2)).toHaveAttribute('data-state', 'playing');
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await pad(page, 1).click();
  await expect(pad(page, 1)).toHaveAttribute('data-state', '');
  await page.locator('#stop').click();

  await choose(page, 'Patrones', 'Mantener');
  await choose(page, 'Entran cada', 'Al momento');
  const box = (await pad(page, 1).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  // Resbalar fuera no lo suelta.
  await page.mouse.move(box.x + 20, box.y - 60);
  await page.waitForTimeout(150);
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await page.mouse.up();
  await expect(pad(page, 1)).toHaveAttribute('data-state', '');
  await page.locator('#stop').click();
});

test('las teclas del ordenador son los botones, y perder el foco las suelta', async ({ page }) => {
  await open(page);
  await choose(page, 'Patrones', 'Mantener');
  await page.keyboard.down('z');
  await page.keyboard.down('x');
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await expect(pad(page, 2)).toHaveAttribute('data-state', /playing|queued/);
  await page.keyboard.up('x');
  await expect(pad(page, 2)).toHaveAttribute('data-state', '');
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await expect(pad(page, 1)).toHaveAttribute('data-state', '');
  await page.keyboard.up('z');
});

test('lo que se toca con los sonidos se graba en un patrón que da vueltas, y se le quita una vuelta', async ({ page }) => {
  await open(page);
  await choose(page, 'La vuelta dura', '1 compás');
  await win(page).getByRole('button', { name: 'Grabar', exact: true }).click();
  // El patrón nuevo tiene su botón, y está sonando.
  await expect(pad(page, 3)).toContainText('Jam 1');
  await expect(pad(page, 3)).toHaveClass(/recording/);
  await win(page).getByRole('button', { name: 'B', exact: true }).click();
  await expect(pad(page, 1)).toContainText('Kick');
  await page.waitForTimeout(300);
  await pad(page, 4).click();
  const undo = win(page).getByRole('button', { name: 'Deshacer vuelta' });
  await expect(undo).toBeEnabled();
  await win(page).getByRole('button', { name: 'Grabar', exact: true }).click();
  // Sigue sonando al dejar de grabar.
  await win(page).getByRole('button', { name: 'A', exact: true }).click();
  // Lo que sonaba en el otro banco no se ve en este.
  await expect(pad(page, 4)).toHaveAttribute('data-state', '');
  await expect(pad(page, 3)).toHaveAttribute('data-state', 'playing');
  await page.locator('#stop').click();
  await page.locator('#pattern').click();
  await page.getByRole('menuitemcheckbox', { name: 'Jam 1' }).click();
  await expect(page.locator('.channel').nth(3).locator('.step[aria-pressed=true]')).toHaveCount(1);
  await undo.click();
  await expect(page.locator('.channel').nth(3).locator('.step[aria-pressed=true]')).toHaveCount(0);
});

test('los mandos que se mueven al grabar dan la vuelta con el patrón, y se quitan con ella', async ({ page }) => {
  await open(page);
  await choose(page, 'La vuelta dura', '1 compás');
  // Con el JAM a la vista, el botón de grabar de siempre graba una vuelta suya.
  await win(page).getByRole('button', { name: 'Grabar', exact: true }).click();
  await expect(pad(page, 3)).toHaveClass(/recording/);
  const volume = page.locator('.channel').first().getByRole('slider', { name: 'Volumen' });
  const before = (await volume.getAttribute('aria-valuenow'))!;
  await page.waitForTimeout(300);
  await volume.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown');
  const undo = win(page).getByRole('button', { name: 'Deshacer vuelta' });
  await expect(undo).toBeEnabled();
  await page.keyboard.press('Alt+R');
  await expect(pad(page, 3)).not.toHaveClass(/recording/);
  await expect(volume).toHaveAttribute('data-moves', '');
  await page.locator('#stop').click();
  // El valor fijo no cambia: lo lleva el patrón.
  await expect(volume).toHaveAttribute('aria-valuenow', before);
  await page.locator('#pattern').click();
  await page.getByRole('menuitemcheckbox', { name: 'Jam 1' }).click();
  await expect(volume).toHaveAttribute('data-moves', '');
  await undo.click();
  await expect(volume).not.toHaveAttribute('data-moves', '');
});

test('un patrón mantenido mientras se graba queda en la vuelta', async ({ page }) => {
  await open(page);
  await choose(page, 'La vuelta dura', '1 compás');
  await choose(page, 'Patrones', 'Mantener');
  await win(page).getByRole('button', { name: 'Grabar', exact: true }).click();
  await expect(pad(page, 3)).toHaveAttribute('data-state', 'playing');
  await page.keyboard.down('z');
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await page.waitForTimeout(1300);
  await page.keyboard.up('z');
  await expect(win(page).getByRole('button', { name: 'Deshacer vuelta' })).toBeEnabled();
  await page.locator('#stop').click();
  await page.locator('#pattern').click();
  await page.getByRole('menuitemcheckbox', { name: 'Jam 1' }).click();
  await expect(page.locator('.channel').first().locator('.step[aria-pressed=true]')).toHaveCount(4);
});

test('cada botón se ajusta a su manera, se guarda con el proyecto y se deshace', async ({ page }) => {
  await open(page);
  await win(page).getByRole('button', { name: 'Ajustar', exact: true }).click();
  await pad(page, 5).click();
  const panel = win(page).locator('.jam-edit');
  await expect(panel).toContainText('Botón A5');
  // Al ajustar, no suena.
  await expect(pad(page, 5)).not.toHaveAttribute('data-state', 'playing');
  await panel.getByRole('button', { name: 'Toca', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Snare', exact: true }).click();
  await expect(pad(page, 5)).toContainText('Snare');
  await panel.getByRole('button', { name: 'Al pulsar', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Mantener', exact: true }).click();
  await expect(pad(page, 5)).toHaveAttribute('aria-label', '5: Snare, Mantener');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-ajustar.png') });
  await saved(page);
  await page.keyboard.press('Control+z');
  await expect(pad(page, 5)).toHaveAttribute('aria-label', '5: Snare, Una vez');
  await page.keyboard.press('Control+y');
  await expect(pad(page, 5)).toHaveAttribute('aria-label', '5: Snare, Mantener');
  await saved(page);
  await reload(page);
  await page.locator('#open-jam').click();
  await expect(pad(page, 5)).toHaveAttribute('aria-label', '5: Snare, Mantener');
});

test('los pads MIDI pulsan y sueltan', async ({ page }) => {
  await page.addInitScript(`(${installFakeMidi.toString()})();window.fakeMidi.plug('Pads');`);
  await open(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  const settings = page.getByRole('dialog', { name: 'Configuración' });
  await settings.locator('.midi').getByRole('button', { name: 'Conectar' }).click();
  await expect(settings.locator('.midi-device')).toHaveText(['Pads']);
  await settings.getByRole('button', { name: 'Cerrar' }).click();
  await choose(page, 'Patrones', 'Mantener');
  const play = (status: number, value: number) => page.evaluate(([s, v]) => (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.play('Pads', s, 36, v), [status, value]);
  await play(0x99, 100);
  await expect(pad(page, 1)).toHaveAttribute('data-state', 'playing');
  await play(0x89, 0);
  await expect(pad(page, 1)).toHaveAttribute('data-state', '');
});

test('en un móvil cabe, de pie y de lado, y tiene su pestaña', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#tab-jam').click();
  await expect(page.locator('#tab-jam')).toHaveAttribute('aria-pressed', 'true');
  for (const [width, height] of [[320, 568], [390, 780], [700, 330]]) {
    await page.setViewportSize({ width, height });
    for (const editing of [false, true]) {
      if (editing) await win(page).getByRole('button', { name: 'Ajustar', exact: true }).click();
      expect(await win(page).evaluate((el) => [...el.querySelectorAll('*')].filter((e) => e.checkVisibility() && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1)).map((e) => `${e.tagName}.${e.className} ${e.textContent}`))).toEqual([]);
      if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', `-${width}${editing ? '-e' : ''}.png`) });
      if (editing) await win(page).getByRole('button', { name: 'Ajustar', exact: true }).click();
    }
    const size = (await pad(page, 1).boundingBox())!;
    expect(Math.min(size.width, size.height)).toBeGreaterThanOrEqual(44);
  }
});
