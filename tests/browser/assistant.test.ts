import { spawn } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { environmentHas } from './stored.ts';

/** El servidor MCP de mudio, lanzado como lo lanzaría un asistente de IA, y cómo hablarle. */
function startServer(port: number) {
  const server = spawn(process.execPath, ['mcp/server.ts', '--port', String(port)], { stdio: ['pipe', 'pipe', 'pipe'] });
  const waiting = new Map<number, (reply: { result: { isError?: boolean; content: { text: string }[] } }) => void>();
  let buffer = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
      const reply = JSON.parse(buffer.slice(0, end)) as { id: number; result: { isError?: boolean; content: { text: string }[] } };
      buffer = buffer.slice(end + 1);
      waiting.get(reply.id)?.(reply);
    }
  });
  let last = 0;
  const rpc = (method: string, params?: object) => new Promise<{ result: { isError?: boolean; content: { text: string }[] } }>((resolve) => {
    waiting.set(++last, resolve);
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: last, method, params })}\n`);
  });
  /** El resultado de una herramienta, o su error. */
  const tool = async (name: string, args: object = {}) => {
    const { result } = await rpc('tools/call', { name, arguments: args });
    const text = result.content[0].text;
    return result.isError ? { error: text } : { value: JSON.parse(text) as Record<string, unknown> };
  };
  return { rpc, tool, stop: () => server.kill() };
}

/** Enciende el asistente en la configuración, con ese puerto. */
async function connect(page: Page, port: number) {
  await page.locator('#settings').click();
  await page.locator('#settings-assistant').click();
  const box = page.locator('.box.assistant');
  const status = box.getByRole('status');
  await expect(status).toHaveText('Apagado.');
  await box.getByRole('spinbutton', { name: 'Puerto' }).fill(String(port));
  await box.getByRole('spinbutton', { name: 'Puerto' }).press('Tab');
  await box.getByRole('checkbox', { name: 'Conectar con el servidor MCP de mudio' }).check();
  await expect(status).toHaveText(/^Conectado/);
  await page.getByRole('dialog', { name: 'Configuración' }).getByRole('button', { name: 'Cerrar' }).click();
}

const steps = (page: Page, channel: number) => page.locator('.channel').nth(channel).locator('.step')
  .evaluateAll((all) => all.flatMap((b, i) => (b.getAttribute('aria-pressed') === 'true' ? [i] : [])));

test('un asistente de IA usa el proyecto abierto por MCP, y lo que cambia se deshace', async ({ page }, info) => {
  const port = 7400 + info.workerIndex + (info.project.name === 'firefox' ? 300 : 0);
  const server = startServer(port);
  try {
    expect((await server.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result).toBeDefined();
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    expect((await server.tool('get_project')).error).toMatch(/not connected/);

    await connect(page, port);

    const project = (await server.tool('get_project')).value!;
    expect(project).toMatchObject({ bpm: 130, channels: [{ name: 'Kick' }, { name: 'Clap' }, { name: 'Hat' }, { name: 'Snare' }] });

    expect((await server.tool('add_channel', { instrument: 'trio', preset: 'acid', name: 'Bajo' })).value).toMatchObject({ channel: 5 });
    await expect(page.locator('.channel')).toHaveCount(5);
    await expect(page.locator('.channel').nth(4).locator('.name')).toHaveText('Bajo');
    await server.tool('write_notes', { channel: 'Kick', notes: [0, 4, 8, 12].map((start) => ({ start })) });
    await expect.poll(() => steps(page, 0)).toEqual([0, 4, 8, 12]);
    await server.tool('set_song', { bpm: 140 });
    await expect(page.locator('#bpm')).toHaveValue('140');
    await expect(page.locator('#hint')).toHaveText(/asistente de IA ha cambiado/);

    // Lo que no vale no cambia nada, y el asistente lee por qué.
    expect((await server.tool('write_notes', { channel: 9, notes: [] })).error).toMatch(/channel 9 does not exist/);
    await expect(page.locator('.channel')).toHaveCount(5);

    // Deshacer: el asistente y el usuario, paso a paso.
    await server.tool('undo');
    await expect(page.locator('#bpm')).toHaveValue('130');
    await page.locator('#undo').click();
    await expect.poll(() => steps(page, 0)).toEqual([]);

    await server.tool('play');
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
    await server.tool('stop');
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'false');

    // Encendido queda en el entorno: al volver, se conecta solo.
    await environmentHas(page, '"assistant":{"enabled":true');
    await page.reload();
    await expect(page.locator('.channel')).toHaveCount(5);
    await expect.poll(async () => (await server.tool('get_project')).error ?? 'ok', { timeout: 10_000 }).toBe('ok');
  } finally {
    server.stop();
  }
});

test('si ya se ha tocado la página, el asistente espera a que arranque el audio aunque tarde', async ({ page }, info) => {
  const port = 7500 + info.workerIndex + (info.project.name === 'firefox' ? 300 : 0);
  // Como con el ordenador muy cargado: el audio tarda en arrancar.
  await page.addInitScript(() => {
    const resume = AudioContext.prototype.resume;
    AudioContext.prototype.resume = function () {
      return new Promise((done) => { setTimeout(done, 2500); }).then(() => resume.call(this));
    };
  });
  const server = startServer(port);
  try {
    await server.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    await page.goto('/');
    await expect(page.locator('.channel')).toHaveCount(4);
    await connect(page, port);
    expect(await server.tool('play')).toEqual({ value: { playing: true, mode: 'pattern' } });
    await expect(page.locator('#play')).toHaveAttribute('aria-pressed', 'true');
  } finally {
    server.stop();
  }
});
