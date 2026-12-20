import { DEFAULT_VOLUME, type Channel } from '../core/channel.ts';
import { MASTER, TRACKS } from '../core/mixer.ts';
import { t, tag } from '../i18n/index.ts';
import { knob, lcd, type Control } from './drag-value.ts';
import { movingLed } from './knobs.ts';
import { trackName } from './names.ts';

// Controles que aparecen tanto en la fila del rack como en la ventana del canal.

export type Hint = (text: string) => void;

export const formatPan = (v: number) =>
  (v === 0 ? t('unit.center') : t(v < 0 ? 'unit.left' : 'unit.right', { n: Math.abs(v) }));

export function muteLed(channel: Channel): Control {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'led';
  tag(el, 'label', 'channel.on');
  return movingLed(el, () => channel.muted, (v) => { channel.muted = v; }, () => channel.target('muted'));
}

export function panKnob(channel: Channel, hint: Hint, className?: string): Control {
  return knob({
    label: 'pan', min: -100, max: 100, reset: 0, hint,
    get: () => Math.round(channel.pan * 100),
    change: (v) => { channel.pan = v / 100; },
    format: formatPan, target: () => channel.target('pan'),
  }, className);
}

export function volumeKnob(channel: Channel, hint: Hint, className?: string): Control {
  return knob({
    label: 'volume', min: 0, max: 100, reset: DEFAULT_VOLUME * 100, hint,
    get: () => Math.round(channel.volume * 100),
    change: (v) => { channel.volume = v / 100; },
    format: (v) => `${v} %`, target: () => channel.target('volume'),
  }, className);
}

export function trackLcd(channel: Channel, hint: Hint, className: string): Control {
  return lcd({
    label: 'mixerTrack.label', min: 0, max: TRACKS - 1, reset: 0, hint,
    get: () => channel.mixerTrack,
    change: (v) => { channel.mixerTrack = v; },
    format: (n) => trackName(n),
    short: (n) => (n === MASTER ? 'M' : String(n)),
  }, className);
}
