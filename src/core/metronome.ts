import { Channel } from './channel.ts';
import { pack, type Segment } from './step-sequencer.ts';
import type { SampleData } from './types.ts';

const BEAT = 4;
const BAR = 16;
const [ACCENT, PLAIN] = [72, 60];
const LEVEL = { [ACCENT]: 1, [PLAIN]: 0.6 };

/** Un golpe corto y agudo, que se distingue entre cualquier batería. */
function click(): SampleData {
  const sampleRate = 48000;
  const length = 0.05 * sampleRate;
  return { sampleRate, channels: [Float32Array.from({ length }, (_, i) =>
    0.7 * Math.sin(2 * Math.PI * 1000 * i / sampleRate) * Math.exp(-90 * i / sampleRate) * Math.min(1, (length - i) / 200))] };
}

/** El metrónomo: un canal que no está en el rack, ni se guarda, ni sale al exportar. */
export class Metronome {
  private offset?: number;

  private constructor(private readonly channel: Channel) {
    channel.muted = true;
    this.sync(0);
  }

  static async create(ctx: BaseAudioContext, output: AudioNode): Promise<Metronome> {
    return new Metronome(await Channel.create(ctx, '', click(), output));
  }

  get on(): boolean { return !this.channel.muted; }
  set on(v: boolean) { if (v !== this.on) this.channel.muted = !v; }

  /** El paso del transporte en el que empieza un compás. */
  sync(offset: number): void {
    if (offset === this.offset) return;
    this.offset = offset;
    const events = [0, 1, 2, 3].map((beat) => {
      const note = beat === 0 ? ACCENT : PLAIN;
      return { start: beat * BEAT, length: 0, note, gain: LEVEL[note], pan: 0 };
    });
    this.channel.setSequence({ events: pack(events), length: BAR, offset });
  }

  follow(segment: Segment | null): void { this.channel.follow(segment); }

  /** Toca un compás que acaba en `end`, en el reloj del audio. Suena aunque el metrónomo esté apagado. */
  count(end: number, stepSeconds: number): void {
    for (let beat = 0; beat < BAR / BEAT; beat++) {
      const note = beat === 0 ? ACCENT : PLAIN;
      this.channel.noteOn(note, { when: end - (BAR - beat * BEAT) * stepSeconds, velocity: LEVEL[note], duration: Infinity });
    }
  }

  flush(): Promise<void> { return this.channel.flush(); }

  /** Corta la cuenta atrás. */
  silence(): void { this.channel.silence(); }
}
