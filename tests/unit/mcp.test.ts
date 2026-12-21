import { request } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createBridge, type Bridge } from '../../mcp/bridge.ts';
import { createProtocol } from '../../mcp/protocol.ts';
import { TOOLS } from '../../mcp/tools.ts';

describe('protocolo MCP', () => {
  const page = { connected: true, calls: [] as [string, unknown][] };
  const protocol = createProtocol({
    version: '1.2.3',
    connected: () => page.connected,
    call: async (tool, args) => {
      page.calls.push([tool, args]);
      if (tool === 'stop') throw new Error('nothing is playing');
      return { done: tool };
    },
  });

  it('se presenta, con la versión del protocolo que pide el cliente si la conoce', async () => {
    const reply = await protocol.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
    expect(reply).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'mudio', version: '1.2.3' } } });
    expect((reply as { result: { instructions: string } }).result.instructions).toMatch(/16 steps/);
    const newer = await protocol.handle({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2099-01-01' } });
    expect((newer as { result: { protocolVersion: string } }).result.protocolVersion).toMatch(/^20\d\d-/);
    expect(await protocol.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeUndefined();
    expect(await protocol.handle({ jsonrpc: '2.0', id: 3, method: 'ping' })).toEqual({ jsonrpc: '2.0', id: 3, result: {} });
  });

  it('enseña las herramientas y las pasa a la página', async () => {
    const list = await protocol.handle({ jsonrpc: '2.0', id: 4, method: 'tools/list' }) as { result: { tools: typeof TOOLS } };
    expect(list.result.tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    for (const tool of list.result.tools) expect(tool.inputSchema.type).toBe('object');
    const call = await protocol.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'get_project', arguments: { a: 1 } } });
    expect(call).toEqual({ jsonrpc: '2.0', id: 5, result: { content: [{ type: 'text', text: '{"done":"get_project"}' }] } });
    expect(page.calls.at(-1)).toEqual(['get_project', { a: 1 }]);
  });

  it('los fallos de la página, y no tenerla abierta, son resultados con error que el asistente puede leer', async () => {
    const failed = await protocol.handle({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'stop' } });
    expect(failed).toEqual({ jsonrpc: '2.0', id: 6, result: { isError: true, content: [{ type: 'text', text: 'nothing is playing' }] } });
    page.connected = false;
    const away = await protocol.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'play' } }) as { result: { isError: boolean; content: { text: string }[] } };
    expect(away.result.isError).toBe(true);
    expect(away.result.content[0].text).toMatch(/open mudio/i);
    page.connected = true;
    const unknown = await protocol.handle({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'nope' } }) as { error: { code: number } };
    expect(unknown.error.code).toBe(-32602);
    expect(await protocol.handle({ jsonrpc: '2.0', id: 9, method: 'what' })).toMatchObject({ error: { code: -32601 } });
  });
});

describe('puente con la página', () => {
  let bridge: Bridge | undefined;
  afterEach(async () => { await bridge?.close(); });

  const start = async () => {
    bridge = createBridge({ port: 0, origins: ['http://localhost:4173'] });
    return bridge.listening;
  };
  /** Una página de mudio que contesta lo que le piden. */
  const page = (port: number, answer: (tool: string, args: unknown) => unknown) => new Promise<WebSocket>((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    socket.onopen = () => resolve(socket);
    socket.onerror = () => reject(new Error('sin conexión'));
    socket.onmessage = ({ data }) => {
      const { id, tool, args } = JSON.parse(String(data)) as { id: number; tool: string; args: unknown };
      socket.send(JSON.stringify({ id, ok: true, result: answer(tool, args) }));
    };
  });
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it('le pide a la página que haga cada herramienta y espera su respuesta, también si es grande', async () => {
    const port = await start();
    expect(bridge!.connected).toBe(false);
    const socket = await page(port, (tool, args) => ({ tool, args, big: 'x'.repeat(100_000) }));
    await until(() => bridge!.connected);
    const reply = await bridge!.call('write_notes', { notes: 'y'.repeat(70_000) }) as { tool: string; args: { notes: string }; big: string };
    expect([reply.tool, reply.args.notes.length, reply.big.length]).toEqual(['write_notes', 70_000, 100_000]);
    expect(await bridge!.call('stop', {})).toMatchObject({ tool: 'stop' });
    socket.close();
    await until(() => !bridge!.connected);
    expect(bridge!.connected).toBe(false);
    await expect(bridge!.call('stop', {})).rejects.toThrow(/not connected/i);
  });

  it('no deja conectarse a páginas de otros sitios', async () => {
    const port = await start();
    const status = (origin: string) => new Promise<number>((resolve) => {
      const r = request({ host: '127.0.0.1', port, headers: { Origin: origin, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
      r.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
      r.on('response', (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.end();
    });
    expect(await status('https://evil.example')).toBe(403);
    expect(await status('http://localhost:5173')).toBe(101);
    expect(await status('http://127.0.0.1:4000')).toBe(101);
    expect(await status('http://localhost:4173')).toBe(101);
  });
});
