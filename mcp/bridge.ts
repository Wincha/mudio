/**
 * Puente con la página de mudio: un servidor WebSocket mínimo, sin librerías, que solo escucha en
 * este equipo. La página se conecta a él y hace lo que le piden; si se conecta otra, la anterior
 * se suelta.
 */
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { Socket } from 'node:net';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
/** Lo más que se espera a que la página conteste: abrir un sample puede tardar. */
const TIMEOUT = 30_000;
/** Lo más grande que se acepta en un mensaje. */
const LIMIT = 32 * 1024 * 1024;
const [TEXT, CLOSE, PING, PONG] = [1, 8, 9, 10];
const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export interface Bridge {
  /** El puerto, cuando ya escucha. Falla si no puede, por ejemplo si el puerto está ocupado. */
  listening: Promise<number>;
  readonly connected: boolean;
  /** Le pide a la página que haga la herramienta y espera su respuesta. */
  call(tool: string, args: unknown): Promise<unknown>;
  close(): Promise<void>;
}

/**
 * Si una página de ese origen puede conectarse: las de este equipo y las que se digan. Sin origen
 * no es un navegador, sino un programa de este mismo equipo.
 */
export function allowed(origin: string | undefined, extra: readonly string[]): boolean {
  if (origin === undefined || extra.includes(origin)) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    return (protocol === 'http:' || protocol === 'https:') && LOCAL.includes(hostname);
  } catch {
    return false;
  }
}

function frame(opcode: number, payload: Buffer): Buffer {
  const n = payload.length;
  let head: Buffer;
  if (n < 126) {
    head = Buffer.from([0x80 | opcode, n]);
  } else if (n < 65536) {
    head = Buffer.from([0x80 | opcode, 126, n >> 8, n & 255]);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(n), 2);
  }
  return Buffer.concat([head, payload]);
}

/** Lee los mensajes de texto que llegan por `socket`, y contesta a los pings y al cierre. */
function readFrames(socket: Socket, receive: (text: string) => void): void {
  let pending = Buffer.alloc(0);
  let parts: Buffer[] = [];
  let kind = 0;
  socket.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    for (;;) {
      if (pending.length < 2) return;
      const fin = (pending[0] & 0x80) !== 0;
      const opcode = pending[0] & 0x0f;
      const masked = (pending[1] & 0x80) !== 0;
      let length = pending[1] & 0x7f;
      let at = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        at = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        length = Number(pending.readBigUInt64BE(2));
        at = 10;
      }
      if (length > LIMIT) {
        socket.destroy();
        return;
      }
      const mask = masked ? pending.subarray(at, at + 4) : undefined;
      if (masked) at += 4;
      if (pending.length < at + length) return;
      const payload = Buffer.from(pending.subarray(at, at + length));
      if (mask) for (let i = 0; i < length; i++) payload[i] ^= mask[i & 3];
      pending = pending.subarray(at + length);
      if (opcode === CLOSE) {
        socket.end(frame(CLOSE, Buffer.alloc(0)));
        return;
      }
      if (opcode === PING) {
        socket.write(frame(PONG, payload));
        continue;
      }
      if (opcode === PONG) continue;
      // Cero es la continuación de un mensaje partido.
      if (opcode !== 0) kind = opcode;
      parts.push(payload);
      if (!fin) continue;
      const whole = Buffer.concat(parts);
      parts = [];
      if (kind === TEXT) receive(whole.toString('utf8'));
    }
  });
}

export function createBridge({ port, origins = [] }: { port: number; origins?: readonly string[] }): Bridge {
  let page: Socket | undefined;
  let last = 0;
  const waiting = new Map<number, { resolve(value: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();

  const settle = (id: number, work: (w: { resolve(value: unknown): void; reject(e: Error): void }) => void) => {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    clearTimeout(w.timer);
    work(w);
  };
  const dropAll = (why: string) => { for (const id of [...waiting.keys()]) settle(id, (w) => w.reject(new Error(why))); };

  function receive(text: string): void {
    let message: { id?: number; ok?: boolean; result?: unknown; error?: string };
    try {
      message = JSON.parse(text) as typeof message;
    } catch {
      return;
    }
    if (typeof message.id !== 'number') return;
    settle(message.id, (w) => (message.ok ? w.resolve(message.result) : w.reject(new Error(message.error ?? 'mudio could not do it'))));
  }

  const server = createServer((_, res) => {
    res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('mudio MCP bridge: mudio connects here by WebSocket.\n');
  });
  server.on('upgrade', (req, socket: Socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!allowed(req.headers.origin, origins) || typeof key !== 'string' || req.headers.upgrade?.toLowerCase() !== 'websocket') {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const accept = createHash('sha1').update(key + GUID).digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
    // Solo una página a la vez: la última que se abre.
    if (page) {
      dropAll('mudio was opened in another tab');
      page.destroy();
    }
    page = socket;
    socket.setNoDelay(true);
    socket.on('error', () => socket.destroy());
    socket.on('close', () => {
      if (page !== socket) return;
      page = undefined;
      dropAll('mudio closed the connection');
    });
    readFrames(socket, receive);
  });

  const listening = new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      resolve(typeof address === 'object' && address ? address.port : port);
    });
  });

  return {
    listening,
    get connected() { return page !== undefined; },
    call(tool, args) {
      const socket = page;
      if (!socket) return Promise.reject(new Error('mudio is not connected'));
      const id = ++last;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => settle(id, (w) => w.reject(new Error('mudio did not answer in time'))), TIMEOUT);
        waiting.set(id, { resolve, reject, timer });
        socket.write(frame(TEXT, Buffer.from(JSON.stringify({ id, tool, args }), 'utf8')));
      });
    },
    close() {
      dropAll('the server is closing');
      page?.destroy();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
