import type { Channel } from '../core/channel.ts';
import { FLOOR, MeterChannel } from '../core/meter.ts';
import { gainOf, MASTER, MAX_VOLUME, TRACKS, type Mixer } from '../core/mixer.ts';
import { t } from '../i18n/index.ts';
import { formatPan } from './channel-controls.ts';
import { dragValue, knob, type Control } from './drag-value.ts';
import { createEffectList } from './effects.ts';
import { openRename } from './forms.ts';
import { onMenu } from './long-press.ts';
import { followLevels, formatDb, place } from './meter.ts';
import { trackName } from './names.ts';
import { openMenu } from './popup.ts';

export interface MixerHost {
  ctx: AudioContext;
  channels(): Channel[];
  selected(): Channel | undefined;
  hint(text: string): void;
}

export interface MixerView {
  el: HTMLElement;
  refresh(): void;
  destroy(): void;
}

/** Lo que ocupa el mando del fader, en píxeles. */
const THUMB = 24;

function div(className: string, ...children: Node[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

/** Mezclador: una tira por pista, con la general fija a la izquierda, y los efectos de la elegida. */
export function createMixerView(mixer: Mixer, { ctx, channels, selected, hint }: MixerHost): MixerView {
  const area = div('strips');
  const effects = createEffectList(mixer, hint);
  const el = div('mixer', area, effects.el);
  /** La pista cuyos efectos se ven. Va detrás del canal elegido mientras no se elija otra. */
  let current = MASTER;
  let followed: number | undefined;

  const strips = mixer.tracks.map((track, i) => {
    const title = () => trackName(i, track.name);
    const number = div('strip-number');
    const label = div('strip-label');
    const name = document.createElement('button');
    name.type = 'button';
    name.className = 'strip-name';
    name.append(number, label);

    const menu = (x: number, y: number) => {
      const channel = selected();
      openMenu(x, y, title(), [[
        [{
          label: t('menu.rename'),
          run: () => openRename({ name: title(), color: track.color }, x, y, (next, color) =>
            // Si se deja el nombre automático, sigue siéndolo.
            mixer.change(i, { name: next === title() ? track.name : next, color })),
        }],
        [
          ...(i === MASTER ? [] : [{ label: t('mixer.solo'), run: () => mixer.solo(i) }]),
          {
            label: t('mixer.route', { name: channel?.name ?? '' }), disabled: !channel || channel.mixerTrack === i,
            run: () => { if (channel) channel.mixerTrack = i; },
          },
        ],
        [{ label: t('reset'), run: () => mixer.change(i, { volume: 1, pan: 0, muted: false }) }],
      ]]);
    };
    onMenu(name, menu);
    name.onclick = () => {
      current = i;
      later();
    };

    const led = document.createElement('button');
    led.type = 'button';
    led.className = 'led';
    led.onclick = () => mixer.change(i, { muted: !track.muted });
    if (i !== MASTER) onMenu(led, () => mixer.solo(i));

    const pan = knob({
      label: 'pan', min: -100, max: 100, reset: 0, hint, format: formatPan,
      get: () => Math.round(track.pan * 100), change: (v) => mixer.change(i, { pan: v / 100 }),
    });

    const fader = div('fader');
    const thumb = fader.appendChild(div('fader-thumb'));
    thumb.style.height = `${THUMB}px`;
    const value = div('strip-value');
    const inDb = (v: number) => formatDb(20 * Math.log10(gainOf(v / 100)));
    const volume = dragValue(fader, {
      label: 'volume', min: 0, max: MAX_VOLUME * 100, reset: 100, hint, format: (v) => `${v} % (${inDb(v)} dB)`,
      get: () => Math.round(track.volume * 100), change: (v) => mixer.change(i, { volume: v / 100 }),
      // El mando va pegado al puntero.
      travel: () => fader.clientHeight - THUMB,
      paint(f, v, fraction) {
        f.style.setProperty('--at', String(fraction));
        value.textContent = inDb(v);
      },
    });

    const sides = [0, 1].map(() => {
      const cover = div('meter-cover');
      return { cover, bar: div('strip-bar', cover), state: new MeterChannel() };
    });
    const strip = div('strip', name, div('strip-row', led, pan.el), div('strip-body', fader, div('strip-meter', ...sides.map((s) => s.bar))), value);
    strip.setAttribute('role', 'group');

    const controls: Control[] = [pan, volume];
    const refresh = () => {
      const own = title();
      strip.setAttribute('aria-label', own);
      number.textContent = i === MASTER ? t('master') : String(i);
      // Sin nombre propio, dice qué canales entran en ella.
      label.textContent = track.name || (i === MASTER ? '' : channels().filter((c) => c.mixerTrack === i).map((c) => c.name).join(', '));
      name.title = label.textContent && label.textContent !== own ? `${own}: ${label.textContent}` : own;
      led.title = t(i === MASTER ? 'mixer.master' : 'mixer.track', { name: own });
      led.setAttribute('aria-label', led.title);
      led.setAttribute('aria-pressed', String(!track.muted));
      strip.classList.toggle('off', track.muted);
      strip.classList.toggle('selected', i === current);
      strip.classList.toggle('fx', track.effects.some(Boolean));
      if (track.color) strip.style.setProperty('--tint', track.color);
      else strip.style.removeProperty('--tint');
      for (const c of controls) c.refresh();
    };
    return { strip, sides, refresh };
  });
  area.append(...strips.map((s) => s.strip));

  // La rueda sobre un mando lo mueve; en el resto, desplaza las pistas.
  area.addEventListener('wheel', (e) => {
    if (e.defaultPrevented || e.deltaX !== 0) return;
    e.preventDefault();
    area.scrollLeft += e.deltaY;
  }, { passive: false });

  const moving = new Set<number>();
  const stopLevels = followLevels(ctx, mixer, ([, left, right, ...rest], now) => {
    const feed = (track: number, l: number, r: number) => {
      strips[track].sides[0].state.feed(l, now);
      strips[track].sides[1].state.feed(r, now);
      moving.add(track);
    };
    feed(MASTER, left, right);
    for (let i = 0; i < rest.length; i += 3) feed(rest[i], rest[i + 1], rest[i + 2]);
  }, (now) => {
    for (const track of moving) {
      let sounding = false;
      for (const { cover, state } of strips[track].sides) {
        const level = state.level(now);
        cover.style.transform = `scaleY(${1 - place(level)})`;
        sounding ||= level > FLOOR;
      }
      if (!sounding) moving.delete(track);
    }
    return moving.size > 0;
  });
  mixer.watch(true);

  // Arrastrar un mando avisa muchas veces por fotograma, y hay 126 pistas.
  let frame = 0;
  const refresh = () => {
    const routed = selected()?.mixerTrack;
    if (routed !== undefined && routed !== followed) current = routed;
    followed = routed;
    for (const s of strips) s.refresh();
    effects.show(current);
  };
  const later = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      refresh();
    });
  };
  const stopChanges = mixer.onChange(later);
  refresh();

  return {
    el, refresh: later,
    destroy() {
      mixer.watch(false);
      cancelAnimationFrame(frame);
      stopLevels();
      stopChanges();
    },
  };
}

/** La primera pista por la que no va nadie y que sigue de fábrica; si no hay, la general. */
export function freeTrack(mixer: Mixer, channels: readonly Channel[]): number {
  const used = new Set([...channels.map((c) => c.mixerTrack), ...mixer.state.map((s) => s.track)]);
  for (let i = 1; i < TRACKS; i++) if (!used.has(i)) return i;
  return MASTER;
}
