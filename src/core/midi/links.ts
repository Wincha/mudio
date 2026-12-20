import { parseTarget } from '../automation.ts';
import type { MidiMessage } from './messages.ts';

/** Un mando de un equipo MIDI que mueve uno de mudio. */
export interface Link {
  /** De 0 a 15. */
  channel: number;
  control: number;
  /** Identificador del de mudio. Ver `automation.ts`. */
  target: string;
}

const SUSTAIN = 64;
/** Desde aquí no son mandos, sino órdenes, como callar todo. */
const ORDERS = 120;

const whole = (x: unknown, max: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;

/** Lee unos enlaces que pueden venir de cualquier sitio. */
export function readLinks(raw: unknown): Link[] {
  const found = new Map<string, Link>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const { channel, control, target } = (item ?? {}) as Partial<Link>;
    if (!whole(channel, 15) || !whole(control, ORDERS - 1) || typeof target !== 'string' || !parseTarget(target)) continue;
    found.set(target, { channel: channel!, control: control!, target });
  }
  return [...found.values()];
}

/** Los enlaces entre los mandos de los equipos y los de mudio. */
export class Links {
  list: Link[] = [];
  /** Uno del equipo ha movido a este, de 0 a 1. */
  onMove: (id: string, value: number) => void = () => {};
  /** Ha cambiado la lista. */
  onChange: () => void = () => {};
  private waiting?: string;

  /** El próximo que se mueva en un equipo queda enlazado a este. Sin él, deja de esperar. */
  learn(target: string | undefined): void { this.waiting = target; }

  /** Dice si el mensaje era de un mando enlazado. */
  receive(message: MidiMessage): boolean {
    if (message.type !== 'control' || message.control === SUSTAIN || message.control >= ORDERS) return false;
    const { channel, control, value } = message;
    if (this.waiting !== undefined) {
      const target = this.waiting;
      this.waiting = undefined;
      this.list = [...this.list.filter((l) => l.target !== target), { channel, control, target }];
      this.onChange();
    }
    const mine = this.list.filter((l) => l.channel === channel && l.control === control);
    // En los pilotos, 1 es callado, y en los equipos el valor alto es encendido.
    for (const { target } of mine) this.onMove(target, target.endsWith('.muted') ? 1 - value / 127 : value / 127);
    return mine.length > 0;
  }

  remove(target: string): void { this.rename((id) => (id === target ? undefined : id)); }

  /** Como `Song.renameLanes`. */
  rename(to: (id: string) => string | undefined): void {
    const next = this.list.flatMap((l) => {
      const target = to(l.target);
      return target === undefined ? [] : [target === l.target ? l : { ...l, target }];
    });
    if (next.length === this.list.length && next.every((l, i) => l === this.list[i])) return;
    this.list = next;
    this.onChange();
  }
}
