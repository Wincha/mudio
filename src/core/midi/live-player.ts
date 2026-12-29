import { DEFAULT_VELOCITY } from '../notes.ts';
import type { MidiMessage } from './messages.ts';

/** Lo que se toca: un canal. */
export interface Playable {
  noteOn(note: number, options?: { velocity?: number; pressedAt?: number }): void;
  noteOff(note: number, releasedAt?: number): void;
  /** La rueda de tono, de -1 a 1. No se guarda. */
  wheel: number;
}

/** Lo que se golpea: no hay que soltarlo. `choke` lo apaga, como un plato al agarrarlo. */
export interface Hittable { hit(velocity: number, at?: number): void; choke(): void }

/** Cómo responde a la fuerza: con menos ya suena fuerte, tal cual, hay que darle más, o siempre igual. Se guarda por nombre: solo se añade. */
export const TOUCHES = ['normal', 'soft', 'hard', 'fixed'] as const;
export type Touch = (typeof TOUCHES)[number];
/** Lo que se puede transportar el teclado, en semitonos. */
export const TRANSPOSE = 24;
export interface Feel { touch: Touch; transpose: number }

/** La fuerza que suena, de 1 a 127, con la que se ha pulsado. */
export const touched = (velocity: number, touch: Touch) => (touch === 'fixed' ? Math.round(DEFAULT_VELOCITY * 127)
  : Math.max(1, Math.round((velocity / 127) ** { soft: 0.6, normal: 1, hard: 1.6 }[touch] * 127)));

/** Desde esta presión, un plato está agarrado. */
const GRIPPED = 64;
const SUSTAIN = 64;
/** Los dos que piden callar. */
const [ALL_SOUND_OFF, ALL_NOTES_OFF] = [120, 123];

/** Toca con lo que llega de los equipos MIDI. Cada uno de sus canales va por su cuenta, con su pedal y su rueda. */
export class LivePlayer {
  private readonly parts = new Map<number, Part>();
  /** Las notas de cada canal con algo de presión. */
  private readonly pressed = new Set<number>();

  /** `target`, a quién toca un canal MIDI, de 0 a 15; `pads`, a quién golpea una nota suya. Si golpea a alguien, no toca nada más. */
  constructor(private readonly target: (channel: number) => Playable | undefined, private readonly feel: () => Feel = () => ({ touch: 'normal', transpose: 0 }),
    private readonly pads: (channel: number, note: number) => readonly Hittable[] = () => []) {}

  receive(message: MidiMessage, time: number): void {
    const { channel } = message;
    if (message.type === 'pressure') return this.press(channel, message.note, message.value);
    if (message.type === 'on') {
      const hits = this.pads(channel, message.note);
      for (const h of hits) h.hit(touched(message.velocity, this.feel().touch) / 127 / DEFAULT_VELOCITY, time);
      if (hits.length > 0) return;
    }
    let part = this.parts.get(channel);
    if (!part) this.parts.set(channel, part = new Part(() => this.target(channel), this.feel));
    part.receive(message, time);
  }
  /** Al agarrar un plato, la presión salta de golpe. La de un pad de goma sube poco a poco, y esa no apaga nada. */
  private press(channel: number, note: number, value: number): void {
    const key = channel << 7 | note;
    if (value >= GRIPPED && !this.pressed.has(key)) for (const h of this.pads(channel, note)) h.choke();
    if (value > 0) this.pressed.add(key);
    else this.pressed.delete(key);
  }
  /** Suelta todo lo pulsado. */
  release(time?: number): void { for (const p of this.parts.values()) p.release(time); }
  /** Como recién enchufado: lo pulsado, el pedal y la rueda. */
  reset(): void {
    this.pressed.clear();
    for (const p of this.parts.values()) p.reset();
  }
}

/** Uno de esos canales. Cada nota se suelta en el canal de mudio donde se pulsó, y con la nota que sonó. */
class Part {
  private readonly held = new Map<number, { on: Playable; note: number; down: boolean }>();
  private pedal = false;
  private wheel = 0;
  private bent?: Playable;

  constructor(private readonly target: () => Playable | undefined, private readonly feel: () => Feel) {}

  receive(message: Exclude<MidiMessage, { type: 'pressure' }>, time: number): void {
    if (message.type === 'on') {
      this.off(message.note, time);
      const on = this.target();
      const { touch, transpose } = this.feel();
      const note = message.note + transpose;
      if (!on || note < 0 || note > 127) return;
      this.bend(on);
      on.noteOn(note, { velocity: touched(message.velocity, touch) / 127 / DEFAULT_VELOCITY, pressedAt: time });
      this.held.set(message.note, { on, note, down: true });
    } else if (message.type === 'off') {
      const note = this.held.get(message.note);
      if (!note) return;
      note.down = false;
      if (!this.pedal) this.off(message.note, time);
    } else if (message.type === 'bend') {
      this.wheel = message.value;
      this.bend(this.target());
    } else if (message.control === SUSTAIN) {
      this.pedal = message.value >= 64;
      if (!this.pedal) for (const [note, { down }] of this.held) if (!down) this.off(note, time);
    } else if (message.control === ALL_SOUND_OFF || message.control === ALL_NOTES_OFF) {
      this.release(time);
    }
  }

  release(time?: number): void {
    for (const note of this.held.keys()) this.off(note, time);
  }

  reset(): void {
    this.release();
    this.pedal = false;
    this.wheel = 0;
    this.bend(this.target());
  }

  private off(note: number, time?: number): void {
    const held = this.held.get(note);
    this.held.delete(note);
    held?.on.noteOff(held.note, time);
  }

  /** La rueda solo mueve el canal que se toca: el de antes vuelve a su tono. */
  private bend(to: Playable | undefined): void {
    if (this.bent && this.bent !== to) this.bent.wheel = 0;
    this.bent = to;
    if (to && to.wheel !== this.wheel) to.wheel = this.wheel;
  }
}
