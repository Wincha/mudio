import type { Channel } from '../core/channel.ts';
import { changesSound, defaultSampleFx, specOf, type SampleFxId } from '../core/sample-fx.ts';
import { guessTempo, NO_STRETCH, STRETCH_MODES, STRETCH_SPECS, type Stretch } from '../core/stretch.ts';
import { tag } from '../i18n/index.ts';
import { labelled, type Control } from './drag-value.ts';
import { specKnob } from './effects.ts';
import { createSelect } from './select.ts';

type TabId = 'tools' | 'sound' | 'stretch';
const TABS: Record<TabId, readonly SampleFxId[]> = {
  tools: ['reverse', 'normalize', 'dc', 'polarity', 'swap', 'fadeStereo', 'fadeIn', 'fadeOut', 'trim'],
  sound: ['pogo', 'boost', 'clip', 'eq', 'cut', 'res', 'reverb', 'room', 'stereo', 'ring', 'ringFreq'],
  stretch: [],
};
/** La última pestaña vista, para la próxima ventana. */
let last: TabId = 'tools';

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

function button(className: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  return el;
}

/** Los efectos que se calculan sobre el sample del canal, en dos pestañas. */
export function createSampleFx(channel: Channel, hint: (text: string) => void): Control {
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    return c.el;
  };
  const flip = (id: SampleFxId) => () => channel.setFx({ [id]: channel.fx[id] ? 0 : 1 });
  const pressed = (id: SampleFxId) => String(channel.fx[id] === 1);
  /** Piloto con su texto al lado: se pulsa en cualquiera de los dos. */
  const check = (id: SampleFxId) => {
    const el = button('check');
    const led = document.createElement('i');
    led.className = 'option';
    el.append(led, tag(document.createElement('span'), 'text', `fx.${id}`));
    el.onclick = flip(id);
    return use({ el, refresh: () => { for (const x of [el, led]) x.setAttribute('aria-pressed', pressed(id)); } });
  };
  const dial = (id: SampleFxId) =>
    use(specKnob(specOf(id), `fx.${id}`, () => channel.fx[id], (value) => channel.setFx({ [id]: value }), hint, 'big ring orange'));
  const clip = () => {
    const el = button('option');
    tag(el, 'label', 'fx.clip');
    el.onclick = flip('clip');
    return use(labelled('fx.clip', { el, refresh: () => el.setAttribute('aria-pressed', pressed('clip')) }));
  };
  const room = () => use(labelled('fx.room', createSelect('fx.room',
    [{ value: 0, label: 'fx.room.near' }, { value: 1, label: 'fx.room.far' }],
    () => channel.fx.room, (value) => channel.setFx({ room: value }))));

  /** Lo de estirar: con el modo apagado, lo demás no hace nada. */
  const change = (to: Partial<Stretch>) => { channel.stretch = { ...NO_STRETCH, mode: 'voice', ...channel.stretch, ...to }; };
  const stretchKnob = (id: 'time' | 'shift' | 'bpm') => use(specKnob(STRETCH_SPECS[id], `stretch.${id}`,
    () => channel.stretch?.[id] || STRETCH_SPECS[id].reset, (value) => change({ [id]: value }), hint, 'big ring orange'));
  const mode = () => use(labelled('stretch.mode', createSelect('stretch.mode',
    [{ value: '' as const, label: 'stretch.off' as const }, ...STRETCH_MODES.map((value) => ({ value, label: `stretch.${value}` as const }))],
    () => channel.stretch?.mode ?? '', (value) => {
      if (value) change({ mode: value });
      else channel.stretch = undefined;
    })));
  const tempo = stretchKnob('bpm');
  const follow = () => {
    const el = button('check');
    const led = document.createElement('i');
    led.className = 'option';
    el.append(led, tag(document.createElement('span'), 'text', 'stretch.follow'));
    // Al encenderlo se propone el tempo que le cuadra por lo que dura.
    el.onclick = () => change({ bpm: channel.stretch?.bpm ? 0 : guessTempo(channel.seconds, channel.songTempo) });
    return use({ el, refresh() {
      const on = !!channel.stretch?.bpm;
      for (const x of [el, led]) x.setAttribute('aria-pressed', String(on));
      tempo.classList.toggle('off', !on);
    } });
  };

  const group = (...content: Node[]) => div('fx-group', ...content);
  const pogo = dial('pogo');
  tag(pogo, 'title', 'fx.pogo.tip');
  const pages: Record<TabId, HTMLElement> = {
    tools: div('fx-page',
      div('checks', ...(['reverse', 'normalize', 'dc', 'polarity', 'swap', 'fadeStereo'] as const).map(check)),
      div('fx-row', group(dial('fadeIn'), dial('fadeOut')), group(dial('trim')))),
    sound: div('fx-page',
      div('fx-row', group(pogo), group(dial('boost'), clip(), dial('eq')), group(dial('cut'), dial('res'))),
      div('fx-row', group(dial('reverb'), room()), group(dial('stereo')), group(dial('ring'), dial('ringFreq')))),
    stretch: div('fx-page',
      div('fx-row', group(mode())),
      div('checks', follow()),
      div('fx-row', group(tempo), group(stretchKnob('time'), stretchKnob('shift')))),
  };

  const tabs = Object.keys(TABS).map((key) => {
    const id = key as TabId;
    const el = button('fx-tab');
    el.setAttribute('role', 'tab');
    tag(el, 'text', `fx.${id}`);
    el.onclick = () => show(id);
    // Un punto avisa de que hay algo puesto, aunque se esté viendo la otra.
    controls.push({ el, refresh: () => el.classList.toggle('used', id === 'stretch' ? channel.stretch !== undefined : changesSound(channel.fx, TABS[id])) });
    return { id, el };
  });
  const show = (id: TabId) => {
    last = id;
    for (const tab of tabs) {
      tab.el.setAttribute('aria-selected', String(tab.id === id));
      pages[tab.id].classList.toggle('off', tab.id !== id);
    }
  };
  const list = div('fx-tabs', ...tabs.map((x) => x.el));
  list.setAttribute('role', 'tablist');

  const reset = button('key');
  tag(reset, 'text', 'fx.clear');
  reset.onclick = () => {
    channel.setFx(defaultSampleFx());
    channel.stretch = undefined;
  };
  controls.push({ el: reset, refresh: () => { reset.disabled = !changesSound(channel.fx) && !channel.stretch; } });

  const el = div('box sample-fx', div('fx-head', list, reset), div('fx-pages', ...Object.values(pages)));
  const refresh = () => { for (const c of controls) c.refresh(); };
  show(last);
  refresh();
  return { el, refresh };
}
