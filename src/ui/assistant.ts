import type { Environment } from '../core/environment.ts';
import { t, tag } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { make, text } from './settings.ts';

/** Lo que se espera para volver a probar si el servidor no está, en ms: cada vez más, hasta el máximo. */
const [RETRY, MAX_RETRY] = [1000, 10_000];
/** Cómo se lanza el servidor, desde la carpeta de mudio. No se traduce. */
const COMMAND = 'node mcp/server.ts';

export type AssistantStatus = 'off' | 'waiting' | 'on';

export interface Assistant {
  readonly status: AssistantStatus;
  /** Se conecta o se suelta según `env.assistant`. */
  sync(): void;
  onStatus?: () => void;
}

/**
 * La página se conecta al servidor MCP de mudio, en este equipo, y hace lo que le pida el asistente
 * de IA, de una en una. `run` lanza con el motivo si no se puede.
 */
export function createAssistant(env: Environment, run: (tool: string, args: unknown) => Promise<unknown>): Assistant {
  let socket: WebSocket | undefined;
  let port = 0;
  let timer = 0;
  let wait = RETRY;
  let status: AssistantStatus = 'off';
  let queue = Promise.resolve();

  const show = (next: AssistantStatus) => {
    if (next === status) return;
    status = next;
    assistant.onStatus?.();
  };

  function answer(ws: WebSocket, data: unknown): void {
    let message: { id?: unknown; tool?: unknown; args?: unknown };
    try {
      message = JSON.parse(String(data)) as typeof message;
    } catch {
      return;
    }
    const { id, tool, args } = message;
    if (typeof id !== 'number' || typeof tool !== 'string') return;
    queue = queue.then(async () => {
      let reply: object;
      try {
        reply = { id, ok: true, result: await run(tool, args) };
      } catch (e) {
        reply = { id, ok: false, error: (e as Error).message };
      }
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(reply));
    });
  }

  function open(): void {
    timer = 0;
    const ws = new WebSocket(`ws://127.0.0.1:${port}`);
    socket = ws;
    ws.onopen = () => {
      wait = RETRY;
      show('on');
    };
    ws.onmessage = ({ data }) => answer(ws, data);
    ws.onclose = () => {
      if (socket !== ws) return;
      socket = undefined;
      show('waiting');
      timer = window.setTimeout(open, wait);
      wait = Math.min(MAX_RETRY, wait * 2);
    };
  }

  function close(): void {
    clearTimeout(timer);
    timer = 0;
    const ws = socket;
    socket = undefined;
    ws?.close();
  }

  const assistant: Assistant = {
    get status() { return status; },
    sync() {
      const { enabled, port: wanted } = env.assistant;
      if (!enabled) {
        close();
        show('off');
        return;
      }
      if (wanted === port && (socket || timer)) return;
      close();
      port = wanted;
      wait = RETRY;
      show('waiting');
      open();
    },
  };
  return assistant;
}

/** Caja de los ajustes: encenderlo, el puerto y cómo se añade el servidor al asistente. */
export function createAssistantSettings(env: Environment, assistant: Assistant, changed: () => void): Control {
  const on = make('input', '');
  on.type = 'checkbox';
  const port = make('input', 'port');
  port.type = 'number';
  port.min = '1024';
  port.max = '65535';
  tag(port, 'label', 'assistant.port');
  const save = () => {
    const value = Number(port.value);
    env.assistant = { enabled: on.checked, port: Number.isInteger(value) && value >= 1024 && value <= 65535 ? value : env.assistant.port };
    changed();
    assistant.sync();
  };
  on.onchange = save;
  port.onchange = save;
  const status = make('span', 'assistant-status');
  status.setAttribute('role', 'status');
  const command = make('code', 'command');
  command.textContent = COMMAND;
  const control: Control = {
    el: make('section', 'box assistant', make('h3', '', text('assistant')),
      make('label', 'line', on, text('assistant.connect')),
      make('div', 'line', text('assistant.port'), port), status,
      text('assistant.tip', 'dim'), command, text('assistant.more', 'dim')),
    refresh() {
      on.checked = env.assistant.enabled;
      if (document.activeElement !== port) port.value = String(env.assistant.port);
      status.textContent = t(`assistant.${assistant.status}`, { port: env.assistant.port });
      status.dataset.status = assistant.status;
    },
  };
  assistant.onStatus = control.refresh;
  return control;
}
