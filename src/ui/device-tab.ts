import type { Channel } from '../core/channel.ts';
import type { MidiOut } from '../core/midi/sender.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { labelled, lcd, type Control } from './drag-value.ts';
import { timeGroup } from './misc-tab.ts';
import { noteFxGroups } from './note-fx.ts';
import { createPiano } from './piano.ts';
import { openMenu } from './popup.ts';
import type { WindowTab } from './window.ts';

/** Los equipos a los que se puede mandar. */
export interface Devices {
  names(): string[];
  /** Abre donde se conectan. */
  connect(): void;
}

const ICON = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M7.5 12h0M9 8.5h0M12 7h0M15 8.5h0M16.5 12h0" stroke-width="2.4"/><path d="M10 20.5v-3h4v3"/></svg>';

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}
const text = (key: Key, className = '') => {
  const el = tag(document.createElement('span'), 'text', key);
  el.className = className;
  return el;
};

/** La ventana de un canal que toca un equipo externo: cuál, por qué canal MIDI y con qué sonido. */
export function createDeviceTab(channel: Channel, devices: Devices, hint: Hint, use: (control: Control) => HTMLElement): WindowTab {
  const now = (): MidiOut => channel.midi ?? { output: '', channel: 0 };
  const change = (to: Partial<MidiOut>) => channel.setMidi({ ...now(), ...to });
  return {
    id: 'device', label: () => t('device'), icon: ICON,
    createGui() {
      const picker = document.createElement('button');
      picker.type = 'button';
      picker.className = 'select-box';
      picker.setAttribute('aria-haspopup', 'menu');
      tag(picker, 'label', 'device.output');
      const name = picker.appendChild(document.createElement('span'));
      picker.onclick = () => {
        const { left, bottom } = picker.getBoundingClientRect();
        const { output } = now();
        openMenu(left, bottom, t('device.output'), [[
          ['', ...devices.names()].map((own) => ({ label: own || t('device.none'), checked: own === output, run: () => change({ output: own }) })),
          [{ label: t('device.connect'), run: devices.connect }],
        ]]);
      };
      const output: Control = {
        el: picker,
        refresh() {
          const own = now().output;
          name.textContent = !own ? t('device.none') : devices.names().includes(own) ? own : t('device.away', { name: own });
        },
      };
      output.refresh();
      const line = lcd({
        label: 'device.channel', min: 1, max: 16, reset: 1, hint, format: String,
        get: () => now().channel + 1, change: (v) => change({ channel: v - 1 }),
      }, 'lcd');
      const program = lcd({
        label: 'device.program', min: 0, max: 128, reset: 0, hint, format: (v) => (v === 0 ? t('device.program.none') : String(v)), short: (v) => (v === 0 ? '—' : String(v)),
        get: () => (now().program ?? -1) + 1, change: (v) => change({ program: v === 0 ? undefined : v - 1 }),
      }, 'lcd');
      // Lo que va a un equipo no pasa por la zona de teclas.
      const piano = createPiano(channel, hint, false);
      requestAnimationFrame(piano.center);
      use(output);
      return div('tab-device', div('device-row', use(labelled('device.output', output)), use(labelled('device.channel', line)), use(labelled('device.program', program))),
        text('device.tip', 'dim'), timeGroup(channel, hint, use), ...noteFxGroups(channel, hint, use, false), use(piano));
    },
  };
}
