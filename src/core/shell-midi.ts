import { shell } from './shell.ts';

/**
 * Los equipos MIDI del sistema en la aplicación de escritorio, donde la ventana no los da (macOS y Linux). Tienen lo que la página
 * usa de Web MIDI, sobre las órdenes de `desktop/src/midi`, así que el resto no nota la diferencia.
 */
interface Listed { id: string; name: string; input: boolean }
/** Lo que avisa el sistema: los equipos que hay ahora, o algo que ha llegado de uno. */
type Heard = { ports: Listed[] } | { port: string; data: number[]; at: number };

class ShellPort {
  state = 'connected';
  constructor(readonly id: string, readonly name: string) {}
}
class ShellInput extends ShellPort {
  onmidimessage: ((e: { data: Uint8Array; timeStamp: number }) => void) | null = null;
}
class ShellOutput extends ShellPort {
  constructor(id: string, name: string, readonly send: (data: readonly number[], time?: number) => void) { super(id, name); }
}

/** Lo que hay que sumar al reloj del sistema para tener el de la página: de unas cuantas preguntas, la que menos ha tardado. */
async function measureShift(): Promise<number> {
  let [best, shift] = [Infinity, 0];
  for (let i = 0; i < 8; i++) {
    const before = performance.now();
    const there = await shell!.invoke<number>('midi_now');
    const after = performance.now();
    if (after - before < best) [best, shift] = [after - before, (before + after) / 2 - there];
  }
  return shift;
}

async function open() {
  const inputs = new Map<string, ShellInput>();
  const outputs = new Map<string, ShellOutput>();
  const access = { inputs, outputs, onstatechange: null as (() => void) | null };
  const shift = await measureShift();

  /** Lo que se manda de una vez va junto: así llega en su orden. */
  let waiting: { port: string; data: number[]; at: number | null }[] = [];
  const flush = () => {
    void shell!.invoke('midi_send', { messages: waiting }).catch(console.error);
    waiting = [];
  };
  const makeOutput = ({ id, name }: Listed) => new ShellOutput(id, name, (data, time) => {
    if (waiting.length === 0) queueMicrotask(flush);
    waiting.push({ port: id, data: [...data], at: time ? time - shift : null });
  });

  function update<T extends ShellPort>(known: Map<string, T>, now: Listed[], make: (port: Listed) => T): void {
    for (const [id, port] of known) {
      if (now.some((p) => p.id === id && p.name === port.name)) continue;
      port.state = 'disconnected';
      known.delete(id);
    }
    for (const port of now) if (!known.has(port.id)) known.set(port.id, make(port));
  }
  const show = (ports: Listed[]) => {
    update(inputs, ports.filter((p) => p.input), ({ id, name }) => new ShellInput(id, name));
    update(outputs, ports.filter((p) => !p.input), makeOutput);
  };
  addEventListener('desktop-midi', (e) => {
    const heard = (e as CustomEvent<Heard>).detail;
    if ('ports' in heard) {
      show(heard.ports);
      access.onstatechange?.();
    } else inputs.get(heard.port)?.onmidimessage?.({ data: Uint8Array.from(heard.data), timeStamp: heard.at + shift });
  });
  show(await shell!.invoke<Listed[]>('midi_open'));
  return access;
}

/** Pone Web MIDI, si la ventana no lo tiene. */
export function installMidi(nav: Navigator = navigator): void {
  if (!shell || 'requestMIDIAccess' in nav) return;
  let access: ReturnType<typeof open> | undefined;
  Object.defineProperty(nav, 'requestMIDIAccess', {
    value: async () => {
      try {
        return await (access ??= open());
      } catch (e) {
        access = undefined;
        throw new DOMException(String(e), 'NotSupportedError');
      }
    },
  });
}
