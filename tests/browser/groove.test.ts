import { expect, test, type Page } from '@playwright/test';
import { saved } from './stored.ts';

const open = async (page: Page) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
};
const roll = (page: Page) => page.locator('.roll');
const starts = (page: Page) => page.locator('.roll .note').evaluateAll((all) => all.map((n) => Number((n as HTMLElement).dataset.start)).sort((a, b) => a - b));

test('groove y humanizar: se ve al momento, cancelar lo deja como estaba y aceptar es un solo paso', async ({ page }) => {
  await open(page);
  for (const i of [0, 1, 4, 5]) await page.locator('.channel').first().locator('.step').nth(i).click();
  await page.locator('#open-roll').click();
  const tools = async () => {
    await roll(page).getByRole('button', { name: 'Herramientas' }).click();
    await page.getByRole('menuitem', { name: 'Groove y humanizar…' }).click();
  };
  await tools();
  const win = page.getByRole('dialog', { name: 'Groove y humanizar' });
  await win.getByRole('group', { name: 'Groove' }).getByRole('button', { name: 'Groove' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Swing de semicorcheas' }).click();
  await expect.poll(async () => (await starts(page))[1]).toBeGreaterThan(1.05);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await win.getByRole('button', { name: 'Cancelar' }).click();
  await expect.poll(() => starts(page)).toEqual([0, 1, 4, 5]);
  await tools();
  await win.getByRole('slider', { name: 'Tiempo' }).press('ArrowUp');
  await win.getByRole('button', { name: 'Aceptar' }).click();
  await expect(win).toHaveCount(0);
  expect(await starts(page)).not.toEqual([0, 1, 4, 5]);
  await page.locator('#undo').click();
  await expect.poll(() => starts(page)).toEqual([0, 1, 4, 5]);
});

test('paso a paso: un acorde, un silencio y una nota, y borrar lo último', async ({ page }) => {
  await open(page);
  await page.locator('#open-roll').click();
  await roll(page).getByRole('button', { name: 'Escribir paso a paso' }).click();
  await expect(roll(page).locator('.entry-cursor')).toBeVisible();
  // El teclado del ordenador: Do y Mi a la vez.
  await page.keyboard.down('z');
  await page.keyboard.down('c');
  await page.keyboard.up('z');
  await expect(roll(page).locator('.entry-cursor')).toHaveAttribute('style', /--start: 0;/);
  await page.keyboard.up('c');
  await expect(roll(page).locator('.entry-cursor')).toHaveAttribute('style', /--start: 1;/);
  await roll(page).locator('.lanes').focus();
  await roll(page).locator('.lanes').press('ArrowRight');
  await page.keyboard.press('b');
  await expect.poll(() => starts(page)).toEqual([0, 0, 2]);
  await roll(page).locator('.lanes').press('Backspace');
  await expect.poll(() => starts(page)).toEqual([0, 0]);
  await expect(roll(page).locator('.entry-cursor')).toHaveAttribute('style', /--start: 2;/);
  await roll(page).locator('.lanes').press('Escape');
  await expect(roll(page).locator('.entry-cursor')).toBeHidden();
  await page.keyboard.press('z');
  expect(await starts(page)).toEqual([0, 0]);
});

test('el tempo, a golpes: con una tecla, y se puede cancelar', async ({ page }) => {
  await open(page);
  await page.locator('.tempo').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Marcar el tempo a golpes…' }).click();
  const win = page.getByRole('dialog', { name: 'Marcar el tempo' });
  const pad = win.getByRole('button', { name: 'Marcar el tempo' });
  await expect(pad).toBeFocused();
  // Las horas de los golpes, puestas a mano: 90 pulsos por minuto.
  await pad.evaluate((el) => {
    for (let i = 0; i < 6; i++) {
      const e = new KeyboardEvent('keydown', { key: 'x', bubbles: true });
      Object.defineProperty(e, 'timeStamp', { value: 1000 + (i * 60000) / 90 });
      el.dispatchEvent(e);
    }
  });
  await expect(pad).toContainText('90 BPM');
  await expect(page.locator('#bpm')).toHaveValue('90');
  await win.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.locator('#bpm')).toHaveValue('130');
});

/** Suelta un sonido con un golpe en cada tiempo, tras `lead` segundos callado, y abre la medida de su tempo. */
async function measure(page: Page, bpm: number, seconds: number, lead = 0): Promise<void> {
  // Lo hace la propia página: pasárselo costaría más que todo lo demás.
  await page.locator('#workspace').evaluate((el, [bpm, seconds, lead]) => {
    const rate = 22050;
    const frames = Math.round(rate * seconds);
    const view = new DataView(new ArrayBuffer(44 + frames * 2));
    const text = (at: number, all: string) => [...all].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + frames * 2, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, frames * 2, true);
    for (let i = 0; i < frames; i++) {
      const t = (i / rate - lead) % (60 / bpm);
      view.setInt16(44 + i * 2, Math.round((t < 0 ? 0 : 20000) * Math.exp(-t * 25) * Math.sin(2 * Math.PI * 90 * t)), true);
    }
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([view.buffer], 'bucle.wav'));
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  }, [bpm, seconds, lead]);
  await expect(page.locator('.channel')).toHaveCount(5);
  await page.locator('.channel').nth(4).locator('.name').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Medir el tempo…' }).click();
}

test('el tempo de un sample se mide y se lleva a la canción', async ({ page }) => {
  await open(page);
  await measure(page, 96, 5);
  await expect(page.getByRole('menu')).toContainText('bucle: 96 BPM');
  await page.getByRole('menuitem', { name: '96 BPM' }).first().click();
  await expect(page.locator('#bpm')).toHaveValue('96');
  await saved(page);
});

test('una base ajena pone su tempo con decimales, y su primer golpe cae en el compás', async ({ page }) => {
  await open(page);
  await measure(page, 92.5, 65, 0.73);
  await page.getByRole('group', { name: 'La canción, a su tempo, y el primer golpe en un compás' }).getByRole('menuitem', { name: '92,5 BPM' }).click();
  await expect(page.locator('#bpm')).toHaveValue('92.5');
  await expect(page.locator('#hint')).toContainText('Quitados 0.73 s');
  await page.keyboard.press('Control+z');
  await expect(page.locator('#bpm')).toHaveValue('130');
});
