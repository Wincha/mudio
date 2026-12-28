import { noteName } from '../note-name.ts';

/** Un mensaje que ha entrado o ha salido, tal cual. */
export interface Traffic {
  out: boolean;
  /** El equipo. */
  name: string;
  data: readonly number[];
  /** Cuándo llegó o cuándo tiene que sonar, como `performance.now()`. */
  time: number;
}

/** Cómo se llama cada mensaje. Los textos, en `midi.event.<tipo>`. */
export const EVENT_KINDS = ['on', 'off', 'pressure', 'control', 'program', 'channelPressure', 'bend', 'sysex', 'clock', 'start', 'continue', 'stop', 'sensing', 'reset', 'other'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export interface MidiEventText {
  kind: EventKind;
  /** De 1 a 16. Los del sistema no tienen. */
  channel?: number;
  /** Lo que lleva: la nota y su fuerza, el mando y su valor… */
  value: string;
}

const SYSTEM: Record<number, EventKind> = { 0xf0: 'sysex', 0xf8: 'clock', 0xfa: 'start', 0xfb: 'continue', 0xfc: 'stop', 0xfe: 'sensing', 0xff: 'reset' };
/** Lo que se repite sin parar mientras un equipo está encendido o suena: el reloj y «sigo aquí». */
export const isPulse = (data: readonly number[]) => data[0] === 0xf8 || data[0] === 0xfe;

/** Qué dice un mensaje, también los que mudio no usa. */
export function readEvent(data: readonly number[]): MidiEventText {
  const [status = 0, a = 0, b = 0] = data;
  if (status >= 0xf0) return { kind: SYSTEM[status] ?? 'other', value: '' };
  const channel = (status & 0xf) + 1;
  switch (status >> 4) {
    case 0x8: return { kind: 'off', channel, value: noteName(a) };
    case 0x9: return { kind: b === 0 ? 'off' : 'on', channel, value: b === 0 ? noteName(a) : `${noteName(a)} · ${b}` };
    case 0xa: return { kind: 'pressure', channel, value: `${noteName(a)} · ${b}` };
    case 0xb: return { kind: 'control', channel, value: `${a} = ${b}` };
    case 0xc: return { kind: 'program', channel, value: String(a + 1) };
    case 0xd: return { kind: 'channelPressure', channel, value: String(a) };
    case 0xe: return { kind: 'bend', channel, value: String((b << 7 | a) - 8192) };
    default: return { kind: 'other', value: '' };
  }
}

export const hex = (data: readonly number[]) => data.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

/** Lo último que ha pasado por los equipos MIDI. Se apunta siempre: lo que falla se mira después. */
export class MidiLog {
  /** Lo que se repite sin parar llenaría el registro: solo si se pide. */
  pulses = false;
  paused = false;
  onAdd: () => void = () => {};
  private all: Traffic[] = [];

  constructor(private readonly most = 2000) {}

  add(t: Traffic): void {
    if (this.paused || (!this.pulses && isPulse(t.data))) return;
    this.all.push(t);
    // De golpe y no de uno en uno, que obligaría a mover la lista con cada mensaje.
    if (this.all.length >= this.most * 1.5) this.all = this.all.slice(-this.most);
    this.onAdd();
  }
  clear(): void {
    this.all = [];
    this.onAdd();
  }
  /** Los últimos que pasen el filtro, del más viejo al más nuevo. */
  last(count: number, wanted: (t: Traffic) => boolean = () => true): Traffic[] {
    const found: Traffic[] = [];
    for (let i = this.all.length - 1; i >= 0 && found.length < count; i--) if (wanted(this.all[i])) found.push(this.all[i]);
    return found.reverse();
  }
  get names(): string[] { return [...new Set(this.all.map((t) => t.name))]; }
}
