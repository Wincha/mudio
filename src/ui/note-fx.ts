import type { Channel } from '../core/channel.ts';
import { ARP_MODES, NO_NOTE_FX, type Arpeggio, type Echo, type NoteFx, type Tracking } from '../core/note-fx.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { formatPan, type Hint } from './channel-controls.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { noteName } from './piano.ts';
import { createSelect } from './select.ts';

// Tiempos con sentido musical, en pasos: tresillos y puntillos incluidos.
const ARP_TIMES = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 2 / 3, 1, 4 / 3, 3 / 2, 2, 3, 4];
const ECHO_TIMES = [...ARP_TIMES, 6, 8, 12, 16];

/** Un número de pasos como fracción: «1/3», «3/2», «4». */
function fraction(n: number): string {
  for (const d of [1, 2, 3, 4, 6, 8]) {
    const top = n * d;
    if (Math.abs(top - Math.round(top)) < 1e-6) return d === 1 ? String(Math.round(top)) : `${Math.round(top)}/${d}`;
  }
  return String(Math.round(n * 100) / 100);
}
const nearest = (times: number[], value: number) =>
  times.reduce((best, x, i) => (Math.abs(Math.log(x / value)) < Math.abs(Math.log(times[best] / value)) ? i : best), 0);

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}
function group(className: string, title: Key, tip: Key, ...content: Node[]): HTMLElement {
  const el = document.createElement('section');
  el.className = `box ${className}`;
  const note = tag(document.createElement('p'), 'text', tip);
  note.className = 'dim';
  el.append(tag(document.createElement('h3'), 'text', title), ...content, note);
  return el;
}

/**
 * Arpegiador, eco y seguimiento de las notas de un canal. Cambian lo que se compila, así que valen
 * para todo lo que toque el canal: un sample, un sintetizador o un equipo MIDI.
 */
export function noteFxGroups(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement, tracking = true): HTMLElement[] {
  const fx = () => channel.noteFx;
  const arp = (change: Partial<Arpeggio>) => { channel.noteFx = { ...fx(), arp: { ...fx().arp, ...change } }; };
  const echo = (change: Partial<Echo>) => { channel.noteFx = { ...fx(), echo: { ...fx().echo, ...change } }; };
  const track = (change: Partial<Tracking>) => { channel.noteFx = { ...fx(), tracking: { ...fx().tracking, ...change } }; };

  type Get = (f: NoteFx) => number;
  const percent = (short: Key, label: Key, min: number, get: Get, change: (v: number) => void, format = (v: number) => `${v} %`) =>
    use(labelled(short, knob({
      label, min, max: 100, reset: Math.round(get(NO_NOTE_FX) * 100), hint,
      get: () => Math.round(get(fx()) * 100), change: (v) => change(v / 100), format,
    })));
  const count = (short: Key, label: Key, min: number, max: number, get: Get, change: (v: number) => void, format: (v: number) => string, display?: (v: number) => string) =>
    use(labelled(short, lcd({ label, min, max, reset: get(NO_NOTE_FX), hint, format, short: display, get: () => get(fx()), change }, 'lcd')));
  /** Un mando que salta entre los tiempos de la lista. */
  const time = (label: Key, times: number[], get: Get, change: (v: number) => void) =>
    use(labelled('nfx.time', knob({
      label, min: 0, max: times.length - 1, reset: nearest(times, get(NO_NOTE_FX)), hint,
      get: () => nearest(times, get(fx())), change: (i) => change(times[i]), format: (i) => t('unit.steps', { n: fraction(times[i]) }),
    })));

  const mode = use(labelled('nfx.mode', createSelect('nfx.mode', ARP_MODES.map((value) => ({ value, label: `nfx.mode.${value}` as const })),
    () => fx().arp.mode, (m) => arp({ mode: m }))));
  const arpeggiator = group('note-arp', 'nfx.arp', 'nfx.arp.tip', div('line misc-line',
    mode,
    time('nfx.arp.time', ARP_TIMES, (f) => f.arp.time, (v) => arp({ time: v })),
    percent('misc.gate', 'nfx.arp.gate', 5, (f) => f.arp.gate, (v) => arp({ gate: v })),
    count('range', 'nfx.range', 1, 4, (f) => f.arp.range, (v) => arp({ range: v }), (v) => t('unit.octaves', { n: v })),
    count('nfx.repeat', 'nfx.repeat.label', 1, 8, (f) => f.arp.repeat, (v) => arp({ repeat: v }), String)));

  const ping = document.createElement('button');
  ping.type = 'button';
  ping.className = 'check';
  const led = document.createElement('i');
  led.className = 'option';
  ping.append(led, tag(document.createElement('span'), 'text', 'nfx.pingPong'));
  ping.onclick = () => echo({ pingPong: !fx().echo.pingPong });
  const pingPong = use({ el: ping, refresh: () => { for (const x of [ping, led]) x.setAttribute('aria-pressed', String(fx().echo.pingPong)); } });
  const echoes = group('note-echo', 'nfx.echo', 'nfx.echo.tip', div('line misc-line',
    count('nfx.echoes', 'nfx.echoes.label', 0, 10, (f) => f.echo.count, (v) => echo({ count: v }),
      (v) => (v === 0 ? t('misc.none') : String(v)), (v) => (v === 0 ? '—' : String(v))),
    percent('nfx.feed', 'nfx.feed.label', 0, (f) => f.echo.feed, (v) => echo({ feed: v })),
    percent('pan', 'nfx.echo.pan', -100, (f) => f.echo.pan, (v) => echo({ pan: v }), formatPan),
    count('pitch', 'nfx.echo.pitch', -12, 12, (f) => f.echo.pitch, (v) => echo({ pitch: v }), (v) => t('unit.semitones', { n: v })),
    time('nfx.echo.time', ECHO_TIMES, (f) => f.echo.time, (v) => echo({ time: v })),
    pingPong));

  if (!tracking) return [arpeggiator, echoes];
  return [arpeggiator, echoes, group('note-tracking', 'nfx.tracking', 'nfx.tracking.tip', div('line misc-line',
    percent('nfx.velocityPan', 'nfx.velocityPan.label', -100, (f) => f.tracking.velocityPan, (v) => track({ velocityPan: v }), formatPan),
    percent('nfx.velocityMid', 'nfx.velocityMid.label', 0, (f) => f.tracking.velocityMid, (v) => track({ velocityMid: v })),
    percent('nfx.keyPan', 'nfx.keyPan.label', -100, (f) => f.tracking.keyPan, (v) => track({ keyPan: v }), formatPan),
    count('nfx.keyMid', 'nfx.keyMid.label', 0, 127, (f) => f.tracking.keyMid, (v) => track({ keyMid: v }), noteName, noteName)))];
}
