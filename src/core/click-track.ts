import { barSteps, barsUntil, beatSteps } from './markers.ts';
import { PLAIN_LEVEL, clickSound } from './metronome.ts';
import type { SampleData } from './types.ts';

/** La claqueta para tocar encima de lo exportado: en qué segundos va cada golpe, y su audio. Puro. */

export interface Click { time: number; accent: boolean }
export interface ClickTrack {
  /** Desde que empieza la canción. Los del compás de entrada, antes de cero. */
  clicks: Click[];
  /** Segundos que se adelanta la entrada. */
  lead: number;
}

/** Los golpes de una canción de esos pasos, con un compás de entrada al tempo con que empieza. `seconds` dice a qué hora va cada paso. */
export function clickTrack(markers: Parameters<typeof barsUntil>[0], length: number, seconds: (step: number) => number, stepSeconds: number): ClickTrack {
  const bars = barsUntil(markers, length);
  const clicks = bars.flatMap((b) => Array.from({ length: b.beats }, (_, k) => ({ step: b.step + k * beatSteps(b), accent: k === 0 })))
    .filter(({ step }) => step < length).map(({ step, accent }) => ({ time: seconds(step), accent }));
  const [first] = bars;
  const lead = barSteps(first) * stepSeconds;
  return { clicks: [...Array.from({ length: first.beats }, (_, k) => ({ time: k * beatSteps(first) * stepSeconds - lead, accent: k === 0 })), ...clicks], lead };
}

const frames = (lead: number, sampleRate: number) => Math.round(lead * sampleRate);

/** La claqueta sola, de lo que dure lo demás sin la entrada. */
export function clickAudio({ clicks, lead }: ClickTrack, length: number, sampleRate: number): SampleData {
  const before = frames(lead, sampleRate);
  const out = new Float32Array(before + length);
  const [sound] = clickSound(sampleRate).channels;
  for (const { time, accent } of clicks) {
    const at = before + Math.round(time * sampleRate);
    const level = accent ? 1 : PLAIN_LEVEL;
    // Un golpe más fuerte y más agudo se reconoce sin contar: el primero va al doble de velocidad.
    const speed = accent ? 2 : 1;
    for (let i = 0; i * speed < sound.length && at + i < out.length; i++) out[at + i] += sound[i * speed] * level;
  }
  return { sampleRate, channels: [out] };
}

/** Lo mismo, empezando después de la entrada: para que cuadre con la claqueta. */
export function afterLead({ channels, sampleRate }: SampleData, { lead }: ClickTrack): SampleData {
  const before = frames(lead, sampleRate);
  return { sampleRate, channels: channels.map((x) => {
    const out = new Float32Array(before + x.length);
    out.set(x, before);
    return out;
  }) };
}

/** La claqueta por la izquierda y la canción, en mono, por la derecha: cada cosa por un cable. */
export function besideClick(song: SampleData, track: ClickTrack): SampleData {
  const { channels } = afterLead(song, track);
  const mono = channels[0].map((_, i) => channels.reduce((sum, x) => sum + x[i], 0) / channels.length);
  return { sampleRate: song.sampleRate, channels: [clickAudio(track, song.channels[0].length, song.sampleRate).channels[0], mono] };
}
