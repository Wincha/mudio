/** MCP sobre JSON-RPC 2.0, solo con herramientas. Lo que hacen lo decide la página de mudio. */
import { INSTRUCTIONS, TOOLS } from './tools.ts';

/** Las versiones del protocolo que se entienden, de la más nueva a la más antigua. */
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export interface Message {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface Page {
  /** Si hay una página de mudio conectada. */
  connected(): boolean;
  /** Le pide que haga la herramienta. Lanza con el mensaje que tiene que leer el asistente. */
  call(tool: string, args: unknown): Promise<unknown>;
  /** La de mudio. */
  version: string;
}

const NOT_FOUND = -32601;
const BAD_PARAMS = -32602;

export function createProtocol(page: Page) {
  const reply = (id: Message['id'], result: unknown) => ({ jsonrpc: '2.0' as const, id, result });
  const fail = (id: Message['id'], code: number, message: string) => ({ jsonrpc: '2.0' as const, id, error: { code, message } });
  const text = (value: string, isError = false) => ({ ...(isError && { isError }), content: [{ type: 'text', text: value }] });

  async function call(params: Record<string, unknown> = {}) {
    const { name, arguments: args = {} } = params;
    if (!TOOLS.some((t) => t.name === name)) return undefined;
    if (!page.connected()) {
      return text('mudio is not connected. Ask the user to open mudio in the browser and turn on "AI assistant" in its settings, with the same port as this server.', true);
    }
    try {
      return text(JSON.stringify(await page.call(name as string, args)));
    } catch (e) {
      return text((e as Error).message, true);
    }
  }

  return {
    /** La respuesta a un mensaje, o nada si es un aviso. */
    async handle(message: Message): Promise<object | undefined> {
      const { id, method, params } = message;
      // Los avisos no se contestan, aunque no se entiendan.
      if (id === undefined) return undefined;
      switch (method) {
        case 'initialize': {
          const asked = params?.protocolVersion as string;
          return reply(id, {
            protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
            capabilities: { tools: {} },
            serverInfo: { name: 'mudio', version: page.version },
            instructions: INSTRUCTIONS,
          });
        }
        case 'ping':
          return reply(id, {});
        case 'tools/list':
          return reply(id, { tools: TOOLS });
        case 'tools/call': {
          const result = await call(params);
          return result ? reply(id, result) : fail(id, BAD_PARAMS, `Unknown tool: ${String(params?.name)}`);
        }
        default:
          return fail(id, NOT_FOUND, `Unknown method: ${String(method)}`);
      }
    },
  };
}
