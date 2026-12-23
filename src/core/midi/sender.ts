import { valueAt, type Point } from '../automation.ts';
import { DEFAULT_VELOCITY } from '../notes.ts';
import { eventsIn, type Segment, type Sequence } from '../step-sequencer.ts';
import type { Transport } from '../transport.ts';
import { controlChange, noteOff, noteOn, pitchBend } from './messages.ts';
import type { MidiOutput } from './midi.ts';

/** El equipo externo que toca un canal. */
export interface MidiOut {
  /** Su nombre: los identificadores cambian de un navegador a otro. Vacío, ninguno. */
  output: string;
  /** De 0 a 15. */
  channel: number;
  /** Sonido del equipo, de 0 a 127. Sin él, el que tenga puesto. */
  program?: number;
}

/** Lee el de un canal guardado. */
export function readMidiOut(raw: unknown): MidiOut | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { output, channel, program } = raw as Record<string, unknown>;
  const within = (x: unknown, max: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;
  return { output: typeof output === 'string' ? output.slice(0, 200) : '', channel: within(channel, 15) ? channel : 0, ...(within(program, 127) && { program }) };
}

/** Lo que hace falta de un canal. */
export interface MidiPart {
  readonly midi?: MidiOut;
  /** Lo que toca. */
  readonly playing: Sequence;
  /** Sus mandos que se mueven solos. */
  readonly automation: { lanes: ReadonlyMap<string, readonly Point[]>; length: number; offset: number };
  readonly volume: number;
  readonly pan: number;
  readonly pitch: number;
}

export interface SenderHost {
  outputs(): readonly MidiOutput[];
  transport: Pick<Transport, 'segment' | 'positionAt' | 'timeAt'>;
  parts(): Iterable<MidiPart>;
  /** Instante del audio que se está oyendo, en segundos. */
  heard(): number;
  /** Como `performance.now()`, que es el reloj de los equipos. */
  now(): number;
}

const [CLOCK, START, CONTINUE, STOP, POSITION] = [0xf8, 0xfa, 0xfb, 0xfc, 0xf2];
/** Avisos del reloj por paso: 24 por negra. */
const PULSES = 6;
/** Lo que se adelanta, en ms, lo que tiene que llegar antes que la primera nota. */
const BEFORE = 2;
/** Lo que se recuerda de la diferencia entre los dos relojes, en ms. */
const MEMORY = 1000;
/** Una nota que ya llega más tarde que esto, en ms, no se toca: la página ha estado parada. */
const LATE = 40;
const [VOLUME, PAN] = [7, 10];

/** Los mandos que entienden todos los equipos, con su valor de 0 a 1. */
const MOVES = {
  volume: (channel: number, v: number) => controlChange(channel, VOLUME, v * 127),
  pan: (channel: number, v: number) => controlChange(channel, PAN, v === 0.5 ? 64 : v * 127),
  pitch: (channel: number, v: number) => pitchBend(channel, v * 2 - 1),
};
export type SentKnob = keyof typeof MOVES;
/** El mensaje que pone ese mando de un equipo. */
export const knobMessage = (knob: SentKnob, channel: number, value: number) => MOVES[knob](channel, value);
const KNOBS = Object.keys(MOVES) as SentKnob[];
export const strength = (gain: number) => gain * DEFAULT_VELOCITY * 127;

interface Sounding { output: string; channel: number; note: number; at: number; end: number }

/** Manda a los equipos externos las notas de sus canales y el tempo, un poco antes de que toque y con su hora. */
export class MidiSender {
  /** Si se manda el tempo. */
  clock = false;
  private playing = false;
  /** Si los equipos llevan el tempo. */
  private started = false;
  /** Hasta aquí, en pasos, ya se ha mandado todo. */
  private done = 0;
  private shift?: number;
  /** Las últimas diferencias medidas entre los dos relojes, con su hora. */
  private shifts: { at: number; shift: number }[] = [];
  private sounding: Sounding[] = [];

  constructor(private readonly host: SenderHost) {}

  /** Manda algo ya, por ejemplo lo que se toca. */
  send({ output }: MidiOut, data: readonly number[], time?: number): void {
    this.host.outputs().find((o) => o.name === output)?.send(data, time);
  }

  /** Pone el sonido que tiene elegido. */
  program(midi: MidiOut): void {
    if (midi.program !== undefined) this.send(midi, [0xc0 | midi.channel, midi.program]);
  }

  /** Sigue al transporte, o para con `null`. */
  follow(segment: Segment | null): void {
    if (!segment) return this.stop();
    if (this.playing) return;
    this.playing = true;
    this.started = false;
    this.shift = undefined;
    this.shifts = [];
    this.done = segment.step;
    for (const { midi } of this.host.parts()) if (midi) this.program(midi);
  }

  /** Manda lo que vaya a sonar de aquí a esos segundos. Hay que llamarlo más a menudo. */
  tick(ahead: number): void {
    const { transport } = this.host;
    const { segment } = transport;
    if (!this.playing || !segment) return;
    this.measure();
    const from = this.done;
    const to = transport.positionAt(this.host.heard() + ahead);
    if (to <= from) return;
    this.done = to;
    const at = (step: number) => this.wall(transport.timeAt(step));
    const outputs = new Map(this.host.outputs().map((o) => [o.name, o]));
    /** `order`: a la misma hora, primero se suelta y al final se toca. */
    const queue: { output: string; data: number[]; time: number; order: number }[] = [];
    const push = (output: string, data: number[], time: number, order: number) => queue.push({ output, data, time, order });

    const now = this.host.now();
    if (!this.clock && this.started) {
      this.started = false;
      for (const name of outputs.keys()) push(name, [STOP], now, 0);
    }
    if (this.clock) {
      for (const name of outputs.keys()) {
        if (!this.started && from === 0) push(name, [START], at(from) - BEFORE, 0);
        else if (!this.started) {
          const position = Math.min(0x3fff, Math.round(from));
          push(name, [POSITION, position & 0x7f, position >> 7], at(from) - BEFORE, 0);
          push(name, [CONTINUE], at(from) - BEFORE, 1);
        }
        for (let pulse = Math.ceil(from * PULSES - 1e-6); pulse < to * PULSES - 1e-6; pulse++) push(name, [CLOCK], at(pulse / PULSES), 1);
      }
      this.started = true;
    }

    for (const { midi, playing, automation } of this.host.parts()) {
      if (!midi) continue;
      const { output, channel } = midi;
      const { lanes, length, offset } = automation;
      for (const knob of KNOBS) {
        const points = lanes.get(knob);
        if (!points) continue;
        const events = Float64Array.from(points.flat());
        eventsIn({ events, length, offset }, from, to, (step, i) => push(output, MOVES[knob](channel, events[i + 1]), at(step), 2), 2);
      }
      const muted = lanes.get('muted');
      const { events } = playing;
      eventsIn(playing, from, to, (step, i) => {
        // Un equipo no sabe deslizar: la nota se queda en su sitio.
        if (events[i + 7] || at(step) < now - LATE) return;
        if (muted && (valueAt(muted, step - offset - Math.floor((step - offset) / length) * length) ?? 0) >= 0.5) return;
        const note = Math.round(events[i + 2]);
        const before = this.sounding.find((s) => s.output === output && s.channel === channel && s.note === note && s.end > step);
        if (before) before.end = step;
        push(output, noteOn(channel, note, strength(events[i + 3])), at(step), 3);
        this.sounding.push({ output, channel, note, at: at(step), end: step + (events[i + 1] || 1) });
      });
    }
    this.sounding = this.sounding.filter((s) => {
      if (s.end >= to) return true;
      push(s.output, noteOff(s.channel, s.note), at(s.end), 1);
      return false;
    });
    queue.sort((a, b) => a.time - b.time || a.order - b.order);
    for (const { output, data, time } of queue) outputs.get(output)?.send(data, time);
  }

  private stop(): void {
    if (!this.playing) return;
    this.playing = false;
    const outputs = new Map(this.host.outputs().map((o) => [o.name, o]));
    const now = this.host.now();
    // Las que ya se han mandado para dentro de un instante todavía no han empezado: se sueltan después.
    for (const s of this.sounding) outputs.get(s.output)?.send(noteOff(s.channel, s.note), Math.max(now, s.at + 1));
    this.sounding = [];
    if (this.started) for (const o of outputs.values()) o.send([STOP], now);
    this.started = false;
    for (const part of this.host.parts()) {
      if (!part.midi) continue;
      const base = { volume: part.volume, pan: (part.pan + 1) / 2, pitch: (part.pitch + 1) / 2 };
      for (const knob of KNOBS) {
        if (part.automation.lanes.has(knob)) outputs.get(part.midi.output)?.send(MOVES[knob](part.midi.channel, base[knob]), now);
      }
    }
  }

  /**
   * Cuánto se llevan el reloj del audio y el de los equipos. El del audio va a saltos (en Firefox, de 10 ms) y a
   * veces se para un momento y se pone al día: medido así, la diferencia solo puede salir de más. La buena es la
   * menor del último segundo. Si de verdad cambia, en un segundo se ha olvidado la de antes.
   */
  private measure(): void {
    const now = this.host.now();
    const shift = now - this.host.heard() * 1000;
    // De más antigua a más nueva, y cada una menor que la anterior: la primera es la menor.
    while (this.shifts.length && this.shifts[0].at < now - MEMORY) this.shifts.shift();
    while (this.shifts.length && this.shifts[this.shifts.length - 1].shift >= shift) this.shifts.pop();
    this.shifts.push({ at: now, shift });
    this.shift = this.shifts[0].shift;
  }
  private wall(time: number): number { return time * 1000 + this.shift!; }
}
