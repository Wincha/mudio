import type { Channel } from '../core/channel.ts';
import { DEFAULTS } from '../core/instrument.ts';
import type { PresetFile, PresetSample } from '../core/preset-file.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { readSamplerValues, SAMPLER, samplerValues } from '../core/sampler-preset.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { muteLed, panKnob, trackLcd, volumeKnob, type Hint } from './channel-controls.ts';
import { AUDIO_FILES } from './channel-menu.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createEnvelopeGraph, toKnob, toSeconds } from './envelope-graph.ts';
import { trackName } from './names.ts';
import { createSampleFx } from './sample-fx.ts';
import { dropSound, soundOf, type Sound } from './sound-drag.ts';
import { createPiano, noteName } from './piano.ts';
import { createPresetBar } from './presets.ts';
import { createSynthUi } from './synth.ts';
import { createDeviceTab, type Devices } from './device-tab.ts';
import { createMiscTab } from './misc-tab.ts';
import { createWaveform } from './waveform.ts';
import { findWindow, openWindow, type WindowTab } from './window.ts';

const ICONS = {
  sample: '<svg viewBox="0 0 24 24"><path d="M2 12h2M5 9v6M8 6v12M11 3v18M14 7v10M17 5v14M20 10v4M22 12h1"/></svg>',
  envelope: '<svg viewBox="0 0 24 24"><path d="M4 19L9 6l4 8 6 5"/><circle cx="4" cy="19" r="2"/><circle cx="9" cy="5" r="2"/><circle cx="20" cy="19" r="2"/></svg>',
};

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K, className: string, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...children);
  return el;
}

const text = (key: Key) => tag(make('span', ''), 'text', key);
const panel = (title: Node, ...content: (Node | string)[]) =>
  make('section', 'box', make('h3', '', title), ...content);

function button(label: Key, onclick: () => void): HTMLButtonElement {
  const b = tag(make('button', 'key'), 'text', label);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}

export interface ChannelWindowEvents {
  hint: Hint;
  isEmpty(): boolean;
  /** Carga un sonido en el canal. Rechaza con un mensaje legible. */
  load(sound: Sound): Promise<void>;
  /** Pone un preset de archivo, que puede cambiar el instrumento. Rechaza con un mensaje legible. */
  openPreset(preset: PresetFile): Promise<void>;
  /** El sample del canal, para guardarlo en un preset. Nada si está vacío. */
  presetSample(): PresetSample | undefined;
  devices: Devices;
}

/** Abre la ventana del canal o, si ya estaba abierta, la cierra. Si se había quedado fuera de la vista, la trae. */
export function toggleChannelWindow(id: string, channel: Channel, events: ChannelWindowEvents): void {
  const { hint, isEmpty, load } = events;
  const current = findWindow(id);
  if (current) {
    if (!current.rescue()) current.close();
    return;
  }

  const controls = new Set<Control>();
  const use = <T extends Control>(c: T): T => {
    controls.add(c);
    return c;
  };

  const pitch = use(labelled('pitch', knob({
    label: 'pitch', min: -100, max: 100, reset: 0, hint,
    get: () => Math.round(channel.pitch * 100), change: (v) => { channel.pitch = v / 100; },
    format: (v) => t('unit.semitones', { n: ((v / 100) * channel.pitchRange).toFixed(2) }), target: () => channel.target('pitch'),
  })));
  const range = use(labelled('range', lcd({
    label: 'range.label', min: 1, max: 48, reset: 2, hint,
    get: () => channel.pitchRange, change: (v) => { channel.pitchRange = v; }, format: (n) => t('unit.semitones', { n }),
  }, 'lcd')));
  const header = make('div', 'window-controls',
    use(labelled('on', muteLed(channel))).el,
    use(labelled('pan', panKnob(channel, hint))).el,
    use(labelled('volume', volumeKnob(channel, hint, 'ring blue'))).el,
    pitch.el, range.el,
    use(labelled('mixerTrack', trackLcd(channel, hint, 'lcd'))).el);

  const sampleTab: WindowTab = {
    id: 'sample', label: () => t('sample'), icon: ICONS.sample,
    createGui() {
      const name = make('span', 'file-name');
      const status = make('span', 'status');
      const input = make('input', '');
      input.type = 'file';
      input.accept = AUDIO_FILES;
      const picker = make('label', 'key file-button', text('sample.load'), input);
      const put = async (sound: Sound) => {
        status.textContent = t('sample.loading', { file: sound.name });
        try {
          await load(sound);
          status.textContent = '';
        } catch (e) {
          status.textContent = (e as Error).message;
        }
      };
      input.onchange = async () => {
        const file = input.files?.[0];
        if (file) await put(soundOf(file));
        // Permite volver a elegir el mismo archivo.
        input.value = '';
      };
      const permille = (get: () => number) => () => Math.round((get() / channel.seconds) * 1000);
      const format = (v: number) => `${((v / 1000) * channel.seconds).toFixed(3)} s`;
      const start = use(labelled('start', knob({
        label: 'start', min: 0, max: 1000, reset: 0, hint, format,
        get: permille(() => channel.params.start),
        change: (v) => channel.setParams({
          start: Math.min((v / 1000) * channel.seconds, Math.max(0, channel.params.end - 0.001)),
        }),
      }, 'big ring orange')));
      const end = use(labelled('end', knob({
        label: 'end', min: 0, max: 1000, reset: 1000, hint, format,
        get: permille(() => Math.min(channel.seconds, channel.params.end)),
        change: (v) => channel.setParams({
          end: v === 1000 ? Infinity : Math.max((v / 1000) * channel.seconds, channel.params.start + 0.001),
        }),
      }, 'big ring orange')));
      const wave = use(createWaveform(channel, hint));
      destroyWave = wave.destroy;
      const file = use({ el: name, refresh: () => { name.classList.toggle('empty', isEmpty()); name.textContent = isEmpty() ? t('channel.empty') : channel.name; } });
      file.refresh();
      const gui = make('div', 'tab-sample',
        make('div', 'columns sample-columns',
          make('div', 'stack',
            panel(text('file'), make('div', 'line', name, picker), status),
            panel(text('section'), make('div', 'line', start.el, end.el))),
          use(createSampleFx(channel, hint)).el),
        wave.el);
      dropSound(gui, (sound) => void put(sound));
      return gui;
    },
    destroyGui: () => destroyWave(),
  };
  let destroyWave = () => {};

  const envelopeTab: WindowTab = {
    id: 'envelope', label: () => t('envelope'), icon: ICONS.envelope,
    createGui() {
      const led = make('button', 'option');
      led.type = 'button';
      tag(led, 'label', 'envelope.volume');
      led.onclick = () => channel.setParams({ envelopeOn: !channel.params.envelopeOn });
      led.onpointerenter = () => hint(t('envelope.tip'));
      led.onpointerleave = () => hint('');
      use({ el: led, refresh: () => led.setAttribute('aria-pressed', String(channel.params.envelopeOn)) }).refresh();

      const time = (key: 'delay' | 'attack' | 'hold' | 'decay' | 'release') =>
        use(labelled(key, knob({
          label: key, min: 0, max: 1000, reset: toKnob(DEFAULTS.envelope[key]), hint,
          get: () => toKnob(channel.params.envelope[key]),
          change: (v) => channel.setParams({ envelope: { [key]: toSeconds(v) } }),
          format: (v) => `${toSeconds(v).toFixed(3)} s`,
        }, 'ring blue'))).el;
      const sustain = use(labelled('sustain', knob({
        label: 'sustain', min: 0, max: 100, reset: DEFAULTS.envelope.sustain * 100, hint,
        get: () => Math.round(channel.params.envelope.sustain * 100),
        change: (v) => channel.setParams({ envelope: { sustain: v / 100 } }), format: (v) => `${v} %`,
      }, 'ring blue'))).el;

      const title = make('span', '');
      use({ el: title, refresh: () => { title.textContent = t('root', { note: noteName(channel.params.root) }); } }).refresh();
      const fine = make('input', '');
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
      use({ el: fine, refresh: () => { fine.valueAsNumber = channel.fineTune; } }).refresh();
      const piano = use(createPiano(channel, hint));
      requestAnimationFrame(piano.center);

      return make('div', 'tab-envelope',
        panel(make('span', 'line', led, text('envelope.volume')),
          use(createEnvelopeGraph(channel, hint)).el,
          make('div', 'line knobs',
            time('delay'), time('attack'), time('hold'), time('decay'), sustain, time('release'))),
        panel(title,
          make('div', 'line',
            button('reset', () => {
              channel.setParams({ root: DEFAULTS.root });
              channel.fineTune = 0;
              piano.center();
            }),
            make('label', 'line', text('fine'), fine)),
          piano.el));
    },
  };

  const kindOf = () => (channel.midi ? 'device' : channel.synth?.id);
  const kind = kindOf();
  const synth = kind && kind !== 'device' ? createSynthUi(channel, kind, hint, events.openPreset) : undefined;
  const presets = kind === 'device' ? undefined : synth?.presets ?? createPresetBar({
    kind: SAMPLER, owner: channel, listed: true, title: () => channel.name, sample: events.presetSample, open: events.openPreset,
    factory: [{ presets: [{ name: 'preset.default', values: samplerValues(defaultSampleFx(), DEFAULTS) }] }],
    get: () => samplerValues(channel.fx, channel.params),
    set(values) {
      const { fx, params } = readSamplerValues(values);
      channel.setFx(fx);
      channel.setParams(params);
    },
  });
  const tabs = kind === 'device' ? [createDeviceTab(channel, events.devices, hint, (c) => use(c).el)]
    : [...(synth?.tabs ?? [sampleTab, envelopeTab]), createMiscTab(channel, hint, (c) => use(c).el)];
  const handle = openWindow({
    id, title: () => channel.name, subtitle: () => trackName(channel.mixerTrack),
    header, tabs, presets,
    onClose: () => stopListening(),
  });
  const stopListening = channel.onChange(() => {
    if (kindOf() !== kind) {
      // Ya es otra cosa, por ejemplo al deshacer: su ventana se cambia por la que le toca.
      handle.close();
      return toggleChannelWindow(id, channel, events);
    }
    handle.refresh();
    synth?.refresh();
    for (const c of controls) c.refresh();
  });
}
