import { dataLength } from './messages.ts';

/** El servicio y la característica de MIDI por Bluetooth, iguales en todos los equipos. */
export const BLE_SERVICE = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
export const BLE_CHARACTERISTIC = '7772e5db-3868-4112-a1a9-f2669d106bf3';

/** La hora del equipo va en milisegundos y vuelve a empezar al llegar aquí. */
const WRAP = 8192;

export interface TimedMessage { time: number; data: Uint8Array }

/**
 * Parte los paquetes en mensajes. Cada paquete lleva una cabecera con la parte alta de la hora, y delante de cada
 * mensaje va la baja; si se repite el estado, puede faltar. Los mensajes largos del fabricante, que pueden ocupar
 * varios paquetes, se saltan.
 */
export function createBleDecoder(): (packet: Uint8Array) => TimedMessage[] {
  let long = false;
  return (packet) => {
    const messages: TimedMessage[] = [];
    if (packet.length < 2 || packet[0] < 0x80) return messages;
    let high = packet[0] & 0x3f;
    let low = 0;
    let status = 0;
    const add = (...data: number[]) => messages.push({ time: (high << 7 | low) % WRAP, data: Uint8Array.from(data) });
    for (let i = 1; i < packet.length;) {
      if (packet[i] >= 0x80) {
        const next = packet[i++] & 0x7f;
        if (next < low) high++;
        low = next;
        if (packet[i] >= 0x80) {
          const now = packet[i++];
          // El reloj puede ir en medio de cualquier cosa, y no la interrumpe.
          if (now >= 0xf8) {
            add(now);
            continue;
          }
          long = now === 0xf0;
          status = long || now === 0xf7 ? 0 : now;
        }
      }
      if (i >= packet.length) break;
      if (long || !status) {
        if (packet[i] < 0x80) i++;
        continue;
      }
      const data = packet.subarray(i, i + dataLength(status));
      if (data.length < dataLength(status)) break;
      if (data.some((b) => b >= 0x80)) {
        status = 0;
        continue;
      }
      add(status, ...data);
      i += data.length;
      // Los del sistema no se repiten.
      if (status >= 0xf0) status = 0;
    }
    return messages;
  };
}

/** Un paquete con un solo mensaje. `ms`, la hora de quien lo envía. */
export function encodeBle(data: readonly number[], ms: number): Uint8Array<ArrayBuffer> {
  const time = Math.floor(ms) % WRAP;
  return Uint8Array.from([0x80 | time >> 7, 0x80 | time & 0x7f, ...data]);
}

/** Lo que puede llegar tarde un paquete, en ms. Con más, es que la hora del equipo no vale. */
const LATE = 60;
const WINDOW = 5000;

/**
 * Pasa la hora del equipo a la de aquí. La radio entrega los paquetes a saltos: el que menos ha tardado dice cuánto
 * se llevan los dos relojes, y con eso las notas conservan el ritmo con el que se tocaron.
 */
export class BleClock {
  private device = 0;
  private arrival = -Infinity;
  // La menor diferencia en dos ventanas seguidas, para olvidar lo viejo: los relojes no van exactamente igual.
  private current = Infinity;
  private previous = Infinity;
  private since = 0;

  toLocal(time: number, arrival: number): number {
    if (this.arrival === -Infinity) {
      this.device = time;
    } else {
      const guess = this.device + arrival - this.arrival;
      this.device = time + WRAP * Math.round((guess - time) / WRAP);
    }
    this.arrival = arrival;
    const offset = arrival - this.device;
    if (offset - Math.min(this.current, this.previous) > LATE) {
      this.current = this.previous = Infinity;
      this.since = arrival;
    } else if (arrival - this.since > WINDOW) {
      this.previous = this.current;
      this.current = Infinity;
      this.since = arrival;
    }
    this.current = Math.min(this.current, offset);
    return this.device + Math.min(this.current, this.previous);
  }
}
