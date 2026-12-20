import type { Channel } from '../core/channel.ts';
import { readSynthParams, SYNTH_PARAMS } from '../core/synth.ts';
import { synthPresets } from '../core/synth-presets.ts';
import { t, tag, type Args, type Key } from '../i18n/index.ts';
import { labelled, type Control } from './drag-value.ts';
import { specKnob } from './effects.ts';
import { createPiano } from './piano.ts';
import { createPresetBar, type PresetBar, type PresetGroup } from './presets.ts';
import { createSelect } from './select.ts';
import type { WindowTab } from './window.ts';

type Hint = (text: string) => void;

const ICONS = {
  oscillators: '<svg viewBox="0 0 24 24"><path d="M2 12c2-8 5-8 7 0s5 8 7 0M16 12l3-6v12l3-6"/></svg>',
  shape: '<svg viewBox="0 0 24 24"><path d="M2 8h8c4 0 4 12 8 12h4"/><path d="M2 20l5-5"/><circle cx="11" cy="8" r="2"/></svg>',
};

const FACTORY: PresetGroup[] = [
  { presets: [{ name: 'preset.default', values: readSynthParams() }] },
  ...synthPresets.map(({ category, presets }): PresetGroup => ({
    category: `presets.${category}`,
    presets: presets.map(({ name, params }) => ({ name: `preset.synth.${name}` as const, values: readSynthParams(params) })),
  })),
];

const NAMES = { level: 'volume', fine: 'fine', pan: 'pan', cutoff: 'fx.cut', resonance: 'fx.res', attack: 'attack', decay: 'decay',
  sustain: 'sustain', release: 'release', pitch: 'pitch', shape: 'param.shape' } as const;
const nameOf = (label: (typeof SYNTH_PARAMS)[number]['label']): Key =>
  (label in NAMES ? NAMES[label as keyof typeof NAMES] : `synth.${label as Exclude<typeof label, keyof typeof NAMES>}`);

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

/** Para la ventana de un canal que es un sintetizador: sus pestañas y la barra de presets. */
export function createSynthUi(channel: Channel, hint: Hint): { tabs: WindowTab[]; presets: PresetBar; refresh(): void } {
  const controls = new Set<Control>();
  const use = (c: Control) => {
    controls.add(c);
    return c.el;
  };
  const control = (id: string) => {
    const p = SYNTH_PARAMS.find((x) => x.id === id)!;
    const name = nameOf(p.label);
    // Si el canal deja de ser un sintetizador, su ventana tarda un instante en cerrarse.
    const get = () => channel.synth?.[id] ?? p.reset;
    const change = (value: number) => channel.setSynth({ [id]: value });
    if (!p.choices) return use(specKnob(p, name, get, change, hint, `big ring ${p.label === 'level' ? 'orange' : 'blue'}`));
    return use(labelled(name, createSelect(name, p.choices.map((c, value) => ({ value, label: `choice.${c}` as const })), get, change)));
  };
  /** Con nombre: hay mandos que se llaman igual en varios. */
  const group = (title: Key, ids: string[], args?: Args) => {
    const heading = tag(document.createElement('h3'), 'text', title, args);
    const el = div('box synth-group', heading, div('synth-controls', ...ids.map(control)));
    el.setAttribute('role', 'group');
    return tag(el, 'label', title, args);
  };
  const adsr = (prefix: string) => ['Attack', 'Decay', 'Sustain', 'Release'].map((stage) => prefix + stage);
  const page = (...rows: Node[]) => {
    const piano = createPiano(channel, hint, false);
    requestAnimationFrame(piano.center);
    return div('tab-synth', ...rows, piano.el);
  };

  const tabs: WindowTab[] = [{
    id: 'oscillators', label: () => t('synth.oscillators'), icon: ICONS.oscillators,
    createGui: () => page(
      div('synth-row', ...[1, 2, 3].map((n) =>
        group('synth.oscillator', ['shape', 'level', 'pan', 'coarse', 'fine', 'width'].map((id) => id + n), { n }))),
      div('synth-row wide', group('synth.unison', ['voices', 'detune', 'spread', 'random']), group('synth.notes', ['mono', 'glide']))),
  }, {
    id: 'filter', label: () => t('synth.shaping'), icon: ICONS.shape,
    createGui: () => page(
      div('synth-row', group('synth.filter', ['filter', 'cutoff', 'resonance', 'amount', 'tracking'])),
      div('synth-row', group('synth.filterEnvelope', adsr('filter')), group('envelope.volume', adsr('amp'))),
      div('synth-row', group('synth.lfo', ['lfoShape', 'lfoRate', 'lfoFade', 'lfoPitch', 'lfoCutoff', 'lfoLevel']))),
  }];

  return {
    tabs,
    presets: createPresetBar({
      kind: 'synth.trio', owner: channel, factory: FACTORY, listed: true,
      get: () => readSynthParams(channel.synth), set: (values) => channel.setSynth(readSynthParams(values)),
    }),
    refresh() { for (const c of controls) c.refresh(); },
  };
}
