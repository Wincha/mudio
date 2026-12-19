import type { Channel } from '../core/channel.ts';
import { defaultSampleFx, specOf, type SampleFxId } from '../core/sample-fx.ts';
import { tag } from '../i18n/index.ts';
import { labelled, type Control } from './drag-value.ts';
import { specKnob } from './effects.ts';
import { createSelect } from './select.ts';

const FLAGS = ['reverse', 'normalize', 'dc', 'polarity', 'swap', 'fadeStereo'] as const;

function box(title: 'fx.tools' | 'fx.sound', ...content: Node[]): HTMLElement {
  const el = document.createElement('section');
  el.className = 'box';
  el.append(tag(document.createElement('h3'), 'text', title), ...content);
  return el;
}

function row(...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'fx-row';
  el.append(...content);
  return el;
}

/** Los efectos que se calculan sobre el sample del canal. */
export function createSampleFx(channel: Channel, hint: (text: string) => void): Control {
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    return c.el;
  };
  const toggle = (id: SampleFxId) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'tool';
    tag(el, 'text', `fx.${id}`);
    el.onclick = () => channel.setFx({ [id]: channel.fx[id] ? 0 : 1 });
    return use({ el, refresh: () => el.setAttribute('aria-pressed', String(channel.fx[id] === 1)) });
  };
  const dial = (id: SampleFxId) =>
    use(specKnob(specOf(id), `fx.${id}`, () => channel.fx[id], (value) => channel.setFx({ [id]: value }), hint, 'big ring orange'));

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'key';
  tag(reset, 'text', 'fx.clear');
  reset.onclick = () => channel.setFx(defaultSampleFx());

  const room = createSelect('fx.room', [{ value: 0, label: 'fx.room.near' }, { value: 1, label: 'fx.room.far' }],
    () => channel.fx.room, (value) => channel.setFx({ room: value }));
  const pogo = dial('pogo');
  tag(pogo, 'title', 'fx.pogo.tip');

  const el = document.createElement('div');
  el.className = 'sample-fx';
  el.append(
    box('fx.tools', row(...FLAGS.map(toggle), reset)),
    box('fx.sound',
      row(pogo, dial('boost'), toggle('clip'), dial('eq'), dial('cut'), dial('res'), dial('ring'), dial('ringFreq')),
      row(dial('reverb'), use(labelled('fx.room', room)), dial('stereo'), dial('fadeIn'), dial('fadeOut'), dial('trim'))));
  const refresh = () => { for (const c of controls) c.refresh(); };
  refresh();
  return { el, refresh };
}
