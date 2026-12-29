import { expect, test, type Page } from '@playwright/test';

const win = (page: Page) => page.getByRole('dialog', { name: 'Información del proyecto' });
async function openInfo(page: Page) {
  await page.locator('.file-bar').getByRole('button', { name: 'Información del proyecto…' }).click();
  await expect(win(page)).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel')).toHaveCount(4);
  await page.locator('#open-browser').click();
});

test('la información del proyecto se edita desde los archivos, se deshace y se guarda con el proyecto', async ({ page }) => {
  await openInfo(page);
  // Todo vacío: es opcional.
  for (const field of ['Título', 'Autor', 'Género', 'Comentarios', 'Enlace']) await expect(win(page).getByLabel(field)).toHaveValue('');
  await expect(win(page).getByRole('link', { name: 'Abrir' })).toBeHidden();
  await win(page).getByLabel('Título').fill('Mi tema');
  await win(page).getByLabel('Autor').fill('Yo');
  await win(page).getByLabel('Género').fill('Techno');
  await win(page).getByLabel('Comentarios').fill('Primera línea\nSegunda');
  await win(page).getByLabel('Enlace').fill('https://ejemplo.org/tema');
  await expect(win(page).getByRole('link', { name: 'Abrir' })).toHaveAttribute('href', 'https://ejemplo.org/tema');
  // Lo que no es una página web no se abre.
  await win(page).getByLabel('Enlace').fill('javascript:alert(1)');
  await expect(win(page).getByRole('link', { name: 'Abrir' })).toBeHidden();
  await win(page).getByLabel('Enlace').fill('https://ejemplo.org/tema');

  // Es un paso del historial, con su nombre.
  await page.locator('.channel').first().locator('.name').click();
  await expect(page.locator('#undo')).toBeEnabled();
  await page.locator('#undo').click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Historial' }).getByRole('menuitemcheckbox').first()).toContainText('Información del proyecto');
  await page.keyboard.press('Escape');
  await page.locator('#undo').click();
  await expect(win(page).getByLabel('Título')).toHaveValue('');
  await page.locator('#redo').click();
  await expect(win(page).getByLabel('Título')).toHaveValue('Mi tema');

  // Va en la sesión, como el resto del proyecto.
  await expect(page.locator('html')).toHaveAttribute('data-session', 'guardada');
  await page.reload();
  await expect(page.locator('.channel')).toHaveCount(4);
  await openInfo(page);
  await expect(win(page).getByLabel('Título')).toHaveValue('Mi tema');
  await expect(win(page).getByLabel('Comentarios')).toHaveValue('Primera línea\nSegunda');
  await expect(win(page).getByLabel('Género')).toHaveValue('Techno');

  // Un proyecto nuevo empieza sin nada.
  await page.locator('.file-bar').getByRole('button', { name: 'Nuevo', exact: true }).click();
  await page.getByRole('button', { name: 'Descartar' }).click().catch(() => {});
  await expect(win(page).getByLabel('Título')).toHaveValue('');
});

test('las canciones de fábrica traen su autor y su género', async ({ page }) => {
  const songs = page.locator('.browser section').nth(1);
  await songs.getByRole('button', { name: 'Canciones de fábrica' }).click();
  await songs.getByRole('button', { name: /^Para Elisa/ }).click();
  await expect(page).toHaveTitle('mudio · Para Elisa (Beethoven)');
  await openInfo(page);
  await expect(win(page).getByLabel('Título')).toHaveValue('Para Elisa (Beethoven)');
  await expect(win(page).getByLabel('Autor')).toHaveValue('Ludwig van Beethoven');
  await expect(win(page).getByLabel('Género')).toHaveValue('Hardcore');
});
