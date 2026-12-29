import type { Channel } from '../core/channel.ts';
import { NO_STRETCH } from '../core/stretch.ts';
import { TEMPO_MAX, TEMPO_MIN } from '../core/tempo.ts';
import { detectTempo, leadIn, loopTempo } from '../core/tempo-detect.ts';
import { monoOf } from '../core/types.ts';
import { t } from '../i18n/index.ts';
import { openMenu } from './popup.ts';

/** Dice a qué tempo va el sample de un canal, y lo lleva a la canción o al revés. */
export function openDetectTempo(channel: Channel, { hint, setBpm }: { hint(text: string): void; setBpm(bpm: number): void }, x: number, y: number): void {
  // El cargado, sin estirar.
  const { x: whole, rate } = monoOf(channel.source);
  const { start, end } = channel.params;
  const heard = whole.subarray(Math.round(start * rate), Math.min(whole.length, Math.round(end * rate)));
  const found = detectTempo(heard, rate);
  if (!found) return hint(t('detect.nothing', { name: channel.name }));
  const { bpm } = found;
  // El mismo pulso se puede contar al doble o a la mitad.
  const pulses = [bpm, bpm * 2, bpm / 2];
  // Y el tempo con el que dura compases justos, por si es un bucle y el pulso engaña.
  const loop = loopTempo(heard.length / rate) ?? bpm;
  if (!pulses.some((v) => Math.abs(v / loop - 1) < 0.01)) pulses.push(loop);
  const all = pulses.map((v) => Math.round(v * 100) / 100).filter((v) => v >= TEMPO_MIN && v <= TEMPO_MAX);
  // El justo: en una canción entera, medio BPM son varios golpes.
  const label = (v: number) => `${v.toLocaleString(document.documentElement.lang || undefined)} BPM`;
  openMenu(x, y, `${channel.name}: ${bpm} BPM`, [[
    { title: t('detect.song'), items: all.map((v) => ({ label: label(v), run: () => setBpm(v) })) },
    {
      title: t('detect.align'), items: all.map((v) => ({
        label: label(v), run() {
          setBpm(v);
          const over = leadIn(heard, rate, v);
          if (over > 0) channel.setParams({ start: start + over });
          hint(t('detect.aligned', { bpm: label(v), seconds: over.toFixed(2) }));
        },
      })),
    },
    { title: t('detect.stretch'), items: all.map((v) => ({ label: label(v), checked: channel.stretch?.bpm === v, run: () => { channel.stretch = { ...NO_STRETCH, mode: 'music', ...channel.stretch, bpm: v }; } })) },
  ]], true);
}
