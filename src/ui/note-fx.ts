import type { Channel } from '../core/channel.ts';
import { ARP_MODES, ARP_TIMES, ECHO_TIMES, NO_NOTE_FX, NOTE_FX_KNOBS, type Arpeggio, type Echo } from '../core/note-fx.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { formatPan, type Hint } from './channel-controls.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { noteName } from './piano.ts';
import { createSelect } from './select.ts';

/** El nombre de cada mando de lo que hace un canal con sus notas, por su identificador (`time.swing`, `arp.gate`…). */
export const NOTE_KNOB_LABELS: Record<string, Key> = {
  'time.swing': 'misc.swing.label',
  'time.shift': 'misc.shift.label',
  'time.gate': 'misc.gate.label',
  'arp.time': 'nfx.arp.time',
  'arp.gate': 'nfx.arp.gate',
  'arp.range': 'nfx.range',
  'arp.repeat': 'nfx.repeat.label',
  'echo.count': 'nfx.echoes.label',
  'echo.feed': 'nfx.feed.label',
  'echo.pan': 'nfx.echo.pan',
  'echo.pitch': 'nfx.echo.pitch',
  'echo.time': 'nfx.echo.time',
  'tracking.velocityPan': 'nfx.velocityPan.label',
  'tracking.velocityMid': 'nfx.velocityMid.label',
  'tracking.keyPan': 'nfx.keyPan.label',
  'tracking.keyMid': 'nfx.keyMid.label',
};

/** Un número de pasos como fracción: «1/3», «3/2», «4». */
function fraction(n: number): string {
  for (const d of [1, 2, 3, 4, 6, 8]) {
    const top = n * d;
    if (Math.abs(top - Math.round(top)) < 1e-6) return d === 1 ? String(Math.round(top)) : `${Math.round(top)}/${d}`;
  }
  return String(Math.round(n * 100) / 100);
}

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

  /** Lo que tiene cada mando: su recorrido, su valor y su identificador, para grabarlo y enlazarlo. */
  const spec = (id: string) => {
    const k = NOTE_FX_KNOBS.find((x) => x.id === id)!;
    return {
      label: NOTE_KNOB_LABELS[id], min: k.min, max: k.max, reset: k.get(NO_NOTE_FX), hint,
      get: () => k.get(fx()), change: (v: number) => { channel.noteFx = k.set(fx(), v); }, target: () => channel.target(id),
    };
  };
  const percent = (short: Key, id: string, format = (v: number) => `${v} %`) => use(labelled(short, knob({ ...spec(id), format })));
  const count = (short: Key, id: string, format: (v: number) => string, display?: (v: number) => string) =>
    use(labelled(short, lcd({ ...spec(id), format, short: display }, 'lcd')));
  /** Un mando que salta entre los tiempos de la lista. */
  const time = (id: string, times: number[]) =>
    use(labelled('nfx.time', knob({ ...spec(id), format: (i) => t('unit.steps', { n: fraction(times[i]) }) })));

  const mode = use(labelled('nfx.mode', createSelect('nfx.mode', ARP_MODES.map((value) => ({ value, label: `nfx.mode.${value}` as const })),
    () => fx().arp.mode, (m) => arp({ mode: m }))));
  const arpeggiator = group('note-arp', 'nfx.arp', 'nfx.arp.tip', div('line misc-line',
    mode,
    time('arp.time', ARP_TIMES),
    percent('misc.gate', 'arp.gate'),
    count('range', 'arp.range', (v) => t('unit.octaves', { n: v })),
    count('nfx.repeat', 'arp.repeat', String)));

  const ping = document.createElement('button');
  ping.type = 'button';
  ping.className = 'check';
  const led = document.createElement('i');
  led.className = 'option';
  ping.append(led, tag(document.createElement('span'), 'text', 'nfx.pingPong'));
  ping.onclick = () => echo({ pingPong: !fx().echo.pingPong });
  const pingPong = use({ el: ping, refresh: () => { for (const x of [ping, led]) x.setAttribute('aria-pressed', String(fx().echo.pingPong)); } });
  const echoes = group('note-echo', 'nfx.echo', 'nfx.echo.tip', div('line misc-line',
    count('nfx.echoes', 'echo.count', (v) => (v === 0 ? t('misc.none') : String(v)), (v) => (v === 0 ? '—' : String(v))),
    percent('nfx.feed', 'echo.feed'),
    percent('pan', 'echo.pan', formatPan),
    count('pitch', 'echo.pitch', (v) => t('unit.semitones', { n: v })),
    time('echo.time', ECHO_TIMES),
    pingPong));

  if (!tracking) return [arpeggiator, echoes];
  return [arpeggiator, echoes, group('note-tracking', 'nfx.tracking', 'nfx.tracking.tip', div('line misc-line',
    percent('nfx.velocityPan', 'tracking.velocityPan', formatPan),
    percent('nfx.velocityMid', 'tracking.velocityMid'),
    percent('nfx.keyPan', 'tracking.keyPan', formatPan),
    count('nfx.keyMid', 'tracking.keyMid', noteName, noteName)))];
}
