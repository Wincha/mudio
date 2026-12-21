import type { Channel } from '../core/channel.ts';
import { MAX_GROUP, MAX_POLYPHONY, type SamplerParams } from '../core/instrument.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { gateOf, TIME_KNOBS } from '../core/song.ts';
import type { WindowTab } from './window.ts';
import { NOTE_KNOB_LABELS, noteFxGroups } from './note-fx.ts';

const ICON = '<svg viewBox="0 0 24 24"><path d="M20 7a5 5 0 0 1-7 5l-7 8-3-3 8-7a5 5 0 0 1 6-7l-3 3 1 2 2 1z"/></svg>';

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}
function group(title: Key, tip: Key, ...content: Node[]): HTMLElement {
  const el = document.createElement('section');
  el.className = 'box';
  const note = tag(document.createElement('p'), 'text', tip);
  note.className = 'dim';
  el.append(tag(document.createElement('h3'), 'text', title), ...content, note);
  return el;
}

const steps = (n: number) => t('unit.steps', { n: Math.round(n * 100) / 100 });

/**
 * Swing, retraso y duración máxima de las notas de un canal: lo que hace con el tiempo, sea lo que sea lo que suene.
 * Se graban y se enlazan como los demás mandos.
 */
export function timeGroup(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement): HTMLElement {
  const control = (short: Key, id: string, reset: number, format: (v: number) => string) => {
    const k = TIME_KNOBS.find((x) => x.id === id)!;
    return use(labelled(short, knob({
      label: NOTE_KNOB_LABELS[id], min: k.min, max: k.max, reset, hint, format,
      get: () => k.get(channel.time), change: (v) => { channel.time = k.set(channel.time, v); }, target: () => channel.target(id),
    })));
  };
  const gate = TIME_KNOBS.find((x) => x.id === 'time.gate')!;
  return group('misc.time', 'misc.time.tip', div('line misc-line',
    control('misc.swing', 'time.swing', 100, (v) => `${v} %`),
    control('misc.shift', 'time.shift', 0, (v) => steps(v / 100)),
    control('misc.gate', 'time.gate', gate.max, (v) => (v >= gate.max ? t('misc.gate.none') : steps(gateOf(v)!)))));
}

/** Lo que no es sonido: con qué canales se corta y cuántas voces tiene. Vale para samples y sintetizadores. */
export function createMiscTab(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement): WindowTab {
  /** Un número de 0 a `max`, con el cero como apagado. */
  const number = (id: 'cutGroup' | 'cutBy' | 'polyphony', short: Key, label: Key, none: Key, max: number) =>
    use(labelled(short, lcd({
      label, min: 0, max, reset: 0, hint, format: (v) => (v === 0 ? t(none) : String(v)), short: (v) => (v === 0 ? '—' : String(v)),
      get: () => channel.params[id], change: (v) => channel.setParams({ [id]: v } satisfies Partial<SamplerParams>),
    }, 'lcd')));
  return {
    id: 'misc', label: () => t('misc'), icon: ICON,
    createGui() {
      const self = document.createElement('button');
      self.type = 'button';
      self.className = 'check';
      const led = document.createElement('i');
      led.className = 'option';
      self.append(led, tag(document.createElement('span'), 'text', 'menu.cutSelf'));
      self.onclick = () => channel.setParams({ cutSelf: !channel.params.cutSelf });
      const itself: Control = { el: self, refresh: () => { for (const x of [self, led]) x.setAttribute('aria-pressed', String(channel.params.cutSelf)); } };
      itself.refresh();
      const groups = group('misc.groups', 'misc.groups.tip', div('line misc-line',
        number('cutGroup', 'misc.cut', 'misc.cut.label', 'misc.none', MAX_GROUP),
        number('cutBy', 'misc.by', 'misc.by.label', 'misc.none', MAX_GROUP),
        use(itself)));
      // El de bombos es de una sola voz.
      const time = timeGroup(channel, hint, use);
      const notes = noteFxGroups(channel, hint, use);
      if (channel.synth?.id === 'kick') return div('tab-misc', groups, time, ...notes);
      return div('tab-misc', groups, time, group('misc.polyphony', 'misc.polyphony.tip',
        div('line misc-line', number('polyphony', 'misc.max', 'misc.max.label', 'misc.max.none', MAX_POLYPHONY))), ...notes);
    },
  };
}
