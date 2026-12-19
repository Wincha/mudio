import { toAudioBuffer } from '../core/decode.ts';
import { playbackRate, type SampleData } from '../core/types.ts';
import type { Engine } from './engine.ts';

/** Un AudioBufferSourceNode y un GainNode por nota. */
export function createNative(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Engine {
  const buffer = toAudioBuffer(sample);
  const playing = new Set<AudioBufferSourceNode>();

  return {
    noteOn(n) {
      const t = Math.max(n.when, ctx.currentTime);
      const { attack, decay, sustain, release } = n.adsr;
      const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: playbackRate(n.note, n.root) });
      const amp = new GainNode(ctx, { gain: 0 });
      const g = amp.gain;

      const levelAt = (d: number) =>
        d < attack ? d / attack : d < attack + decay ? 1 + ((sustain - 1) * (d - attack)) / decay : sustain;
      const off = t + n.duration;
      g.setValueAtTime(attack > 0 ? 0 : n.velocity, t);
      if (attack > 0) g.linearRampToValueAtTime(levelAt(Math.min(attack, n.duration)) * n.velocity, Math.min(t + attack, off));
      if (n.duration > attack) {
        const d = Math.min(attack + decay, n.duration);
        g.linearRampToValueAtTime(levelAt(d) * n.velocity, t + d);
        g.setValueAtTime(levelAt(n.duration) * n.velocity, off);
      }
      if (release > 0) g.linearRampToValueAtTime(0, off + release);

      const end = Math.min(n.end, buffer.duration);
      source.connect(amp).connect(output);
      source.start(t, n.start, end - n.start);
      source.stop(off + release);
      playing.add(source);
      source.onended = () => {
        playing.delete(source);
        amp.disconnect();
      };
    },
    stopAll() {
      for (const s of playing) s.stop();
    },
    async flush() {},
    dispose() {
      this.stopAll();
    },
  };
}
