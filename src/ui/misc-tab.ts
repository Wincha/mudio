import type { Channel } from '../core/channel.ts';
import { MAX_GROUP, MAX_POLYPHONY, type SamplerParams } from '../core/instrument.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { GATE_MAX, GATE_MIN } from '../core/project-state.ts';
import type { ChannelTime } from '../core/song.ts';
import type { WindowTab } from './window.ts';
import { noteFxGroups } from './note-fx.ts';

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

/** Posición del mando del gate, de 0 a 1000. Al máximo, sin límite. */
const GATE_STEPS = 1000;
const gateOf = (at: number) => (at >= GATE_STEPS ? undefined : GATE_MIN * (GATE_MAX / GATE_MIN) ** (at / GATE_STEPS));
const gateAt = (gate?: number) => (gate === undefined ? GATE_STEPS : Math.round((GATE_STEPS * Math.log(gate / GATE_MIN)) / Math.log(GATE_MAX / GATE_MIN)));
const steps = (n: number) => t('unit.steps', { n: Math.round(n * 100) / 100 });

/** Swing, retraso y duración máxima de las notas de un canal: lo que hace con el tiempo, sea lo que sea lo que suene. */
export function timeGroup(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement): HTMLElement {
  const set = (change: Partial<ChannelTime>) => {
    const { gate: _, ...rest } = { ...channel.time, ...change };
    const gate = 'gate' in change ? change.gate : channel.time.gate;
    channel.time = gate === undefined ? rest : { ...rest, gate };
  };
  const control = (short: Key, label: Key, max: number, reset: number, get: () => number, change: (v: number) => void, format: (v: number) => string) =>
    use(labelled(short, knob({ label, min: 0, max, reset, hint, get, change, format })));
  return group('misc.time', 'misc.time.tip', div('line misc-line',
    control('misc.swing', 'misc.swing.label', 100, 100, () => Math.round(channel.time.swing * 100), (v) => set({ swing: v / 100 }), (v) => `${v} %`),
    control('misc.shift', 'misc.shift.label', 100, 0, () => Math.round(channel.time.shift * 100), (v) => set({ shift: v / 100 }), (v) => steps(v / 100)),
    control('misc.gate', 'misc.gate.label', GATE_STEPS, GATE_STEPS, () => gateAt(channel.time.gate), (v) => set({ gate: gateOf(v) }),
      (v) => (v >= GATE_STEPS ? t('misc.gate.none') : steps(gateOf(v)!)))));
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
