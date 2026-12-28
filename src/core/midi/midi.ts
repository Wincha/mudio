import { BLE_CHARACTERISTIC, BLE_SERVICE, BleClock, createBleDecoder, encodeBle } from './ble.ts';
import type { Traffic } from './log.ts';
import { parseMidi, type MidiMessage } from './messages.ts';

export type MidiKind = 'cable' | 'bluetooth';

export interface MidiPort {
  id: string;
  name: string;
  kind: MidiKind;
}

export interface MidiOutput extends MidiPort {
  /** `time`: cuándo tiene que sonar, como `performance.now()`. Por defecto, ya. */
  send(data: readonly number[], time?: number): void;
}

export interface MidiEvent {
  message: MidiMessage;
  input: MidiPort;
  /** Cuándo se tocó, como `performance.now()`. */
  time: number;
}

// Web Bluetooth, que TypeScript no conoce. Solo lo que se usa.
interface Characteristic extends EventTarget {
  value?: DataView;
  startNotifications(): Promise<unknown>;
  readValue(): Promise<DataView>;
  writeValueWithoutResponse(data: BufferSource): Promise<void>;
}
interface BluetoothDevice extends EventTarget {
  id: string;
  name?: string;
  gatt: {
    connected: boolean;
    connect(): Promise<{ getPrimaryService(id: string): Promise<{ getCharacteristic(id: string): Promise<Characteristic> }> }>;
    disconnect(): void;
  };
}
type BluetoothNavigator = Navigator & {
  bluetooth?: { requestDevice(options: { filters: { services: string[] }[] }): Promise<BluetoothDevice> };
};

interface Wireless { input: MidiPort; output: MidiOutput; device: BluetoothDevice; close(): void }

/** Esperas antes de cada intento de recuperar un equipo Bluetooth, en ms. */
const RETRIES = [300, 1000, 2000, 4000, 8000, 15000];

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Los equipos MIDI: por cable, con lo que trae el navegador; por Bluetooth, hablando con ellos directamente. */
export class Midi {
  onMessage: (event: MidiEvent) => void = () => {};
  /** Se ha conectado o desconectado algo. */
  onChange: () => void = () => {};
  /** Algo ha llegado de ese equipo. */
  onActivity: (id: string) => void = () => {};
  /** Todo lo que entra y todo lo que sale, tal cual, también lo que aquí no se usa. */
  onTraffic: (traffic: Traffic) => void = () => {};
  /** Uno ha desaparecido, y lo que estuviera pulsado no se va a soltar. Con su nombre, si no lo ha quitado el usuario. */
  onLost: (name?: string) => void = () => {};
  private access?: MIDIAccess;
  private readonly wired = new Map<MIDIInput, MidiPort>();
  private readonly wireless = new Map<string, Wireless>();
  private readonly returning = new Map<string, string>();

  constructor(private readonly nav: Navigator = navigator, private readonly retries: readonly number[] = RETRIES) {}

  get supports() {
    return { cable: 'requestMIDIAccess' in this.nav, bluetooth: Boolean((this.nav as BluetoothNavigator).bluetooth) };
  }
  /** Si ya hay permiso para los de cable. */
  get cable(): boolean { return this.access !== undefined; }
  get inputs(): MidiPort[] { return [...this.wired.values(), ...[...this.wireless.values()].map((w) => w.input)]; }
  get outputs(): MidiOutput[] {
    const wired = [...this.access?.outputs.values() ?? []].filter((o) => o.state === 'connected').map((o): MidiOutput => ({
      id: o.id, name: o.name ?? '', kind: 'cable',
      send: (data, time) => {
        // Se ha podido desenchufar entre medias.
        if (o.state !== 'connected') return;
        o.send([...data], time);
        this.sent(o.name ?? '', data, time);
      },
    }));
    return [...wired, ...[...this.wireless.values()].map(({ output }): MidiOutput => ({
      ...output,
      send: (data, time) => {
        output.send(data, time);
        this.sent(output.name, data, time);
      },
    }))];
  }
  private sent(name: string, data: readonly number[], time = performance.now()): void {
    this.onTraffic({ out: true, name, data, time });
  }
  /** Los de Bluetooth que se han cortado y se están volviendo a conectar. */
  get reconnecting(): MidiPort[] { return [...this.returning].map(([id, name]) => ({ id, name, kind: 'bluetooth' })); }

  /** Si se puede conectar sin que el navegador pregunte nada. */
  async allowed(): Promise<boolean> {
    if (!this.supports.cable) return false;
    try {
      return (await this.nav.permissions.query({ name: 'midi' as PermissionName })).state === 'granted';
    } catch {
      // Firefox puede no conocerlo, y con el permiso ya dado tampoco pregunta.
      return true;
    }
  }

  /** Pide permiso y conecta todos los que haya, y los que se enchufen después. */
  async connectCable(): Promise<void> {
    if (this.access) return;
    if (!this.supports.cable) throw new DOMException('Web MIDI', 'NotSupportedError');
    const access = await this.nav.requestMIDIAccess();
    if (this.access) return;
    this.access = access;
    access.onstatechange = () => this.readWired();
    this.readWired();
  }

  private readWired(): void {
    const now = [...this.access!.inputs.values()].filter((i) => i.state === 'connected');
    const lost: string[] = [];
    for (const [input, { name }] of this.wired) {
      if (now.includes(input)) continue;
      input.onmidimessage = null;
      this.wired.delete(input);
      lost.push(name);
    }
    for (const input of now) {
      if (this.wired.has(input)) continue;
      const port: MidiPort = { id: input.id, name: input.name ?? '', kind: 'cable' };
      this.wired.set(input, port);
      input.onmidimessage = (e) => { if (e.data) this.receive(e.data, port, e.timeStamp); };
    }
    for (const name of lost) this.onLost(name);
    this.onChange();
  }

  /** Deja elegir uno en la ventana del navegador y lo conecta. Hay que llamarlo desde un gesto del usuario. */
  async connectBluetooth(): Promise<void> {
    const { bluetooth } = this.nav as BluetoothNavigator;
    if (!bluetooth) throw new DOMException('Web Bluetooth', 'NotSupportedError');
    const device = await bluetooth.requestDevice({ filters: [{ services: [BLE_SERVICE] }] });
    if (this.wireless.has(device.id)) return;
    const name = device.name || 'Bluetooth';
    this.returning.delete(device.id);
    const open = () => this.openWireless(device, name);
    device.addEventListener('gattserverdisconnected', () => {
      // Al quitarlo a mano ya no está, y no hay que recuperarlo.
      if (!this.drop(device.id)) return;
      this.onLost(name);
      void this.recover(device.id, name, open);
    });
    await open();
  }

  private async openWireless(device: BluetoothDevice, name: string): Promise<void> {
    const server = await device.gatt.connect();
    const characteristic = await (await server.getPrimaryService(BLE_SERVICE)).getCharacteristic(BLE_CHARACTERISTIC);
    const port: MidiPort = { id: device.id, name, kind: 'bluetooth' };
    const decode = createBleDecoder();
    const clock = new BleClock();
    const listen = () => {
      if (!characteristic.value) return;
      const { buffer, byteOffset, byteLength } = characteristic.value;
      const arrival = performance.now();
      for (const { time, data } of decode(new Uint8Array(buffer, byteOffset, byteLength))) this.receive(data, port, clock.toLocal(time, arrival));
    };
    characteristic.addEventListener('characteristicvaluechanged', listen);
    await characteristic.startNotifications();
    // Se ha podido cortar mientras tanto.
    if (!device.gatt.connected) throw new DOMException('GATT Server is disconnected.', 'NetworkError');
    this.wireless.set(device.id, { input: port, output: { ...port, send: createBleSender(characteristic) }, device,
      close: () => characteristic.removeEventListener('characteristicvaluechanged', listen) });
    this.onChange();
  }

  private async recover(id: string, name: string, open: () => Promise<void>): Promise<void> {
    this.returning.set(id, name);
    this.onChange();
    for (const ms of this.retries) {
      await wait(ms);
      if (!this.returning.has(id)) return;
      try {
        await open();
        break;
      } catch {
        // Apagado o lejos: se vuelve a probar.
      }
    }
    if (this.returning.delete(id)) this.onChange();
  }

  /** Quita un equipo Bluetooth, o deja de buscarlo. */
  forget(id: string): void {
    this.returning.delete(id);
    const known = this.drop(id);
    if (known) {
      known.device.gatt.disconnect();
      this.onLost();
    }
    this.onChange();
  }

  private drop(id: string): Wireless | undefined {
    const known = this.wireless.get(id);
    this.wireless.delete(id);
    known?.close();
    return known;
  }

  private receive(data: Uint8Array, input: MidiPort, time: number): void {
    this.onTraffic({ out: false, name: input.name, data: [...data], time });
    const message = parseMidi(data);
    if (!message) return;
    this.onActivity(input.id);
    this.onMessage({ message, input, time });
  }
}

/** Por Bluetooth solo se puede enviar de uno en uno, y sin fecha: lo que es para luego, espera aquí. */
function createBleSender(to: Characteristic): MidiOutput['send'] {
  const queue: number[][] = [];
  let busy = false;
  async function flush(): Promise<void> {
    if (busy) return;
    busy = true;
    for (let data = queue.shift(); data; data = queue.shift()) {
      try {
        await to.writeValueWithoutResponse(encodeBle(data, performance.now()));
      } catch {
        // Se ha desconectado: lo pendiente ya no tiene a quién llegar.
        queue.length = 0;
      }
    }
    busy = false;
  }
  const push = (data: readonly number[]) => {
    queue.push([...data]);
    void flush();
  };
  return (data, time = 0) => {
    const ms = time - performance.now();
    if (ms > 1) setTimeout(push, ms, data);
    else push(data);
  };
}
