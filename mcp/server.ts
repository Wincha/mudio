/**
 * Servidor MCP de mudio: el asistente de IA lo lanza y habla con él por la entrada y la salida
 * estándar; mudio, abierto en el navegador, se conecta a él por WebSocket en este equipo.
 *
 *   node mcp/server.ts [--port 7377] [--origin https://otro.sitio]
 *
 * Por la salida estándar solo van mensajes del protocolo: lo demás, por la de errores.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createBridge } from './bridge.ts';
import { createProtocol, type Message } from './protocol.ts';
import { DEFAULT_PORT } from './tools.ts';

const args = process.argv.slice(2);
const option = (name: string) => args.flatMap((a, i) => (args[i - 1] === `--${name}` ? [a] : []));
const port = Number(option('port').at(-1) ?? process.env.MUDIO_PORT ?? DEFAULT_PORT);
const origins = [...option('origin'), ...(process.env.MUDIO_ORIGINS ?? '').split(',').filter(Boolean)];
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const log = (text: string) => process.stderr.write(`mudio: ${text}\n`);

const bridge = createBridge({ port, origins });
bridge.listening.then(
  (at) => log(`waiting for mudio on port ${at}`),
  (e: Error) => log(`cannot listen on port ${port}: ${e.message}`),
);
const protocol = createProtocol({ version, connected: () => bridge.connected, call: (tool, input) => bridge.call(tool, input) });

const send = (message: object) => process.stdout.write(`${JSON.stringify(message)}\n`);
const lines = createInterface({ input: process.stdin });
lines.on('line', (line) => {
  if (!line.trim()) return;
  let message: Message;
  try {
    message = JSON.parse(line) as Message;
  } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  protocol.handle(message).then((reply) => { if (reply) send(reply); }, (e: Error) => log(e.message));
});
lines.on('close', () => {
  void bridge.close().then(() => process.exit(0));
});
