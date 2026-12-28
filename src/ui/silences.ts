import type { Channel } from '../core/channel.ts';
import { clockText } from '../core/console.ts';
import { guessThreshold, levelsOf, soundingParts } from '../core/silence.ts';
import type { Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { labelled, lcd, type Control } from './drag-value.ts';
import { createTrial } from './trial.ts';
import { findWindow, openWindow } from './window.ts';

const DEFAULTS = { pause: 700, margin: 150, close: true };
/** Lo último que se eligió, hasta que se recarga la página. En milisegundos. */
let options = { ...DEFAULTS };

export interface SilencesHost {
  song: Song;
  hint(text: string): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
}

/**
 * Quita las pausas de los clips de audio de un canal: cada uno queda en trozos con lo que se dice. El sample no se toca, así
 * que estirando un trozo vuelve lo quitado. Se ve y se oye al momento, y solo «Aceptar» lo deja.
 */
export function openSilences(channel: Channel, { song, hint, hold }: SilencesHost): void {
  findWindow('silences')?.close();
  const { arrangement } = song;
  const original = song.clips.map((c) => ({ ...c }));
  const levels = levelsOf(channel.sample);
  const guessed = guessThreshold(levels);
  let below = guessed;
  const controls: Control[] = [];
  const result = div('silences-result');
  result.setAttribute('role', 'status');

  const own = () => song.clips.filter((c) => c.audio === channel);
  const length = () => own().reduce((sum, c) => sum + song.clipLength(c), 0) * 15 / song.bpm;
  // Con otra disposición a la vista, sus clips no se tocan.
  const restore = () => { if (song.arrangement === arrangement) song.clips.splice(0, song.clips.length, ...original.map((c) => ({ ...c }))); };
  const apply = () => {
    if (song.arrangement !== arrangement) return;
    restore();
    const [count, before] = [own().length, length()];
    // De segundos del sample a los del clip: desde el fragmento, y a su tono.
    const { start, end } = channel.params;
    const heard = Math.min(end, channel.sample.channels[0].length / channel.sample.sampleRate) - start;
    const scale = channel.clipSeconds / channel.clipStretch / heard;
    const parts = soundingParts(levels, { below, pause: options.pause / 1000, margin: options.margin / 1000 })
      .map(([from, to]) => [(from - start) * scale, (to - start) * scale] as const);
    if (parts.length > 0) song.keepParts(channel, parts, options.close);
    else song.edited();
    result.textContent = parts.length === 0 ? t('silences.nothing')
      : t('silences.result', { n: Math.max(0, own().length - count), time: clockText(Math.max(0, before - length())).time });
  };
  const change = () => {
    for (const c of controls) c.refresh();
    apply();
  };
  const trial = createTrial('silences', hold, () => {
    restore();
    song.edited();
  });
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };

  function createGui(): HTMLElement {
    const note = tag(document.createElement('p'), 'text', 'silences.tip');
    note.className = 'dim';
    return div('tab-melody tab-fill',
      div('line melody-line',
        use(labelled('silences.below', lcd({ label: 'silences.below', min: -80, max: -6, reset: guessed, hint, format: String, get: () => below, change: (v) => { below = v; change(); } }, 'lcd'))),
        use(labelled('silences.pause', lcd({ label: 'silences.pause', min: 100, max: 5000, step: 50, reset: DEFAULTS.pause, hint, format: String, get: () => options.pause, change: (v) => { options.pause = v; change(); } }, 'lcd'))),
        use(labelled('silences.margin', lcd({ label: 'silences.margin', min: 0, max: 1000, step: 10, reset: DEFAULTS.margin, hint, format: String, get: () => options.margin, change: (v) => { options.margin = v; change(); } }, 'lcd'))),
        use(checkButton('silences.close', () => options.close, (on) => { options.close = on; change(); }))),
      result, note,
      div('melody-foot', keyButton('melody.defaults', () => { options = { ...DEFAULTS }; below = guessed; change(); }), ...trial.buttons()));
  }

  openWindow({
    id: 'silences', of: channel, title: () => t('silences'), subtitle: () => channel.name,
    tabs: [{ id: 'silences', label: () => t('silences'), icon: '', createGui }],
    onClose: trial.end,
  });
  apply();
}
