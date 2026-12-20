import type { Channel } from '../core/channel.ts';
import { DEFAULTS } from '../core/instrument.ts';
import { DEFAULT_SHAPE, moves, SHAPE_PARAMS, SHAPE_TARGETS, type ShapeTarget } from '../core/sampler-shape.ts';
import { BEATS } from '../core/synth-spec.ts';
import type { Envelope } from '../core/types.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { Hint } from './channel-controls.ts';
import { knob, labelled, type Control } from './drag-value.ts';
import { createEnvelopeGraph, toKnob, toSeconds, type EnvelopeSource } from './envelope-graph.ts';
import { createPiano, noteName } from './piano.ts';
import { paramLabel, synthControl } from './synth.ts';
import type { WindowTab } from './window.ts';

const ICON = '<svg viewBox="0 0 24 24"><path d="M4 19L9 6l4 8 6 5"/><circle cx="4" cy="19" r="2"/><circle cx="9" cy="5" r="2"/><circle cx="20" cy="19" r="2"/></svg>';
const NAMES: Record<ShapeTarget, Key> = { volume: 'volume', pan: 'pan', pitch: 'pitch', cutoff: 'fx.cut', resonance: 'fx.res' };
/** Lo último que se vio, para la próxima ventana. */
let last: ShapeTarget = 'volume';

/** Nombre completo de un mando, con aquello que mueve. */
export function shapeParamName(id: string): string {
  const p = SHAPE_PARAMS.find((x) => x.id === id);
  if (!p) return id;
  const own = t(paramLabel(p.label));
  const target = SHAPE_TARGETS.find((x) => id.startsWith(`${x}Lfo`) || id.startsWith(`${x}Env`));
  if (!target) return id === 'filter' ? `${t('synth.filter')} · ${own}` : own;
  return `${t(NAMES[target])} · ${t(id.startsWith(`${target}Lfo`) ? 'synth.lfo' : 'envelope')} · ${own}`;
}

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}
const button = (className: string) => {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = className;
  return el;
};

/** La envolvente de volumen, la que se enciende y se apaga. */
const volumeOf = (channel: Channel): EnvelopeSource => ({
  get: () => channel.params.envelope, set: (envelope) => channel.setParams({ envelope }),
  reset: DEFAULTS.envelope, on: () => channel.params.envelopeOn,
});

const STAGES = { delay: 'Delay', attack: 'Attack', hold: 'Hold', decay: 'Decay', sustain: 'Sustain', release: 'Release' } as const;
type Stage = keyof typeof STAGES;
/** La de otra cosa, que sale del filtro, los LFO y demás. Está apagada si no mueve nada. */
function envelopeOf(channel: Channel, target: ShapeTarget): EnvelopeSource {
  const read = (shape: Readonly<Record<string, number>>) => Object.fromEntries(
    (Object.keys(STAGES) as Stage[]).map((s) => [s, shape[`${target}Env${STAGES[s]}`]])) as unknown as Envelope;
  return {
    get: () => read(channel.params.shape), reset: read(DEFAULT_SHAPE), on: () => channel.params.shape[`${target}EnvAmount`] !== 0,
    set: (changes) => channel.setParams({ shape: Object.fromEntries(Object.entries(changes).map(([s, v]) => {
      const id = `${target}Env${STAGES[s as Stage]}`;
      return [id, Math.max(SHAPE_PARAMS.find((p) => p.id === id)!.min, v)];
    })) }),
  };
}

/** Todo lo que se mueve solo en un sample: cada cosa con su envolvente y su LFO, el filtro y la nota base. */
export function createEnvelopeTab(channel: Channel, hint: Hint, use: (control: Control) => HTMLElement): WindowTab {
  /** Los de una página se van con ella. */
  const shape = (id: string): Control => synthControl(SHAPE_PARAMS.find((p) => p.id === id)!, {
    get: () => channel.params.shape[id], change: (v) => channel.setParams({ shape: { [id]: v } }), hint, target: () => channel.target(`sampler.${id}`),
  });

  function volume(put: (c: Control) => HTMLElement): HTMLElement {
    const led = button('option');
    tag(led, 'label', 'envelope.volume');
    led.onclick = () => channel.setParams({ envelopeOn: !channel.params.envelopeOn });
    led.onpointerenter = () => hint(t('envelope.tip'));
    led.onpointerleave = () => hint('');
    const time = (key: Exclude<Stage, 'sustain'>) => put(labelled(key, knob({
      label: key, min: 0, max: 1000, reset: toKnob(DEFAULTS.envelope[key]), hint,
      get: () => toKnob(channel.params.envelope[key]), change: (v) => channel.setParams({ envelope: { [key]: toSeconds(v) } }),
      format: (v) => `${toSeconds(v).toFixed(3)} s`,
    }, 'ring blue')));
    const sustain = put(labelled('sustain', knob({
      label: 'sustain', min: 0, max: 100, reset: DEFAULTS.envelope.sustain * 100, hint,
      get: () => Math.round(channel.params.envelope.sustain * 100), change: (v) => channel.setParams({ envelope: { sustain: v / 100 } }),
      format: (v) => `${v} %`,
    }, 'ring blue')));
    const title = document.createElement('h3');
    title.append(div('line', put({ el: led, refresh: () => led.setAttribute('aria-pressed', String(channel.params.envelopeOn)) }),
      tag(document.createElement('span'), 'text', 'envelope.volume')));
    return div('box', title, put(createEnvelopeGraph(volumeOf(channel), hint)),
      div('line knobs', time('delay'), time('attack'), time('hold'), time('decay'), sustain, time('release')));
  }
  function other(target: ShapeTarget, put: (c: Control) => HTMLElement): HTMLElement {
    const el = div('box', tag(document.createElement('h3'), 'text', 'envelope'), put(createEnvelopeGraph(envelopeOf(channel, target), hint)),
      div('synth-controls', ...['Amount', ...Object.values(STAGES)].map((x) => put(shape(`${target}Env${x}`)))));
    el.setAttribute('role', 'group');
    return tag(el, 'label', 'envelope');
  }
  const group = (title: Key, ...content: Node[]) => {
    const el = div('box synth-group', tag(document.createElement('h3'), 'text', title), ...content);
    el.setAttribute('role', 'group');
    return tag(el, 'label', title);
  };
  function lfo(target: ShapeTarget, put: (c: Control) => HTMLElement): HTMLElement {
    const rate = put(shape(`${target}LfoRate`));
    // Al compás, la velocidad en hercios no cuenta.
    put({ el: rate, refresh: () => rate.classList.toggle('idle', BEATS[channel.params.shape[`${target}LfoBeat`]] !== 'hertz') });
    const control = (id: string) => put(shape(`${target}Lfo${id}`));
    return group('synth.lfo', div('synth-controls', control('Amount'), control('Shape'), control('Beat'), rate, control('Mode'), control('Delay'), control('Fade')));
  }

  return {
    id: 'envelope', label: () => t('envelope'), icon: ICON,
    createGui() {
      let page: Control[] = [];
      const put = (c: Control) => {
        c.refresh();
        page.push(c);
        return c.el;
      };
      const shown = div('shape-page');
      const tabs = SHAPE_TARGETS.map((target) => {
        const el = button('fx-tab');
        el.setAttribute('role', 'tab');
        tag(el, 'text', NAMES[target]);
        el.onclick = () => show(target);
        // Un punto avisa de que ahí se mueve algo.
        use({ el, refresh: () => el.classList.toggle('used', moves(channel.params.shape, target) || (target === 'volume' && channel.params.envelopeOn)) });
        return { target, el };
      });
      const lfoBox = div('shape-lfo');
      const show = (target: ShapeTarget) => {
        last = target;
        page = [];
        for (const tab of tabs) tab.el.setAttribute('aria-selected', String(tab.target === target));
        shown.replaceChildren(target === 'volume' ? volume(put) : other(target, put));
        lfoBox.replaceChildren(lfo(target, put));
      };
      show(last);
      use({ el: shown, refresh: () => { for (const c of page) c.refresh(); } });
      const list = div('fx-tabs shape-tabs', ...tabs.map((x) => x.el));
      list.setAttribute('role', 'tablist');

      const root = document.createElement('span');
      const fine = document.createElement('input');
      Object.assign(fine, { type: 'range', min: '-100', max: '100', step: '1' });
      tag(fine, 'label', 'fine');
      fine.oninput = () => {
        channel.fineTune = fine.valueAsNumber;
        hint(`${t('fine')}: ${t('unit.cents', { n: fine.value })}`);
      };
      fine.ondblclick = () => { channel.fineTune = 0; };
      fine.oncontextmenu = (e) => e.preventDefault();
      fine.onpointerdown = (e) => { if (e.button === 2) channel.fineTune = 0; };
      fine.onpointerleave = () => hint('');
      const piano = createPiano(channel, hint);
      requestAnimationFrame(piano.center);
      const reset = tag(button('key'), 'text', 'reset');
      reset.onclick = () => {
        channel.setParams({ root: DEFAULTS.root });
        channel.fineTune = 0;
        piano.center();
      };
      const fineLabel = document.createElement('label');
      fineLabel.className = 'line';
      fineLabel.append(tag(document.createElement('span'), 'text', 'fine'), use({ el: fine, refresh: () => { fine.valueAsNumber = channel.fineTune; } }));
      const title = document.createElement('h3');
      title.append(use({ el: root, refresh: () => { root.textContent = t('root', { note: noteName(channel.params.root) }); } }));

      return div('tab-envelope', list, shown, lfoBox, div('shape-row',
        group('synth.filter', div('synth-controls', ...['filter', 'cutoff', 'resonance'].map((id) => use(shape(id))))),
        div('box root-box', div('line root-line', title, reset, fineLabel), use(piano))));
    },
  };
}
