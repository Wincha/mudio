import type { Channel } from '../core/channel.ts';
import { noteName } from '../core/note-name.ts';
import { withoutPad, withPad, type Pad } from '../core/pads.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { openWindow } from './window.ts';

export interface PadsHost {
  /** Los canales que se pueden tocar, con su color. */
  channels(): readonly { channel: Channel; color: string }[];
  /** Los de una batería que siga General MIDI, para cada canal. */
  general(channels: readonly Channel[]): Pad[][];
  /** Si hay algún equipo del que esperar un golpe. */
  ready(): boolean;
  hold(on: boolean): void;
  closed(): void;
}
export interface PadsWindow {
  /** Ha llegado un golpe: es del canal que se está mirando. */
  learn(pad: Pad): void;
  choose(channel: Channel): void;
  refresh(): void;
}

/** Qué toca cada parche de una batería, o cada pad de un teclado: se elige un canal y se golpea. */
export function openPads(host: PadsHost, first: Channel): PadsWindow {
  let chosen = first;
  const list = div('pads-list');
  list.setAttribute('role', 'group');
  tag(list, 'label', 'pads');
  const about = document.createElement('p');
  about.setAttribute('role', 'status');

  /** Todo a la vez es un solo paso del historial. */
  function put(kit: readonly (readonly Pad[])[]): void {
    host.hold(true);
    host.channels().forEach(({ channel }, i) => { if (kit[i].length !== channel.pads.length || kit[i].some((p, k) => p !== channel.pads[k])) channel.pads = kit[i]; });
    host.hold(false);
    show();
  }

  function show(): void {
    const all = host.channels();
    about.textContent = t(host.ready() ? 'pads.tip' : 'pads.none', { channel: chosen.name });
    // El foco no se pierde al rehacer la lista.
    const at = [...list.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
    list.replaceChildren(...all.map(({ channel, color }) => {
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'pads-channel';
      pick.style.setProperty('--own', color);
      pick.textContent = channel.name;
      pick.setAttribute('aria-pressed', String(channel === chosen));
      pick.onclick = () => choose(channel);
      return div('pads-row', pick, ...channel.pads.map((pad) => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'pads-note';
        const name = `${noteName(pad.note)} · ${pad.note}`;
        chip.textContent = `${name} ×`;
        chip.title = t('pads.remove', { note: name });
        chip.setAttribute('aria-label', chip.title);
        chip.onclick = () => { channel.pads = withoutPad(channel.pads, pad); show(); };
        return chip;
      }));
    }));
    if (at >= 0) [...list.querySelectorAll('button')].at(Math.min(at, list.querySelectorAll('button').length - 1))?.focus();
  }
  function choose(channel: Channel): void {
    chosen = channel;
    show();
    list.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' });
  }

  const el = div('tab-pads', about, list, div('melody-foot',
    keyButton('pads.general', () => put(host.general(host.channels().map((c) => c.channel)))),
    keyButton('pads.clear', () => put(host.channels().map(() => [])))));
  openWindow({
    id: 'pads', title: () => t('pads'),
    tabs: [{ id: 'pads', label: () => t('pads'), icon: '', createGui: () => el }],
    onClose: host.closed,
  });
  choose(first);
  return {
    learn(pad) {
      const all = host.channels();
      const at = all.findIndex((c) => c.channel === chosen);
      if (at >= 0) put(withPad(all.map((c) => c.channel.pads), at, pad));
    },
    choose, refresh: show,
  };
}
