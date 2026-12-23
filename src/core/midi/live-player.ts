import { DEFAULT_VELOCITY } from '../notes.ts';
import type { MidiMessage } from './messages.ts';

/** Lo que se toca: un canal. */
export interface Playable {
  noteOn(note: number, options?: { velocity?: number; pressedAt?: number }): void;
  noteOff(note: number, releasedAt?: number): void;
  /** La rueda de tono, de -1 a 1. No se guarda. */
  wheel: number;
}

const SUSTAIN = 64;
/** Los dos que piden callar. */
const [ALL_SOUND_OFF, ALL_NOTES_OFF] = [120, 123];

/** Toca con lo que llega de los equipos MIDI. Cada uno de sus canales va por su cuenta, con su pedal y su rueda. */
export class LivePlayer {
  private readonly parts = new Map<number, Part>();

  /** `target`, a quién toca un canal MIDI, de 0 a 15. */
  constructor(private readonly target: (channel: number) => Playable | undefined) {}

  receive(message: MidiMessage, time: number): void {
    const { channel } = message;
    let part = this.parts.get(channel);
    if (!part) this.parts.set(channel, part = new Part(() => this.target(channel)));
    part.receive(message, time);
  }
  /** Suelta todo lo pulsado. */
  release(time?: number): void { for (const p of this.parts.values()) p.release(time); }
  /** Como recién enchufado: lo pulsado, el pedal y la rueda. */
  reset(): void { for (const p of this.parts.values()) p.reset(); }
}

/** Uno de esos canales. Cada nota se suelta en el canal de mudio donde se pulsó. */
class Part {
  private readonly held = new Map<number, { on: Playable; down: boolean }>();
  private pedal = false;
  private wheel = 0;
  private bent?: Playable;

  constructor(private readonly target: () => Playable | undefined) {}

  receive(message: MidiMessage, time: number): void {
    if (message.type === 'on') {
      this.off(message.note, time);
      const on = this.target();
      if (!on) return;
      this.bend(on);
      on.noteOn(message.note, { velocity: message.velocity / 127 / DEFAULT_VELOCITY, pressedAt: time });
      this.held.set(message.note, { on, down: true });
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
    held?.on.noteOff(note, time);
  }

  /** La rueda solo mueve el canal que se toca: el de antes vuelve a su tono. */
  private bend(to: Playable | undefined): void {
    if (this.bent && this.bent !== to) this.bent.wheel = 0;
    this.bent = to;
    if (to && to.wheel !== this.wheel) to.wheel = this.wheel;
  }
}
