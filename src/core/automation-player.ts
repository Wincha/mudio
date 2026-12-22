import { OPS, STRIDE } from './automation.ts';
import { StepSequencer, type Segment, type Sequence } from './step-sequencer.ts';

/** Toca los eventos de los mandos en el hilo de audio, y sabe cómo está cada uno ahora. */
export class AutomationPlayer {
  private readonly sequencer: StepSequencer;
  /** De cada mando, el sitio de su último valor en los eventos. */
  private readonly now = new Map<number, number>();

  constructor(sampleRate: number, private readonly apply: (op: number, a: number, b: number, c: number) => void) {
    // Uno que llegue tarde hay que ponerlo igual: de él depende cómo suena todo lo que viene detrás.
    this.sequencer = new StepSequencer(sampleRate, Infinity, STRIDE);
  }

  /** Los eventos nuevos. Si está sonando, se pone lo que toque ahora. */
  set(sequence: Sequence): void {
    this.now.clear();
    this.sequencer.sequence = sequence;
    if (this.sequencer.playing) this.chase();
  }

  /** Al parar lo olvida todo: quien lo use tiene que poner los valores de siempre. */
  follow(segment: Segment | null): void {
    if (!segment) {
      this.sequencer.stop();
      this.now.clear();
      return;
    }
    const first = !this.sequencer.playing;
    this.sequencer.addSegment(segment);
    if (first) this.chase();
  }

  process(frame: number, frames: number): void { this.sequencer.process(frame, frames, this.hit); }

  /** Vuelve a poner lo que está sonando, por encima de lo que haya mandado la interfaz. */
  again(): void { for (const at of this.now.values()) this.run(at); }

  private readonly hit = (_frame: number, _stepSeconds: number, _events: Float64Array, at: number) => {
    this.now.set(this.keyOf(at), at);
    this.run(at);
  };

  private chase(): void {
    const { events, length, offset } = this.sequencer.sequence;
    const from = this.sequencer.position - offset;
    const index = from - Math.floor(from / length) * length;
    for (let at = 0; at < events.length && events[at] < index; at += STRIDE) this.now.set(this.keyOf(at), at);
    this.again();
  }

  private keyOf(at: number): number {
    const { events } = this.sequencer.sequence;
    const op = events[at + 1];
    const a = op === OPS.gains || op === OPS.bend || op === OPS.mute ? 0 : events[at + 2];
    return op + 16 * (a + 10000 * (op === OPS.effect ? events[at + 3] : 0));
  }

  private run(at: number): void {
    const { events } = this.sequencer.sequence;
    this.apply(events[at + 1], events[at + 2], events[at + 3], events[at + 4]);
  }
}
