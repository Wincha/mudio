import { ZONE_SIZE } from '../core/bank.ts';
import { MAX_VOICES, type SampleData } from '../core/types.ts';
import { FRAME } from '../core/wave-tables.ts';
import type { Engine } from './dsp.ts';
import { clipsOf, followsOf, MAIL, movesOf, paramsOf, post, segmentOf, specOf, stepsOf } from './mail.ts';
import type { ToProcessor } from './protocol.ts';

/** Muestras de un instrumento que se copian en cada bloque, para no notarse en lo que suena. */
const BANK_CHUNK = 262144;

/**
 * Un canal en el hilo de audio. Lo que toca lo sabe `conductor.rs`: aquí solo se le pasan los mensajes que llegan por su puerto y se
 * copian sus samples, que están en la memoria de JavaScript.
 */
export class ChannelProcessor {
  private readonly dsp: Engine['dsp'];
  readonly index: number;
  /** Número del instrumento, si el canal toca uno en vez de su sample. */
  private synth?: number;
  /** Las zonas y los samples de su instrumento, a medio copiar, y dónde van. */
  private bank?: { zones: Float64Array; pcm: Int16Array; to: number; done: number };
  /** Sample que está llegando: canal y frame por los que va. `null` mientras espera sitio. */
  private incoming?: { sample: SampleData; at: { channel: number; frame: number } | null };

  constructor(engine: Engine, private readonly port: MessagePort) {
    this.dsp = engine.dsp;
    this.index = this.dsp.open_part(MAX_VOICES);
    port.onmessage = ({ data }: MessageEvent<ToProcessor>) => this.receive(data);
  }

  private tell(kind: keyof typeof MAIL, ...parts: Parameters<typeof post>[3][]): void {
    post(this.dsp, this.index, MAIL[kind], ...parts);
  }

  private receive(msg: ToProcessor): void {
    const { dsp } = this;
    switch (msg.type) {
      case 'note': return this.tell('note', [msg.pressedAt ?? NaN, msg.note.when], specOf(msg.note));
      case 'off': return this.tell('off', [msg.pressedAt ?? NaN, msg.id]);
      case 'params': return this.tell('params', paramsOf(msg.params));
      case 'gains': return this.tell('gains', [msg.left, msg.right]);
      case 'steps': return this.tell('steps', ...stepsOf(msg.sequence, msg.note, msg.cut));
      case 'clips': return this.tell('clips', ...clipsOf(msg.clips));
      case 'automation': return this.tell('automation', ...movesOf(msg.sequence));
      case 'transport': return this.tell('transport', segmentOf(msg.segment));
      case 'tempo': return this.tell('tempo', [msg.stepSeconds]);
      case 'shape': return this.tell('shape', msg.values);
      case 'synth':
        if (msg.synth?.kind !== this.synth) this.bank = undefined;
        this.synth = msg.synth?.kind;
        return this.tell('synth', msg.synth ? [msg.synth.kind, ...msg.synth.params] : []);
      case 'follow': return this.tell('follow', ...followsOf(msg.tables));
      case 'route': return this.tell('route', [msg.track]);
      case 'stop': return this.tell('stop');
      case 'close': return this.tell('close', [currentFrame]);
      case 'ping': return this.port.postMessage('pong');
    }
    // Lo demás son datos, que se copian a la memoria del motor.
    dsp.select_channel(this.index);
    if (msg.type === 'table') {
      const { oscillator, table } = msg;
      const ptr = dsp.synth_table(oscillator, table.length / FRAME);
      if (ptr) new Float32Array(dsp.memory.buffer, ptr, table.length).set(table);
    } else if (msg.type === 'bank') {
      const { zones, pcm } = msg;
      const to = dsp.synth_bank(zones.length / ZONE_SIZE, pcm.length);
      this.bank = to ? { zones, pcm, to, done: 0 } : undefined;
      this.feedBank();
    } else if (msg.type === 'sample') {
      const { channels, sampleRate: rate } = msg.sample;
      const frames = channels[0].length;
      const ptr = dsp.alloc_sample(frames, channels.length, rate);
      const pcm = new Float32Array(dsp.memory.buffer, ptr, frames * channels.length);
      channels.forEach((c, i) => pcm.set(c, i * frames));
    } else {
      this.incoming = { sample: msg.sample, at: null };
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

  /** Ya está cerrado: no se puede usar más. */
  closed(): void {
    this.port.onmessage = null;
    this.port.postMessage('closed');
  }
}
