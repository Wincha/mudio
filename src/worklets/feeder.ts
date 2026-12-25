import { ZONE_SIZE } from '../core/bank.ts';
import type { SampleData } from '../core/types.ts';
import { FRAME } from '../core/wave-tables.ts';
import type { Data } from '../engines/mail.ts';
import type { Dsp } from './dsp.ts';

/** Muestras de un instrumento que se copian en cada bloque, para no notarse en lo que suena. */
const BANK_CHUNK = 262144;

/** El audio de un canal, que llega en la memoria de JavaScript y hay que copiar a la del motor: lo largo, un trozo por bloque. */
export class Feeder {
  /** Las zonas y los samples de su instrumento, a medio copiar, y dónde van. */
  private bank?: { zones: Float64Array; pcm: Int16Array; to: number; done: number };
  /** Sample que está llegando: canal y frame por los que va. `null` mientras espera sitio. */
  private incoming?: { sample: SampleData; at: { channel: number; frame: number } | null };

  constructor(private readonly dsp: Dsp, private readonly index: number) {}

  /** Otro instrumento: los samples que estuvieran llegando ya no son para nadie. */
  forget(): void { this.bank = undefined; }

  receive(data: Data): void {
    const { dsp } = this;
    dsp.select_channel(this.index);
    if (data.type === 'table') {
      const { oscillator, table } = data;
      const ptr = dsp.synth_table(oscillator, table.length / FRAME);
      if (ptr) new Float32Array(dsp.memory.buffer, ptr, table.length).set(table);
    } else if (data.type === 'bank') {
      const { zones, pcm } = data;
      const to = dsp.synth_bank(zones.length / ZONE_SIZE, pcm.length);
      this.bank = to ? { zones, pcm, to, done: 0 } : undefined;
      this.feedBank();
    } else if (data.type === 'sample') {
      const { channels, sampleRate: rate } = data.sample;
      const frames = channels[0].length;
      const ptr = dsp.alloc_sample(frames, channels.length, rate);
      const pcm = new Float32Array(dsp.memory.buffer, ptr, frames * channels.length);
      channels.forEach((c, i) => pcm.set(c, i * frames));
    } else if (data.type === 'swap') {
      this.incoming = { sample: data.sample, at: null };
      // Uno corto queda puesto ya, antes de la próxima nota.
      this.feedSample();
    }
  }

  /** Copia un trozo de lo que esté llegando. Antes de cada bloque. */
  feed(): void {
    if (!this.incoming && !this.bank) return;
    this.dsp.select_channel(this.index);
    this.feedSample();
    this.feedBank();
  }

  /** Copia un trozo del sample nuevo. Entero y de golpe, uno largo pararía el audio. */
  private feedSample(): void {
    const { dsp, incoming } = this;
    if (!incoming) return;
    const { channels, sampleRate: rate } = incoming.sample;
    const frames = channels[0].length;
    if (!incoming.at) {
      if (!dsp.begin_sample(frames, channels.length, rate)) return;
      incoming.at = { channel: 0, frame: 0 };
    }
    const { at } = incoming;
    let space = dsp.chunk_size();
    while (space > 0 && at.channel < channels.length) {
      const part = channels[at.channel].subarray(at.frame, at.frame + space);
      new Float32Array(dsp.memory.buffer, dsp.chunk_ptr(), part.length).set(part);
      dsp.push_chunk(part.length);
      space -= part.length;
      at.frame += part.length;
      if (at.frame < frames) continue;
      at.channel++;
      at.frame = 0;
    }
    if (at.channel < channels.length) return;
    dsp.commit_sample();
    this.incoming = undefined;
  }

  /** Copia un trozo de los samples del instrumento. Antes de que empiece a sonar nada, como al exportar, todo. */
  private feedBank(): void {
    const { dsp, bank } = this;
    if (!bank) return;
    const { zones, pcm, to } = bank;
    const part = pcm.subarray(bank.done, currentFrame === 0 ? pcm.length : bank.done + BANK_CHUNK);
    new Int16Array(dsp.memory.buffer, to + bank.done * 2, part.length).set(part);
    bank.done += part.length;
    if (bank.done < pcm.length) return;
    new Float64Array(dsp.memory.buffer, dsp.synth_bank_zones(), zones.length).set(zones);
    dsp.synth_bank_ready();
    this.bank = undefined;
  }
}
