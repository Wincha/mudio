import { isSwitch, parseTarget } from '../automation.ts';
import type { MidiMessage } from './messages.ts';

/** Un mando, un botón o una nota de un equipo MIDI que mueve algo de mudio. */
export interface Link {
  /** De 0 a 15. */
  channel: number;
  /** El número del mando o, si es un pad o una tecla, el de la nota. Uno de los dos. */
  control?: number;
  note?: number;
  /** Identificador de lo de mudio: un mando (ver `automation.ts`) o una orden (`do.play`). */
  target: string;
}

/** Lo que se puede pedir desde un equipo, además de mover mandos. Se guardan por nombre: solo se añade. */
export const ORDERS = ['play', 'stop', 'record', 'silence', 'previous', 'next', 'bank1', 'bank2', 'bank3', 'bank4',
  'scene1', 'scene2', 'scene3', 'scene4', 'scene5', 'scene6', 'scene7', 'scene8',
  'undo', 'redo', 'metronome', 'mode', 'tap', 'setNext', 'setBack'] as const;
export type Order = (typeof ORDERS)[number];
export const orderTarget = (order: Order) => `do.${order}`;
export const orderOf = (target: string): Order | undefined => ORDERS.find((o) => orderTarget(o) === target);

const SUSTAIN = 64;
/** Desde aquí no son mandos, sino órdenes, como callar todo. */
const MODES = 120;
/** Lo que dura como mucho un toque, en milisegundos. Más es mantenerlo. */
const TAP = 300;

const whole = (x: unknown, max: number) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;

/** Lee unos enlaces que pueden venir de cualquier sitio. Los de los mandos son de la canción; los de las órdenes (`orders`), del programa. */
export function readLinks(raw: unknown, orders = false): Link[] {
  const found = new Map<string, Link>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const { channel, control, note, target } = (item ?? {}) as Partial<Link>;
    if (!whole(channel, 15) || typeof target !== 'string' || !(orders ? orderOf(target) : parseTarget(target))) continue;
    if (whole(control, MODES - 1)) found.set(target, { channel: channel!, control: control!, target });
    else if (whole(note, 127)) found.set(target, { channel: channel!, note: note!, target });
  }
  return [...found.values()];
}

/** De dónde viene un mensaje y cuánto vale, si es de algo que se puede enlazar. */
function sourceOf(m: MidiMessage): { from: Omit<Link, 'target'>; value: number; down: boolean } | undefined {
  if (m.type === 'on') return { from: { channel: m.channel, note: m.note }, value: m.velocity, down: true };
  if (m.type === 'off') return { from: { channel: m.channel, note: m.note }, value: 0, down: false };
  if (m.type !== 'control' || m.control === SUSTAIN || m.control >= MODES) return undefined;
  return { from: { channel: m.channel, control: m.control }, value: m.value, down: m.value >= 64 };
}

/** Los enlaces entre lo de los equipos y lo de mudio. */
export class Links {
  list: Link[] = [];
  /** Uno del equipo ha movido a este, de 0 a 1. */
  onMove: (id: string, value: number) => void = () => {};
  /** Se ha pedido algo desde el equipo. */
  onOrder: (order: Order) => void = () => {};
  /** Ha cambiado la lista. */
  onChange: () => void = () => {};
  /** Cómo está ahora uno, de 0 a 1. */
  valueOf: (id: string) => number | undefined = () => undefined;
  private waiting?: string;
  /** Los del equipo de los que se sabe algo, y si están pulsados. */
  private readonly down = new Map<string, boolean>();
  /** Cómo estaba lo que se ha pulsado, y desde cuándo. */
  private readonly before = new Map<string, { value: number; since: number }>();

  /** Lo próximo que se mueva o se pulse en un equipo queda enlazado a este. Sin él, deja de esperar. */
  learn(target: string | undefined): void { this.waiting = target; }

  /** Dice si el mensaje era de algo enlazado. `time`, cuándo ha llegado, en milisegundos. */
  receive(message: MidiMessage, time = 0): boolean {
    const source = sourceOf(message);
    if (!source) return false;
    const { from, value, down } = source;
    const learnt = message.type === 'off' ? undefined : this.waiting;
    if (learnt !== undefined) {
      this.waiting = undefined;
      this.list = [...this.list.filter((l) => l.target !== learnt), { ...from, target: learnt }];
      this.onChange();
    }
    const key = JSON.stringify(from);
    const was = this.down.get(key);
    this.down.set(key, down);
    const mine = this.list.filter((l) => l.channel === from.channel && l.control === from.control && l.note === from.note);
    for (const { target } of mine) {
      const order = orderOf(target);
      if (order) {
        // Enlazarla no es pedirla.
        if (down && !was && target !== learnt) this.onOrder(order);
      } else if (isSwitch(target)) this.flip(target, down, was, time);
      else if (from.note === undefined) this.onMove(target, value / 127);
      else this.hold(target, down, value / 127, time);
    }
    return mine.length > 0;
  }

  /** Un botón: un toque lo cambia, y mantenido, solo mientras se pulsa. Vale para los que vuelven solos y para los que se quedan. */
  private flip(target: string, down: boolean, was: boolean | undefined, time: number): void {
    // En los pilotos, 1 es callado, y en los equipos el valor alto es encendido.
    const off = Number(target.endsWith('.muted'));
    if (down) {
      if (!was) this.hold(target, true, (this.valueOf(target) ?? off) >= 0.5 ? 0 : 1, time);
    } else if (was === undefined) this.onMove(target, off);
    else if (was && time - (this.before.get(target)?.since ?? time) > TAP) this.hold(target, false, 0, time);
  }

  /** Lo pone mientras se pulsa, y al soltar lo deja como estaba. */
  private hold(target: string, down: boolean, value: number, time: number): void {
    const before = this.before.get(target);
    this.before.delete(target);
    if (down) this.before.set(target, { value: this.valueOf(target) ?? 0, since: time });
    if (down) this.onMove(target, value);
    else if (before) this.onMove(target, before.value);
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
