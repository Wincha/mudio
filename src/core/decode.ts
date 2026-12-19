import type { SampleData } from './types.ts';

/** Decodifica wav, ogg, mp3 o flac a PCM en RAM, al sample rate del contexto. */
export async function decodeSample(ctx: BaseAudioContext, file: ArrayBuffer): Promise<SampleData> {
  const buffer = await ctx.decodeAudioData(file);
  return {
    sampleRate: buffer.sampleRate,
    // slice: sin él, el PCM seguiría atado a la memoria interna del AudioBuffer.
    channels: Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice()),
  };
}

export function toAudioBuffer(sample: SampleData): AudioBuffer {
  const buffer = new AudioBuffer({
    length: sample.channels[0].length,
    numberOfChannels: sample.channels.length,
    sampleRate: sample.sampleRate,
  });
  sample.channels.forEach((c, i) => buffer.copyToChannel(c, i));
  return buffer;
}
