/**
 * Un equipo MIDI de mentira, por cable y por Bluetooth, para probar sin tener ninguno. Se hace pasar por lo que da el
 * navegador (`requestMIDIAccess` y `navigator.bluetooth`), así que todo lo demás es el código de verdad.
 *
 * En los tests de navegador: `page.addInitScript(installFakeMidi)` y luego `window.fakeMidi`. La función no puede
 * usar nada de fuera, porque viaja a la página como texto. En los unitarios: `installFakeMidi({})`.
 */
export interface FakeMidi {
  /** Enchufa uno. Por cable trae entrada y salida. */
  plug(name: string): void;
  unplug(name: string): void;
  /** Lo que se toca en él, en bytes. */
  play(name: string, ...data: number[]): void;
  /**
   * Lo mismo, con la hora a la que llegó (como `performance.now()`): la que da un equipo de verdad aunque el
   * navegador lo entregue tarde. Solo por cable.
   */
  playAt(name: string, time: number, ...data: number[]): void;
  /** Lo que ha recibido, y a qué hora tiene que sonar, como `performance.now()`. */
  received: { name: string; data: number[]; time: number }[];
  /** El que hay cerca por Bluetooth. Es el que se elige en la ventana del navegador. */
  nearby(name: string): void;
  /** Un paquete tal cual, para los que traen varios mensajes. */
  packet(name: string, ...bytes: number[]): void;
  /** Se aleja: se corta la conexión. Con `back`, se puede volver a conectar. */
  lose(name: string, back: boolean): void;
  /** Si el usuario dice que no al permiso. */
  refuse: boolean;
  /** Veces que se ha pedido permiso. */
  asked: number;
  /** El objeto que hace de `navigator`. */
  navigator: object;
}

export function installFakeMidi(target?: object): FakeMidi {
  const SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
  const CHARACTERISTIC = '7772e5db-3868-4112-a1a9-f2669d106bf3';
  const nav = target ?? navigator;
  const inputs = new Map<string, EventTarget & Record<string, unknown>>();
  const outputs = new Map<string, object>();
  let access: (EventTarget & Record<string, unknown>) | undefined;

  const loose = (fields: object) => Object.assign(new EventTarget(), fields) as EventTarget & Record<string, unknown>;
  const event = (type: string, fields: object) => Object.assign(new Event(type), fields);
  /** Avisa a los `addEventListener` y al `on…`. */
  const tell = (to: (EventTarget & Record<string, unknown>) | undefined, type: string, fields: object, time?: number) => {
    if (!to) return;
    const e = event(type, fields);
    // Es de solo lectura: no vale con `Object.assign`.
    if (time !== undefined) Object.defineProperty(e, 'timeStamp', { value: time });
    (to[`on${type}`] as ((e: Event) => void) | null | undefined)?.(e);
    to.dispatchEvent(e);
  };
  const refused = () => new DOMException('Permission denied', 'NotAllowedError');

  interface Device {
    name: string;
    near: boolean;
    characteristic: EventTarget & Record<string, unknown>;
    device: EventTarget & Record<string, unknown>;
    connected: boolean;
    clock: number;
  }
  const radio = new Map<string, Device>();

  function makeDevice(name: string): Device {
    const d = { name, near: true, connected: false, clock: 1000 } as Device;
    let writing = false;
    let listening = false;
    d.characteristic = loose({
      uuid: CHARACTERISTIC,
      value: undefined,
      async startNotifications() {
        listening = true;
        return d.characteristic;
      },
      async readValue() { return new DataView(new ArrayBuffer(0)); },
      async writeValueWithoutResponse(bytes: Uint8Array) {
        // Como el de verdad: de una en una.
        if (writing) throw new DOMException('GATT operation already in progress.', 'NetworkError');
        if (!d.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
        writing = true;
        await new Promise((done) => setTimeout(done, 1));
        writing = false;
        // Cabecera, hora, y el mensaje.
        api.received.push({ name, data: [...bytes].slice(2), time: performance.now() });
      },
    });
    d.device = loose({
      id: `ble-${name}`, name,
      gatt: {
        get connected() { return d.connected; },
        async connect() {
          if (!d.near) throw new DOMException('Device is out of range', 'NetworkError');
          d.connected = true;
          return this;
        },
        disconnect() {
          if (!d.connected) return;
          d.connected = false;
          listening = false;
          tell(d.device, 'gattserverdisconnected', {});
        },
        async getPrimaryService(uuid: string) {
          if (uuid !== SERVICE) throw new DOMException('No service', 'NotFoundError');
          return {
            async getCharacteristic(id: string) {
              if (id !== CHARACTERISTIC) throw new DOMException('No characteristic', 'NotFoundError');
              return d.characteristic;
            },
          };
        },
      },
    });
    Object.assign(d, {
      notify(bytes: number[]) {
        if (!d.connected || !listening) return;
        d.characteristic.value = new DataView(Uint8Array.from(bytes).buffer);
        tell(d.characteristic, 'characteristicvaluechanged', {});
      },
    });
    return d;
  }
  const notify = (name: string, bytes: number[]) => (radio.get(name) as unknown as { notify(b: number[]): void }).notify(bytes);

  const api: FakeMidi = {
    received: [], refuse: false, asked: 0, navigator: nav,
    plug(name) {
      const input = loose({
        id: `in-${name}`, name, manufacturer: '', type: 'input', state: 'connected', connection: 'closed', onmidimessage: null,
        async open() { return input; },
        async close() { return input; },
      });
      const output = {
        id: `out-${name}`, name, manufacturer: '', type: 'output', state: 'connected',
        send(data: Iterable<number>, time = 0) {
          const bytes = [...data];
          if (bytes.length === 0 || bytes[0] < 0x80) throw new TypeError('Running status is not allowed');
          if (output.state !== 'connected') throw new DOMException('Disconnected', 'InvalidStateError');
          api.received.push({ name, data: bytes, time: time || performance.now() });
        },
      };
      inputs.set(`in-${name}`, input);
      outputs.set(output.id, output);
      tell(access, 'statechange', { port: input });
      tell(access, 'statechange', { port: output });
    },
    unplug(name) {
      const [input, output] = [inputs.get(`in-${name}`), outputs.get(`out-${name}`) as { state: string }];
      if (!input) return;
      input.state = output.state = 'disconnected';
      inputs.delete(`in-${name}`);
      outputs.delete(`out-${name}`);
      tell(access, 'statechange', { port: input });
    },
    play(name, ...data) {
      const input = inputs.get(`in-${name}`);
      if (input) return tell(input, 'midimessage', { data: Uint8Array.from(data) });
      const ms = Math.round(performance.now()) & 0x1fff;
      notify(name, [0x80 | (ms >> 7), 0x80 | (ms & 0x7f), ...data]);
    },
    playAt(name, time, ...data) {
      tell(inputs.get(`in-${name}`), 'midimessage', { data: Uint8Array.from(data) }, time);
    },
    nearby(name) { if (!radio.has(name)) radio.set(name, makeDevice(name)); },
    packet(name, ...bytes) { notify(name, bytes); },
    lose(name, back) {
      const d = radio.get(name)!;
      d.near = back;
      (d.device.gatt as { disconnect(): void }).disconnect();
    },
  };

  const define = (key: string, value: unknown) => Object.defineProperty(nav, key, { value, configurable: true, writable: true });
  define('requestMIDIAccess', async () => {
    api.asked++;
    if (api.refuse) throw refused();
    return access ??= loose({ inputs, outputs, onstatechange: null, sysexEnabled: false });
  });
  define('permissions', { query: async () => ({ state: api.refuse ? 'denied' : 'granted' }) });
  define('bluetooth', {
    async requestDevice() {
      api.asked++;
      const found = [...radio.values()].find((d) => d.near && !d.connected);
      if (api.refuse || !found) throw new DOMException('User cancelled the requestDevice() chooser.', 'NotFoundError');
      return found.device;
    },
  });
  if (!target) (window as unknown as { fakeMidi: FakeMidi }).fakeMidi = api;
  return api;
}
