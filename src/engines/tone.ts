import * as Tone from 'tone';
import { toAudioBuffer } from '../core/decode.ts';
import { playbackRate, type SampleData } from '../core/types.ts';
import type { Engine } from './engine.ts';

/** ToneBufferSource y AmplitudeEnvelope por nota, sobre el mismo contexto que los demás. */
export function createTone(ctx: BaseAudioContext, sample: SampleData, output: AudioNode): Engine {
  const context = new Tone.Context(ctx as AudioContext);
  const buffer = new Tone.ToneAudioBuffer(toAudioBuffer(sample));
  const playing = new Set<Tone.ToneBufferSource>();

  return {
    noteOn(n) {
      const t = Math.max(n.when, ctx.currentTime);
      const envelope = new Tone.AmplitudeEnvelope({
        context, ...n.adsr,
        attackCurve: 'linear', decayCurve: 'linear', releaseCurve: 'linear',
      });
      const source = new Tone.ToneBufferSource({
        context, url: buffer, playbackRate: playbackRate(n.note, n.root),
        onended: () => {
          playing.delete(source);
          source.dispose();
          envelope.dispose();
        },
      });
      source.connect(envelope);
      Tone.connect(envelope, output);
      const end = Math.min(n.end, buffer.duration);
      envelope.triggerAttackRelease(n.duration, t, n.velocity);
      source.start(t, n.start, Math.min((end - n.start) / playbackRate(n.note, n.root), n.duration + n.adsr.release));
      playing.add(source);
    },
    stopAll() {
      for (const s of playing) s.stop(ctx.currentTime);
    },
    async flush() {},
    dispose() {
      this.stopAll();
    },
  };
}
