import { amplify, gainTo, measure } from '../core/loudness.ts';
import type { Score } from '../core/singer.ts';
import type { SampleData } from '../core/types.ts';
import wasmUrl from '../wasm/dsp.wasm?url';

export interface SingStyle { vibrato: number; rate: number; delay: number }
/** Lo que leyó esa persona, y de cada fonema: su número, si empieza frase, y dónde empieza y acaba, en muestras. Seguidos. */
export interface VoiceBank { voice: SampleData; phones: Int32Array }
export interface SingJob {
  /** Solo la primera vez: la voz se queda aprendida. */
  bank?: VoiceBank;
  scores: readonly Score[];
  style: SingStyle;
}
export type SingNews = { done: number } | { sung: SampleData } | { error: string };

interface Singer {
  memory: WebAssembly.Memory;
  render_begin(frames: number, channels: number, rate: number): void;
  render_ptr(channel: number): number;
  render_frames(): number;
  sing_phone(id: number, first: number, start: number, end: number): void;
  sing_bank(): void;
  sing_syllable(start: number, end: number, gain: number): void;
  sing_sound(id: number): void;
  sing_note(start: number, note: number): void;
  sing_step(from: number, vibrato: number, rate: number, delay: number): number;
}

// Con los tipos del DOM, `self` es una ventana.
const port = self as unknown as {
  onmessage: (e: MessageEvent<SingJob>) => void;
  postMessage(message: SingNews, transfer?: Transferable[]): void;
};

/** A lo que queda, en LUFS: como se graba una voz solista. Más bajo se perdería en la mezcla. */
const LEVEL = -16;
/** Aprender la voz es casi todo el trabajo. */
const LEARNT = 0.8;

// Con mucha memoria, las direcciones pasan de lo que cabe en un entero con signo.
const view = (dsp: Singer, frames: number) => new Float32Array(dsp.memory.buffer as ArrayBuffer, dsp.render_ptr(0) >>> 0, frames);

async function learn({ voice: { channels: [x], sampleRate }, phones }: VoiceBank): Promise<{ dsp: Singer; sampleRate: number }> {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(wasmUrl));
  const dsp = instance.exports as unknown as Singer;
  dsp.render_begin(x.length, 1, sampleRate);
  view(dsp, x.length).set(x);
  for (let i = 0; i < phones.length; i += 4) dsp.sing_phone(phones[i], phones[i + 1], phones[i + 2], phones[i + 3]);
  dsp.sing_bank();
  return { dsp, sampleRate };
}

/** Una voz por hilo, y un encargo cada vez. */
let learnt: { dsp: Singer; sampleRate: number } | undefined;

port.onmessage = async ({ data: { bank, scores, style } }) => {
  try {
    if (bank) learnt = await learn(bank);
    if (!learnt) throw new Error('Falta la voz');
    const { dsp, sampleRate } = learnt;
    port.postMessage({ done: LEARNT });
    let sum = new Float32Array(0);
    scores.forEach((score, k) => {
      for (const [start, note] of score.notes) dsp.sing_note(start, note);
      for (const { start, end, gain, phones: said } of score.syllables) {
        dsp.sing_syllable(start, end, gain);
        for (const p of said) dsp.sing_sound(p);
      }
      let at = 0;
      do {
        at = dsp.sing_step(at, style.vibrato, style.rate, style.delay);
        port.postMessage({ done: LEARNT + (1 - LEARNT) * ((k + (at || score.syllables.length) / score.syllables.length) / scores.length) });
      } while (at > 0);
      const sung = view(dsp, dsp.render_frames());
      if (sung.length > sum.length) {
        const longer = new Float32Array(sung.length);
        longer.set(sum);
        sum = longer;
      }
      sung.forEach((v, i) => { sum[i] += v; });
    });
    const plain = { sampleRate, channels: [sum] };
    const sung = amplify(plain, gainTo(LEVEL, measure(plain)));
    port.postMessage({ sung }, sung.channels.map((x) => x.buffer as ArrayBuffer));
  } catch (e) {
    port.postMessage({ error: (e as Error).message });
  }
};
