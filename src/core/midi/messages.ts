/** Los mensajes MIDI que entiende mudio. `channel`, de 0 a 15. */
export type MidiMessage =
  | { type: 'on'; channel: number; note: number; velocity: number }
  | { type: 'off'; channel: number; note: number }
  /** Lo que se aprieta una tecla ya pulsada, o un plato al agarrarlo. */
  | { type: 'pressure'; channel: number; note: number; value: number }
  | { type: 'control'; channel: number; control: number; value: number }
  /** La rueda de tono, de -1 a 1. */
  | { type: 'bend'; channel: number; value: number };

const CENTER = 8192;

/** Cuántos datos lleva detrás un mensaje. Los largos del fabricante no tienen una cantidad fija. */
export function dataLength(status: number): number {
  if (status < 0xf0) return status >= 0xc0 && status < 0xe0 ? 1 : 2;
  return { 0xf1: 1, 0xf2: 2, 0xf3: 1 }[status] ?? 0;
}

/** Un mensaje entero. Lo que aquí no sirve (reloj, programas, fabricante) no devuelve nada. */
export function parseMidi(data: Uint8Array): MidiMessage | undefined {
  const [status, a, b] = data;
  if (data.length < 3 || status < 0x80 || status >= 0xf0) return undefined;
  const channel = status & 0xf;
  switch (status >> 4) {
    case 0x8: return { type: 'off', channel, note: a };
    // Con fuerza 0 también es soltar.
    case 0x9: return b === 0 ? { type: 'off', channel, note: a } : { type: 'on', channel, note: a, velocity: b };
    case 0xa: return { type: 'pressure', channel, note: a, value: b };
    case 0xb: return { type: 'control', channel, control: a, value: b };
    case 0xe: {
      const v = (b << 7 | a) - CENTER;
      return { type: 'bend', channel, value: v / (v > 0 ? CENTER - 1 : CENTER) };
    }
    default: return undefined;
  }
}

const seven = (v: number) => Math.min(Math.max(Math.round(v), 0), 127);

export const noteOn = (channel: number, note: number, velocity: number) => [0x90 | channel, seven(note), Math.max(seven(velocity), 1)];
export const noteOff = (channel: number, note: number) => [0x80 | channel, seven(note), 64];
export const notePressure = (channel: number, note: number, value: number) => [0xa0 | channel, seven(note), seven(value)];
export const controlChange = (channel: number, control: number, value: number) => [0xb0 | channel, seven(control), seven(value)];
export function pitchBend(channel: number, value: number): number[] {
  const v = CENTER + Math.round(Math.min(Math.max(value, -1), 1) * (value > 0 ? CENTER - 1 : CENTER));
  return [0xe0 | channel, v & 0x7f, v >> 7];
}
