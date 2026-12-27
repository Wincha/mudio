import type { Channel } from '../core/channel.ts';
import { DECLICK_MODES, DEFAULTS } from '../core/instrument.ts';
import type { PresetFile, PresetSample } from '../core/preset-file.ts';
import { LOOPS } from '../core/sample-loop.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { completeSamplerValues, readSamplerValues, SAMPLER, samplerValues } from '../core/sampler-preset.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { muteLed, panKnob, trackLcd, volumeKnob, type Hint } from './channel-controls.ts';
import { AUDIO_FILES } from './channel-menu.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createEnvelopeTab } from './envelope-tab.ts';
import { trackName } from './names.ts';
import type { Singer } from '../core/singers.ts';
import { createSelect } from './select.ts';
import { createSampleFx } from './sample-fx.ts';
import { dropSound, soundOf, type Sound } from './sound-drag.ts';
import { createPresetBar } from './presets.ts';
import { createPluginTab } from './plugins.ts';
import { createSynthUi, type BankHost } from './synth.ts';
import { createDeviceTab, type Devices } from './device-tab.ts';
import { createMiscTab } from './misc-tab.ts';
import type { LyricsHost } from './lyrics.ts';
import { createVisualTab } from './video.ts';
import { createWaveform } from './waveform.ts';
import { findWindow, openWindow, type WindowTab } from './window.ts';

const ICONS = {
  sample: '<svg viewBox="0 0 24 24"><path d="M2 12h2M5 9v6M8 6v12M11 3v18M14 7v10M17 5v14M20 10v4M22 12h1"/></svg>',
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

export interface ChannelWindowEvents {
  hint: Hint;
  isEmpty(): boolean;
  /** Carga un sonido en el canal. Rechaza con un mensaje legible. */
  load(sound: Sound): Promise<void>;
  /** Pone un preset de archivo, que puede cambiar el instrumento. Rechaza con un mensaje legible. */
  openPreset(preset: PresetFile): Promise<void>;
  /** El sample del canal, para guardarlo en un preset. Nada si está vacío. */
  presetSample(): PresetSample | undefined;
  /** Que cante su letra una voz grabada. */
  sing(singer: Singer): void;
  /** Lo que canta en el patrón elegido, tal como se escribe. */
  words: { get(): string | undefined; set(words: string): void };
  /** De dónde sale lo que toca, si es un instrumento de samples. */
  bank: BankHost;
  devices: Devices;
  /** Lo que dura ahora un paso. */
  stepSeconds(): number;
  /** Abre el visor del vídeo. */
  video(): void;
  /** La letra del proyecto, que se edita en los canales de karaoke. */
  lyrics: LyricsHost;
  /** Los demás canales: de uno sale la melodía del karaoke. */
  others(): Channel[];
  /** Dónde está el rack, si se ve: la ventana se abre al lado, que sus pasos se usan a la vez. */
  rack(): DOMRect | undefined;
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

  const put = (c: Control) => {
    use(c).refresh();
    return c.el;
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
      const bring = async (sound: Sound) => {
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
        if (file) await bring(soundOf(file));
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
      const looping = () => channel.params.loop !== 'off';
      /** Se puede preparar con el bucle apagado, pero se ve que no cuenta. */
      const loopKnob = (c: Control, counts: () => boolean) =>
        put({ el: c.el, refresh: () => { c.refresh(); c.el.classList.toggle('idle', !counts()); } });
      const loopEnd = () => Math.min(channel.seconds, channel.params.end, channel.params.loopEnd);
      const loop = panel(make('span', 'line', text('loop'), put(createSelect('loop',
        LOOPS.map((value) => ({ value, label: `loop.${value}` as const })),
        () => channel.params.loop, (value) => channel.setParams({ loop: value })))),
        make('div', 'line',
          loopKnob(labelled('start', knob({
            label: 'loop.start', min: 0, max: 1000, reset: 0, hint, format,
            get: permille(() => channel.params.loopStart),
            change: (v) => channel.setParams({ loopStart: Math.min((v / 1000) * channel.seconds, Math.max(0, loopEnd() - 0.001)) }),
          }, 'big ring blue')), looping),
          loopKnob(labelled('end', knob({
            label: 'loop.end', min: 0, max: 1000, reset: 1000, hint, format,
            get: permille(loopEnd),
            change: (v) => channel.setParams({ loopEnd: v === 1000 ? Infinity : Math.max((v / 1000) * channel.seconds, channel.params.loopStart + 0.001) }),
          }, 'big ring blue')), looping),
          loopKnob(labelled('loop.fade', knob({
            label: 'loop.fade', min: 0, max: 100, reset: 0, hint, format: (v) => `${v} %`,
            get: () => Math.round(channel.params.loopFade * 100), change: (v) => channel.setParams({ loopFade: v / 100 }),
          }, 'big ring blue')), () => channel.params.loop === 'forward')));
      loop.classList.add('loop-box');
      loop.setAttribute('role', 'group');
      tag(loop, 'label', 'loop');
      loop.onpointerenter = () => hint(t('loop.tip'));
      loop.onpointerleave = () => hint('');
      const wave = use(createWaveform(channel, hint));
      destroyWave = wave.destroy;
      const declick = make('span', 'line', text('declick'), put(createSelect('declick',
        DECLICK_MODES.map((value) => ({ value, label: `declick.${value}` as const })),
        () => channel.params.declick, (value) => channel.setParams({ declick: value }))));
      declick.onpointerenter = () => hint(t('declick.tip'));
      declick.onpointerleave = () => hint('');
      const file = use({ el: name, refresh: () => { name.classList.toggle('empty', isEmpty()); name.textContent = isEmpty() ? t('channel.empty') : channel.name; } });
      file.refresh();
      const gui = make('div', 'tab-sample',
        make('div', 'columns sample-columns',
          make('div', 'stack',
            panel(text('file'), make('div', 'line', name, picker), declick, status),
            panel(text('section'), make('div', 'line', start.el, end.el)), loop),
          use(createSampleFx(channel, hint)).el),
        wave.el);
      dropSound(gui, (sound) => void bring(sound));
      return gui;
    },
    destroyGui: () => destroyWave(),
  };
  let destroyWave = () => {};

  const kindOf = () => (channel.midi ? 'device' : channel.visual ? 'visual' : channel.synth?.id);
  const kind = kindOf();
  const synth = kind && kind !== 'device' && kind !== 'visual' && kind !== 'plugin' ? createSynthUi(channel, kind, hint, events.openPreset, events.bank, events.presetSample, events.sing, events.words) : undefined;
  const presets = kind === 'device' || kind === 'visual' || kind === 'plugin' ? undefined : synth?.presets ?? createPresetBar({
    kind: SAMPLER, owner: channel, listed: true, title: () => channel.name, sample: events.presetSample, open: events.openPreset,
    factory: [{ presets: [{ name: 'preset.default', values: samplerValues(defaultSampleFx(), DEFAULTS) }] }],
    get: () => samplerValues(channel.fx, channel.params), complete: completeSamplerValues,
    set(values) {
      const { fx, params } = readSamplerValues(values);
      channel.setFx(fx);
      channel.setParams(params);
    },
  });
  const tabs = kind === 'device' ? [createDeviceTab(channel, events.devices, hint, put)]
    : kind === 'visual' ? [createVisualTab(channel, hint, put, events.video, events.lyrics, events.others), createMiscTab(channel, hint, put)]
    : kind === 'plugin' ? [createPluginTab(channel, hint, put), createMiscTab(channel, hint, put)]
    : [...(synth?.tabs ?? [sampleTab, createEnvelopeTab(channel, hint, put, events.stepSeconds)]), createMiscTab(channel, hint, put)];
  const handle = openWindow({
    id, keep: () => id, title: () => channel.name, subtitle: () => trackName(channel.mixerTrack),
    header, tabs, presets, beside: events.rack,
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
