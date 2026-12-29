import { expect, test, type Page } from '@playwright/test';
import type { Channel } from '../../src/core/channel.ts';
import { installFakeMidi, type FakeMidi } from '../midi/fake-midi.ts';
import { environmentHas } from './stored.ts';

/** Con el equipo de mentira puesto en el navegador antes de que arranque la aplicación. */
async function open(page: Page, ...plugged: string[]) {
  await page.addInitScript(`(${installFakeMidi.toString()})();`
    + plugged.map((name) => `window.fakeMidi.plug(${JSON.stringify(name)});`).join(''));
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
}
/** Hace algo en el equipo de mentira. */
const device = (page: Page, method: keyof FakeMidi, ...args: unknown[]) => page.evaluate(({ method, args }) => {
  const midi = (window as unknown as { fakeMidi: Record<string, (...a: unknown[]) => void> }).fakeMidi;
  midi[method](...args);
}, { method, args });
const play = (page: Page, ...data: number[]) => device(page, 'play', 'Teclado', ...data);
const settings = (page: Page) => page.getByRole('dialog', { name: 'Configuración' });
const section = (page: Page) => settings(page).locator('.midi');
const listed = (page: Page) => section(page).locator('.midi-device');
const level = async (page: Page) => Number(await page.getByRole('meter').getAttribute('aria-valuenow'));

/** Un sintetizador, que suena mientras se aguanta la tecla. */
async function addSynth(page: Page) {
  await page.locator('#add').click();
  await page.getByRole('menu').getByText('3 Osc').click();
  await expect(page.locator('.channel')).toHaveCount(5);
}
async function connect(page: Page) {
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await section(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(listed(page)).toHaveText(['Teclado']);
  await settings(page).getByRole('button', { name: 'Cerrar' }).click();
}

test('la rueda de tono mueve lo que suena, y no es un ajuste del canal', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel } = window.studio;
    const count = async (synth: boolean, wheel: number) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const sine = new Float32Array(48000).map((_, i) => Math.sin(2 * Math.PI * 440 * i / 48000));
      const channel = await Channel.create(ctx, 'x', { channels: [sine, sine], sampleRate: 48000 }, ctx.destination);
      if (synth) channel.setSynth({ shape1: 0, level1: 1, level2: 0, filter: 0, ampSustain: 1 }, 'trio');
      channel.pitchRange = 12;
      const before = JSON.stringify(channel.settings);
      channel.noteOn(synth ? 69 : 60, { when: 0 });
      channel.wheel = wheel;
      const same = JSON.stringify(channel.settings) === before;
      await channel.flush();
      const x = (await ctx.startRendering()).getChannelData(0).subarray(4800, 4800 + 14400);
      return { same, n: x.reduce((n, v, i) => n + Number(i > 0 && v >= 0 && x[i - 1] < 0), 0) };
    };
    return [await count(false, 0), await count(false, 1), await count(true, 0), await count(true, 1)];
  });
  expect(r.every((x) => x.same)).toBe(true);
  expect(Math.abs(r[0].n - 132)).toBeLessThanOrEqual(1);
  expect(Math.abs(r[1].n - 264)).toBeLessThanOrEqual(2);
  expect(r[3].n / r[2].n).toBeCloseTo(2, 1);
});

test('en vivo suenan también los canales que reciben sus notas, cada uno en su zona, y solo se graba el que se toca', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel } = window.studio;
    const run = async (act: (main: Channel, layer: Channel) => void) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const heard: [string, string, number][] = [];
      const make = async (name: string, shape: Record<string, number>) => {
        const channel = await Channel.create(ctx, name, { channels: [new Float32Array(1)], sampleRate: 48000 }, ctx.destination);
        channel.setSynth({ level2: 0, filter: 0, ampSustain: 1, ampRelease: 0.01, ...shape }, 'trio');
        channel.onPlay = (note) => heard.push([name, 'on', note]);
        channel.onRelease = (note) => heard.push([name, 'off', note]);
        return channel;
      };
      const [main, layer] = [await make('main', { level1: 0 }), await make('layer', { level1: 1 })];
      // El uno del otro: no da vueltas.
      main.layers = () => [layer];
      layer.layers = () => [main];
      act(main, layer);
      await Promise.all([main.flush(), layer.flush()]);
      const x = (await ctx.startRendering()).getChannelData(0).subarray(24000);
      return { heard, wheel: layer.wheel, rms: Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length) };
    };
    return {
      plain: await run((main) => main.noteOn(60)),
      released: await run((main) => { main.noteOn(60); main.noteOff(60); }),
      gone: await run((main) => { main.noteOn(60); main.layers = () => []; main.noteOff(60); }),
      muted: await run((main, layer) => { layer.muted = true; main.noteOn(60); }),
      zone: await run((main, layer) => { layer.setParams({ keyTo: 59 }); main.noteOn(60); }),
      preview: await run((main) => main.noteOn(60, { preview: true })),
      wheel: await run((main) => { main.noteOn(60); main.wheel = 0.5; }),
    };
  });
  expect(r.plain.rms).toBeGreaterThan(0.01);
  expect(r.plain.heard).toEqual([['main', 'on', 60]]);
  expect(r.released.rms).toBeLessThan(1e-4);
  expect(r.released.heard).toEqual([['main', 'on', 60], ['main', 'off', 60]]);
  // Quitada con la tecla pulsada, se suelta igual.
  expect(r.gone.rms).toBeLessThan(1e-4);
  expect(r.muted.rms).toBe(0);
  expect(r.zone.rms).toBe(0);
  expect(r.preview.rms).toBe(0);
  expect(r.wheel.wheel).toBe(0.5);
});

test('el teclado se transporta y se le cambia la sensibilidad, y se recuerda', async ({ page }) => {
  await open(page, 'Teclado');
  await addSynth(page);
  await connect(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  const pick = async (name: string, option: string) => {
    await section(page).getByRole('button', { name }).click();
    await page.getByRole('menu').getByText(option, { exact: true }).click();
  };
  await pick('Transportar', '+12');
  await pick('Sensibilidad de las teclas', 'Siempre igual');
  await environmentHas(page, '"touch":"fixed"');
  await environmentHas(page, '"transpose":12');
});

test('un teclado por cable toca el canal elegido, con pedal, y se recuerda al volver', async ({ page }) => {
  await open(page, 'Teclado');
  await addSynth(page);
  await connect(page);
  await play(page, 0x90, 60, 100);
  await expect.poll(() => level(page)).toBeGreaterThan(-30);
  // Con el pedal, al soltar sigue.
  await play(page, 0xb0, 64, 127);
  await play(page, 0x80, 60, 0);
  await page.waitForTimeout(700);
  expect(await level(page)).toBeGreaterThan(-30);
  // Al elegir otro canal, lo que sonaba se suelta donde estaba.
  await page.locator('.channel .name').first().click();
  await play(page, 0xb0, 64, 0);
  await expect.poll(() => level(page)).toBe(-60);

  await environmentHas(page, '"cable":true');
  await page.reload();
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await expect(listed(page)).toHaveText(['Teclado']);
});

test('se enchufa en marcha, se ve cuál se toca, y al desenchufarlo no queda nada sonando', async ({ page }) => {
  await open(page);
  await addSynth(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await section(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(section(page)).toContainText('No hay ninguno enchufado');
  await device(page, 'plug', 'Teclado');
  await expect(listed(page)).toHaveText(['Teclado']);
  await play(page, 0x90, 60, 127);
  await expect.poll(() => level(page)).toBeGreaterThan(-30);
  // La luz dura un instante: se mira en la misma vuelta.
  expect(await page.evaluate(() => {
    (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.play('Teclado', 0xb0, 1, 5);
    return document.querySelector('.midi-device')!.classList.contains('heard');
  })).toBe(true);
  await device(page, 'unplug', 'Teclado');
  await expect(listed(page)).toHaveCount(0);
  await expect.poll(() => level(page)).toBe(-60);
});

test('por Bluetooth se conecta, se recupera si se corta y se quita', async ({ page }) => {
  await open(page);
  await addSynth(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await device(page, 'nearby', 'Teclado');
  await section(page).getByRole('button', { name: 'Buscar' }).click();
  await expect(listed(page)).toHaveText(['Teclado']);
  await play(page, 0x90, 60, 127);
  await expect.poll(() => level(page)).toBeGreaterThan(-30);
  await device(page, 'lose', 'Teclado', true);
  await expect.poll(() => level(page)).toBe(-60);
  await expect(listed(page)).toHaveCount(1);
  await expect(listed(page)).not.toHaveClass(/waiting/);
  await play(page, 0x90, 60, 127);
  await expect.poll(() => level(page)).toBeGreaterThan(-30);
  await section(page).getByRole('button', { name: 'Desconectar «Teclado»' }).click();
  await expect(listed(page)).toHaveCount(0);
  await expect.poll(() => level(page)).toBe(-60);
});

test('dice lo que pasa sin permiso, y lo que no puede hacer este navegador', async ({ page }) => {
  await open(page);
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await page.evaluate(() => { (window as unknown as { fakeMidi: FakeMidi }).fakeMidi.refuse = true; });
  await section(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(page.locator('#hint')).toContainText('permiso');
  await expect(section(page).getByRole('button', { name: 'Conectar' })).toBeVisible();

  await page.addInitScript(() => {
    for (const x of ['requestMIDIAccess', 'bluetooth']) {
      Reflect.deleteProperty(navigator, x);
      Reflect.deleteProperty(Navigator.prototype, x);
    }
  });
  await page.reload();
  await expect(page.locator('.channel').first()).toBeVisible();
  await page.locator('#settings').click();
  await page.locator('#settings-midi').click();
  await expect(section(page)).toBeVisible();
  await expect(section(page).getByRole('button')).toHaveCount(0);
  await expect(section(page)).toContainText('Chrome, Edge o Firefox');
  await expect(section(page)).toContainText('Chrome y Edge');
});
