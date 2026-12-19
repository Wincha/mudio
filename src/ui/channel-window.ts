import type { Channel } from '../core/channel.ts';
import { DEFAULTS } from '../core/instrument.ts';
import { muteLed, panKnob, trackLcd, volumeKnob, type Hint } from './channel-controls.ts';
import { AUDIO_FILES } from './channel-menu.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createEnvelopeGraph, toKnob, toSeconds } from './envelope-graph.ts';
import { createPiano, noteName } from './piano.ts';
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

const panel = (title: string | Node, ...content: (Node | string)[]) =>
  make('section', 'box', make('h3', '', title), ...content);

function button(label: string, onclick: () => void): HTMLButtonElement {
  const b = make('button', 'key', label);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}

export interface ChannelWindowEvents {
  hint: Hint;
  /** Carga un archivo en el canal. Rechaza con un mensaje legible. */
  load(file: File): Promise<void>;
}

/** Abre la ventana del canal o, si ya estaba abierta, la cierra. Si se había quedado fuera de la vista, la trae. */
export function toggleChannelWindow(id: string, channel: Channel, { hint, load }: ChannelWindowEvents): void {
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

  const pitch = use(labelled('PITCH', knob({
    label: 'Tono', min: -100, max: 100, reset: 0, hint,
    get: () => Math.round(channel.pitch * 100), change: (v) => { channel.pitch = v / 100; },
    format: (v) => `${((v / 100) * channel.pitchRange).toFixed(2)} semitonos`,
  })));
  const range = use(labelled('RANGE', lcd({
    label: 'Rango del tono', min: 1, max: 48, reset: 2, hint,
    get: () => channel.pitchRange, change: (v) => { channel.pitchRange = v; }, format: (v) => `${v} semitonos`,
  }, 'lcd')));
  const header = make('div', 'window-controls',
    use(labelled('ON', muteLed(channel))).el,
    use(labelled('PAN', panKnob(channel, hint))).el,
    use(labelled('VOL', volumeKnob(channel, hint, 'ring blue'))).el,
    pitch.el, range.el,
    use(labelled('TRACK', trackLcd(channel, hint, 'lcd'))).el);

  const sampleTab: WindowTab = {
    id: 'sample', label: 'Sample', icon: ICONS.sample,
    createGui() {
      const name = make('span', 'file-name');
      const status = make('span', 'status');
      const input = make('input', '');
      input.type = 'file';
      input.accept = AUDIO_FILES;
      const picker = make('label', 'key file-button', 'Cargar…', input);
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return;
        status.textContent = `Cargando ${file.name}…`;
        try {
          await load(file);
          status.textContent = '';
        } catch (e) {
          status.textContent = (e as Error).message;
        }
        // Permite volver a elegir el mismo archivo.
        input.value = '';
      };
      const permille = (get: () => number) => () => Math.round((get() / channel.seconds) * 1000);
      const format = (v: number) => `${((v / 1000) * channel.seconds).toFixed(3)} s`;
      const start = use(labelled('START OFFSET', knob({
        label: 'Inicio', min: 0, max: 1000, reset: 0, hint, format,
        get: permille(() => channel.params.start),
        change: (v) => channel.setParams({
          start: Math.min((v / 1000) * channel.seconds, Math.max(0, channel.params.end - 0.001)),
        }),
      }, 'big ring orange')));
      const end = use(labelled('LENGTH', knob({
        label: 'Fin', min: 0, max: 1000, reset: 1000, hint, format,
        get: permille(() => Math.min(channel.seconds, channel.params.end)),
        change: (v) => channel.setParams({
          end: v === 1000 ? Infinity : Math.max((v / 1000) * channel.seconds, channel.params.start + 0.001),
        }),
      }, 'big ring orange')));
      const wave = use(createWaveform(channel, hint));
      destroyWave = wave.destroy;
      const file = use({ el: name, refresh: () => { name.textContent = channel.name; } });
      file.refresh();
      return make('div', 'tab-sample',
        make('div', 'columns',
          panel('Archivo', make('div', 'line', name, picker), status),
          panel('Reproducción', make('div', 'line', start.el, end.el))),
        wave.el);
    },
    destroyGui: () => destroyWave(),
  };
  let destroyWave = () => {};

  const envelopeTab: WindowTab = {
    id: 'envelope', label: 'Envolvente', icon: ICONS.envelope,
    createGui() {
      const led = make('button', 'option');
      led.type = 'button';
      led.setAttribute('aria-label', 'Envolvente de volumen');
      led.onclick = () => channel.setParams({ envelopeOn: !channel.params.envelopeOn });
      led.onpointerenter = () => hint('Encender o apagar. Sin envolvente, el sample suena entero al soltar la tecla');
      led.onpointerleave = () => hint('');
      use({ el: led, refresh: () => led.setAttribute('aria-pressed', String(channel.params.envelopeOn)) }).refresh();

      const time = (text: string, label: string, key: 'delay' | 'attack' | 'hold' | 'decay' | 'release') =>
        use(labelled(text, knob({
          label, min: 0, max: 1000, reset: toKnob(DEFAULTS.envelope[key]), hint,
          get: () => toKnob(channel.params.envelope[key]),
          change: (v) => channel.setParams({ envelope: { [key]: toSeconds(v) } }),
          format: (v) => `${toSeconds(v).toFixed(3)} s`,
        }, 'ring blue'))).el;
      const sustain = use(labelled('SUS', knob({
        label: 'Sustain', min: 0, max: 100, reset: DEFAULTS.envelope.sustain * 100, hint,
        get: () => Math.round(channel.params.envelope.sustain * 100),
        change: (v) => channel.setParams({ envelope: { sustain: v / 100 } }), format: (v) => `${v} %`,
      }, 'ring blue'))).el;

      const title = make('span', '');
      use({ el: title, refresh: () => { title.textContent = `Nota base: ${noteName(channel.params.root)}`; } }).refresh();
      const fine = make('input', '');
      Object.assign(fine, { type: 'range', min: '-100', max: '100', step: '1' });
      fine.setAttribute('aria-label', 'Afinado fino');
      fine.oninput = () => {
        channel.fineTune = fine.valueAsNumber;
        hint(`Afinado fino: ${fine.value} centésimas`);
      };
      fine.ondblclick = () => { channel.fineTune = 0; };
      fine.oncontextmenu = (e) => e.preventDefault();
      fine.onpointerdown = (e) => { if (e.button === 2) channel.fineTune = 0; };
      fine.onpointerleave = () => hint('');
      use({ el: fine, refresh: () => { fine.valueAsNumber = channel.fineTune; } }).refresh();
      const piano = use(createPiano(channel, hint));
      requestAnimationFrame(piano.center);

      return make('div', 'tab-envelope',
        panel(make('span', 'line', led, 'Envolvente de volumen'),
          use(createEnvelopeGraph(channel, hint)).el,
          make('div', 'line knobs',
            time('DELAY', 'Delay', 'delay'), time('ATT', 'Attack', 'attack'), time('HOLD', 'Hold', 'hold'),
            time('DEC', 'Decay', 'decay'), sustain, time('REL', 'Release', 'release'))),
        panel(title,
          make('div', 'line',
            button('Reset', () => {
              channel.setParams({ root: DEFAULTS.root });
              channel.fineTune = 0;
              piano.center();
            }),
            make('label', 'line', 'Afinado fino', fine)),
          piano.el));
    },
  };

  const handle = openWindow({
    id, title: () => channel.name, subtitle: () => `Pista ${channel.mixerTrack}`,
    header, tabs: [sampleTab, envelopeTab],
    onClose: () => stopListening(),
  });
  const stopListening = channel.onChange(() => {
    handle.refresh();
    for (const c of controls) c.refresh();
  });
}
