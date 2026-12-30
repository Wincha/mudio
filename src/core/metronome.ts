import type { Master } from '../engines/audio-system.ts';
import { CLICK } from './mixer.ts';
import { Channel } from './channel.ts';
import { pack, type Segment } from './step-sequencer.ts';
import type { SampleData } from './types.ts';

const BEAT = 4;
const BAR = 16;
const [ACCENT, PLAIN] = [72, 60];
/** Lo fuertes que suenan los golpes que no son el primero del compás. */
export const PLAIN_LEVEL = 0.6;
const LEVEL = { [ACCENT]: 1, [PLAIN]: PLAIN_LEVEL };

/** Un golpe corto y agudo, que se distingue entre cualquier batería. */
export function clickSound(sampleRate = 48000): SampleData {
  const length = Math.round(0.05 * sampleRate);
  return { sampleRate, channels: [Float32Array.from({ length }, (_, i) =>
    0.7 * Math.sin(2 * Math.PI * 1000 * i / sampleRate) * Math.exp(-90 * i / sampleRate) * Math.min(1, (length - i) / 200))] };
}

/** El metrónomo: un canal que no está en el rack, ni se guarda, ni sale al exportar. */
export class Metronome {
  private offset?: number;
  private key = '';

  private constructor(private readonly channel: Channel) {
    channel.muted = true;
    this.sync(0);
  }

  static async create(ctx: { readonly currentTime: number }, output: Master): Promise<Metronome> {
    return new Metronome(await Channel.create(ctx, '', clickSound(), output));
  }

  /** Ha cambiado si va por su lado. */
  onSplit: (on: boolean) => void = () => {};
  private apart = false;
  private split = false;

  get on(): boolean { return !this.channel.muted; }
  set on(v: boolean) {
    if (v !== this.on) this.channel.muted = !v;
    this.place();
  }
  /** Por la izquierda, con la canción por la derecha. Apagado, no cambia nada. */
  set beside(v: boolean) {
    this.apart = v;
    this.place();
  }
  private place(): void {
    const split = this.on && this.apart;
    if (split === this.split) return;
    this.split = split;
    this.channel.mixerTrack = split ? CLICK : 0;
    this.onSplit(split);
  }

  /**
   * El paso del transporte en el que empieza un compás. Con `clicks` (si la canción cambia de compás), sus golpes en
   * una vuelta de `length` pasos; sin ellos, de 4 en 4.
   */
  sync(offset: number, clicks?: readonly { start: number; accent: boolean }[], length = BAR): void {
    const key = clicks ? `${length}:${clicks.map((c) => `${c.start}${c.accent ? '!' : ''}`).join()}` : '';
    if (offset === this.offset && key === this.key) return;
    [this.offset, this.key] = [offset, key];
    const beats = clicks ?? [0, 1, 2, 3].map((beat) => ({ start: beat * BEAT, accent: beat === 0 }));
    const events = beats.map(({ start, accent }) => {
      const note = accent ? ACCENT : PLAIN;
      return { start, length: 0, note, gain: LEVEL[note], pan: 0 };
    });
    this.channel.setSequence({ events: pack(events), length: clicks ? length : BAR, offset });
  }

  /** Al compás de lo que suena: su vuelta, y sus compases si cambian. */
  syncTo(song: { lapStart: number; loopStart: number; length: number; clicks(): { start: number; accent: boolean }[] | undefined }): void {
    this.sync(song.lapStart + song.loopStart, song.clicks(), song.length);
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
