import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.channel').first()).toBeVisible();
  await expect(page.locator('.channel')).toHaveCount(4);
});

const kick = (page: Page) => page.locator('.channel').first();

async function openKick(page: Page) {
  await kick(page).locator('.name').click();
  const win = page.getByRole('dialog', { name: 'Kick' });
  await expect(win).toBeVisible();
  return win;
}

test('el nombre del canal abre y cierra su ventana, y los mandos van a la par con la fila', async ({ page }) => {
  const win = await openKick(page);
  const inWindow = win.getByRole('slider', { name: 'Volumen' });
  const inRow = kick(page).getByRole('slider', { name: 'Volumen' });
  await inWindow.focus();
  await page.keyboard.press('ArrowUp');
  await expect(inRow).toHaveAttribute('aria-valuenow', '79');
  await inRow.focus();
  await page.keyboard.press('ArrowDown');
  await expect(inWindow).toHaveAttribute('aria-valuenow', '78');
  await win.getByRole('button', { name: 'Canal encendido' }).click();
  await expect(kick(page).locator('.led')).toHaveAttribute('aria-pressed', 'false');
  await kick(page).locator('.name').click();
  await expect(win).toHaveCount(0);
});

test('la ventana se arrastra, se minimiza y pasa delante al pulsarla', async ({ page }) => {
  const win = await openKick(page);
  const before = (await win.boundingBox())!;
  const title = win.locator('.window-title');
  const t = (await title.boundingBox())!;
  await page.mouse.move(t.x + 200, t.y + 10);
  await page.mouse.down();
  await page.mouse.move(t.x + 240, t.y + 40, { steps: 3 });
  await page.mouse.up();
  const after = (await win.boundingBox())!;
  expect([after.x - before.x, after.y - before.y]).toEqual([40, 30]);
  await win.getByRole('button', { name: 'Minimizar' }).click();
  await expect(win.locator('.window-body')).toBeHidden();
  await win.getByRole('button', { name: 'Minimizar' }).click();
  await page.locator('.channel').nth(1).locator('.name').click();
  const z = (name: string) => page.getByRole('dialog', { name }).evaluate((e) => Number((e as HTMLElement).style.zIndex));
  expect(await z('Clap')).toBeGreaterThan(await z('Kick'));
  // Clap tapa casi toda la ventana: solo asoma el borde derecho.
  await win.click({ position: { x: after.width - 4, y: 200 } });
  expect(await z('Kick')).toBeGreaterThan(await z('Clap'));
});

test('la ventana se puede poner encima del rack', async ({ page }) => {
  const win = await openKick(page);
  const rack = (await page.locator('.rack').boundingBox())!;
  const t = (await win.locator('.window-title').boundingBox())!;
  await page.mouse.move(t.x + 200, t.y + 10);
  await page.mouse.down();
  await page.mouse.move(rack.x + 250, rack.y + 60, { steps: 5 });
  await page.mouse.up();
  const box = (await win.boundingBox())!;
  expect(box.y).toBeLessThan(rack.y + rack.height / 2);
  // Está delante de verdad: el clic en su título no llega a los pasos de debajo.
  const onTop = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.window'), { x: box.x + 300, y: box.y + 60 });
  expect(onTop).toBe(true);
});

test('la ayuda no cambia el ancho del rack', async ({ page }) => {
  const width = async () => (await page.locator('.rack').boundingBox())!.width;
  const before = await width();
  await kick(page).locator('.track').hover();
  await expect(page.locator('#hint')).not.toBeEmpty();
  expect(await width()).toBe(before);
});

test('carga un sample, y las asas de la onda mueven inicio y fin', async ({ page }) => {
  const win = await openKick(page);
  await win.locator('input[type=file]').setInputFiles('tests/fixtures/sine.wav');
  const loaded = page.getByRole('dialog', { name: 'sine' });
  await expect(loaded).toContainText('estéreo, 1.00 s');
  await expect(kick(page).locator('.name')).toHaveText('sine');
  const wave = (await loaded.locator('.wave').boundingBox())!;
  const drag = async (which: string, to: number) => {
    const b = (await loaded.locator(`.handle.${which}:not(.loop)`).boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 20);
    await page.mouse.down();
    await page.mouse.move(wave.x + wave.width * to, b.y + 20, { steps: 4 });
    await page.mouse.up();
  };
  await drag('start', 0.25);
  await drag('end', 0.75);
  const value = async (name: string) => Number(await loaded.getByRole('slider', { name, exact: true }).getAttribute('aria-valuenow'));
  expect(Math.abs(await value('Inicio') - 250)).toBeLessThan(15);
  expect(Math.abs(await value('Fin') - 750)).toBeLessThan(15);
});

test('un archivo que no es audio avisa y deja el sample como estaba', async ({ page }) => {
  const win = await openKick(page);
  await win.locator('input[type=file]').setInputFiles({ name: 'roto.wav', mimeType: 'audio/wav', buffer: Buffer.from('nada') });
  await expect(win).toContainText('No se pudo leer roto.wav');
  await expect(kick(page).locator('.name')).toHaveText('Kick');
});

test('la envolvente se enciende, y sus nodos mueven los mandos', async ({ page }) => {
  const win = await openKick(page);
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  const led = win.getByRole('button', { name: 'Envolvente de volumen' });
  await expect(led).toHaveAttribute('aria-pressed', 'false');
  await led.click();
  await expect(led).toHaveAttribute('aria-pressed', 'true');
  const sustain = win.getByRole('slider', { name: 'Sostén' });
  const node = (await win.locator('.envelope circle').nth(3).boundingBox())!;
  const svg = (await win.locator('.envelope').boundingBox())!;
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2);
  await page.mouse.down();
  await page.mouse.move(node.x + 10, svg.y - 10, { steps: 3 });
  await page.mouse.up();
  await expect(sustain).toHaveAttribute('aria-valuenow', '100');
});

test('el botón derecho en el teclado fija la nota base', async ({ page }) => {
  const win = await openKick(page);
  await win.getByRole('tab', { name: 'Envolvente' }).click();
  await expect(win).toContainText('Nota base: C5');
  expect((await win.boundingBox())!.width).toBeLessThan(720);
  await win.locator('.piano [data-note="64"]').click({ button: 'right', position: { x: 8, y: 60 } });
  await expect(win).toContainText('Nota base: E5');
  await win.getByRole('button', { name: 'Restablecer' }).click();
  await expect(win).toContainText('Nota base: C5');
});

test('aloja la interfaz de un plugin ajeno, de cualquier tamaño, y la libera al cerrar', async ({ page }) => {
  // Las piezas sueltas están en la página del banco; aquí hacen falta junto con la aplicación.
  await page.evaluate(async () => {
    for (const id of ['run', 'copy', 'log']) document.body.append(Object.assign(document.createElement('i'), { id, hidden: true }));
    const html = await (await fetch('/bench.html')).text();
    await import(/src="([^"]*bench[^"]*\.js)"/.exec(html)![1]);
  });
  await page.evaluate(() => {
    const log: string[] = [];
    Object.assign(window, { log });
    window.studio.openWindow({
      id: 'plugin', title: () => 'Synth', subtitle: () => 'plugin',
      tabs: [{
        id: 'gui', label: () => 'Plugin', icon: '<svg viewBox="0 0 24 24"></svg>',
        // Como un Web Audio Module: asíncrona, con su propio Shadow DOM.
        async createGui() {
          const el = document.createElement('div');
          el.style.cssText = 'width:900px;height:300px';
          el.attachShadow({ mode: 'open' }).innerHTML = '<input aria-label="Preset">';
          return el;
        },
        destroyGui: () => log.push('liberada'),
      }, {
        id: 'bad', label: () => 'Rota', icon: '<svg viewBox="0 0 24 24"></svg>',
        createGui: () => Promise.reject(new Error('sin licencia')),
      }],
    });
  });
  const win = page.getByRole('dialog', { name: 'Synth' });
  await expect.poll(async () => (await win.boundingBox())!.width).toBeGreaterThanOrEqual(900);
  // Escribir dentro del plugin no toca notas ni arranca el transporte.
  await win.getByLabel('Preset').focus();
  await page.keyboard.type('z x');
  await expect(win.getByLabel('Preset')).toHaveValue('z x');
  await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');
  await win.getByRole('tab', { name: 'Rota' }).click();
  await expect(win).toContainText('sin licencia');
  await win.getByRole('button', { name: 'Cerrar' }).click();
  await expect(win).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { log: string[] }).log)).toEqual(['liberada']);
});

test('sin envolvente el sample suena entero al soltar; con ella, los pasos duran un paso', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, createInstrument, synthSample } = window.studio;
    const sample = synthSample(() => 1, 0.5);
    const key = async (envelopeOn: boolean) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const inst = await createInstrument(ctx, sample, { envelopeOn, envelope: { attack: 0, hold: 0, decay: 0, sustain: 1, release: 0 } });
      inst.noteOn(60);
      inst.noteOff(60);
      await inst.flush();
      return (await ctx.startRendering()).getChannelData(0)[12000];
    };
    const step = async (envelopeOn: boolean) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const transport = new Transport(ctx, 150);
      const c = await Channel.create(ctx, 'P', sample, ctx.destination);
      c.setParams({ envelopeOn, envelope: { attack: 0, hold: 0, decay: 0, sustain: 1, release: 0 } });
      c.volume = 1;
      c.setStep(0, true);
      transport.play();
      c.follow(transport.segment);
      await c.flush();
      const x = (await ctx.startRendering()).getChannelData(0);
      const start = Math.round(transport.segment!.time * 48000);
      return [x[start + 4700], x[start + 5400]];
    };
    return { key: [await key(false), await key(true)], off: await step(false), on: await step(true) };
  });
  expect(r).toEqual({ key: [1, 0], off: [1, 1], on: [1, 0] });
});

test('una nota del piano roll se corta a su final solo con envolvente, también si se enciende mientras suena', async ({ page }) => {
  await page.goto('/bench.html');
  const r = await page.evaluate(async () => {
    const { Channel, Transport, synthSample } = window.studio;
    const envelope = { attack: 0, hold: 0, decay: 0, sustain: 1, release: 0 };
    // Nota de 2 pasos (0,2 s) de un fragmento de 0,5 s. `then` llega a los 0,1 s.
    const play = async (envelopeOn: boolean, then?: boolean) => {
      const ctx = new OfflineAudioContext(2, 48000, 48000);
      const transport = new Transport(ctx, 150);
      const c = await Channel.create(ctx, 'P', synthSample(() => 1, 2), ctx.destination);
      c.setParams({ envelopeOn, start: 0.25, end: 0.75, envelope });
      c.volume = 1;
      c.setNotes([{ start: 0, length: 2, note: 60, fine: 0, velocity: 0.78, pan: 0 }]);
      transport.play();
      c.follow(transport.segment);
      await c.flush();
      const start = transport.segment!.time;
      if (then !== undefined) {
        void ctx.suspend(start + 0.1).then(async () => {
          c.setParams({ envelopeOn: then });
          await Promise.race([c.flush(), new Promise((done) => { setTimeout(done, 200); })]);
          await ctx.resume();
        });
      }
      const x = (await ctx.startRendering()).getChannelData(0);
      return [0.15, 0.19, 0.22, 0.45, 0.52].map((t) => Math.round(x[Math.round((start + t) * 48000)]));
    };
    const suspends = 'suspend' in OfflineAudioContext.prototype && !navigator.userAgent.includes('Firefox');
    return {
      off: await play(false), on: await play(true),
      turnedOn: suspends ? await play(false, true) : null, turnedOff: suspends ? await play(true, false) : null, suspends,
    };
  });
  const whole = [1, 1, 1, 1, 0];
  const short = [1, 1, 0, 0, 0];
  expect(r).toEqual({ off: whole, on: short, turnedOn: r.suspends ? short : null, turnedOff: r.suspends ? whole : null, suspends: r.suspends });
});

test('PITCH desplaza el tono hasta el rango elegido', async ({ page }) => {
  await page.goto('/bench.html');
  const x = await page.evaluate(async () => {
    const { Channel, synthSample } = window.studio;
    const ctx = new OfflineAudioContext(2, 4800, 48000);
    const c = await Channel.create(ctx, 'P', synthSample((i) => i / 48000, 1), ctx.destination);
    c.volume = 1;
    c.pitchRange = 12;
    c.pitch = 1;
    c.noteOn(60);
    await c.flush();
    return (await ctx.startRendering()).getChannelData(0)[2400];
  });
  expect(x).toBeCloseTo(0.1, 4);
});

test('Escape calla todos los canales', async ({ page }) => {
  const stops = await page.evaluate(() => {
    let n = 0;
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (this: MessagePort, m: { type: string }, o?: StructuredSerializeOptions | Transferable[]) {
      if (m.type === 'stop') n++;
      post.call(this, m, o as StructuredSerializeOptions);
    };
    dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    return n;
  });
  expect(stops).toBe(4);
});

test('las ventanas que cambian de tamaño se maximizan al espacio de trabajo y vuelven como estaban', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.getByRole('button', { name: 'Playlist' }).click();
  const win = page.getByRole('dialog', { name: 'Playlist' });
  await expect(win).toBeVisible();
  const before = (await win.boundingBox())!;
  await win.getByRole('button', { name: 'Maximizar' }).click();
  const area = (await page.locator('#workspace').boundingBox())!;
  const bottom = Math.min(area.y + area.height, 900);
  const now = (await win.boundingBox())!;
  expect(Math.abs(now.x - area.x)).toBeLessThan(2);
  expect(Math.abs(now.y - area.y)).toBeLessThan(2);
  expect(Math.abs(now.width - area.width)).toBeLessThan(3);
  expect(Math.abs(now.y + now.height - bottom)).toBeLessThan(3);
  // Si cambia la pantalla, sigue ocupándola.
  await page.setViewportSize({ width: 1400, height: 800 });
  await expect.poll(async () => Math.round((await win.boundingBox())!.width)).toBeLessThan(now.width - 100);
  await page.setViewportSize({ width: 1600, height: 900 });
  await win.getByRole('button', { name: 'Restaurar' }).click();
  const back = (await win.boundingBox())!;
  for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(back[k] - before[k])).toBeLessThan(2);
  // También con doble clic en el título.
  await win.locator('.window-title strong').dblclick();
  await expect(win.getByRole('button', { name: 'Restaurar' })).toBeVisible();
  await win.locator('.window-title strong').dblclick();
  await expect(win.getByRole('button', { name: 'Maximizar' })).toBeVisible();
  // Las que no cambian de tamaño no tienen el botón.
  const kickWin = await openKick(page);
  await expect(kickWin.getByRole('button', { name: 'Maximizar' })).toHaveCount(0);
});
