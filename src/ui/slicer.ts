import { noteName } from '../core/note-name.ts';
import type { Channel } from '../core/channel.ts';
import { stepNote, type PatternNote } from '../core/notes.ts';
import { SLICE_MODES, SLICE_ROOT, sliceSample, sliceSteps, type SliceOptions } from '../core/slicer.ts';
import { monoOf } from '../core/types.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect } from './select.ts';
import { createTrial } from './trial.ts';
import { findWindow, openWindow } from './window.ts';

type Mode = typeof SLICE_MODES[number];
/** Cada cuántos pasos, al tempo: de semicorchea a compás. */
const EVERY = [1, 2, 4, 8, 16];

/** Lo último que se eligió, hasta que se recarga la página. */
const options = { mode: 'transients' as Mode, sensitivity: 50, minimum: 60, steps: 4, parts: 8, write: true };
const DEFAULTS = { ...options };

export interface SlicerHost {
  hint(text: string): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** El tempo de la canción. */
  tempo(): number;
}

/**
 * Trocea el sample del canal: cada nota desde C5 toca un trozo y, si se quiere, escribe todos en el patrón, cada uno
 * donde suena en el sample, para quedarse con los que se quieran. Se oye y se ve al momento; «Aceptar» lo deja
 * como un solo paso del historial, y cancelar o cerrar lo quita.
 */
export function openSlicer(channel: Channel, host: SlicerHost): void {
  findWindow('slicer')?.close();
  const before = { slices: [...channel.params.slices], notes: channel.notes.map((n): PatternNote => ({ ...n })) };
  const { x, rate } = monoOf(channel.sample);
  const { hint } = host;
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const view = document.createElement('canvas');
  view.className = 'slicer-view';
  const count = div('slicer-count');

  const cut = () => ({ start: channel.params.start, end: Math.min(channel.params.end, x.length / rate) });
  const sliceOptions = (): SliceOptions => (options.mode === 'transients'
    ? { mode: 'transients', sensitivity: options.sensitivity / 100, minimum: options.minimum / 1000 }
    : options.mode === 'beats' ? { mode: 'beats', steps: options.steps, tempo: host.tempo() * channel.clipStretch } : { mode: 'equal', parts: options.parts });

  function draw(): void {
    const box = view.getBoundingClientRect();
    if (box.width === 0) return;
    const ratio = devicePixelRatio;
    view.width = Math.round(box.width * ratio);
    view.height = Math.round(box.height * ratio);
    const g = view.getContext('2d')!;
    const { width, height } = view;
    const { start, end } = cut();
    const from = start * rate;
    const per = ((end - start) * rate) / width;
    const color = getComputedStyle(view).color;
    g.clearRect(0, 0, width, height);
    g.fillStyle = color;
    g.globalAlpha = 0.55;
    for (let px = 0; px < width; px++) {
      let peak = 0;
      for (let i = Math.floor(from + px * per); i < from + (px + 1) * per && i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
      const h = Math.max(1, peak * height * 0.9);
      g.fillRect(px, (height - h) / 2, 1, h);
    }
    g.globalAlpha = 1;
    g.fillStyle = getComputedStyle(view).getPropertyValue('--mark') || color;
    for (const s of channel.params.slices) g.fillRect(Math.round(((s - start) / (end - start)) * width), 0, Math.max(1, ratio), height);
  }
  new ResizeObserver(draw).observe(view);

  function slice(): void {
    const slices = sliceSample(x, rate, sliceOptions(), cut());
    channel.setParams({ slices });
    if (options.write) {
      // Los trozos van en segundos del sample; en el patrón, donde suenan una vez estirado.
      const stepSeconds = 15 / host.tempo() / channel.clipStretch;
      channel.setNotes(sliceSteps(slices, cut().end, stepSeconds, cut().start)
        .map(({ step, length, note }): PatternNote => ({ ...stepNote(step), length, note })));
    } else {
      channel.setNotes(before.notes.map((n) => ({ ...n })));
    }
    tag(count, 'text', 'slicer.count', { n: String(slices.length) });
    draw();
  }
  const set = (change: Partial<typeof options>) => {
    Object.assign(options, change);
    for (const c of controls) c.refresh();
    shown();
    slice();
  };

  const mode = use(labelled('slicer.mode', createSelect('slicer.mode', SLICE_MODES.map((value) => ({ value, label: `slicer.${value}` as const })),
    () => options.mode, (value) => set({ mode: value }))));
  const sensitivity = use(labelled('slicer.sensitivity', knob({
    label: 'slicer.sensitivity', min: 0, max: 100, reset: DEFAULTS.sensitivity, hint,
    get: () => options.sensitivity, change: (v) => set({ sensitivity: v }), format: (v) => `${v} %`,
  })));
  const minimum = use(labelled('slicer.minimum', lcd({
    label: 'slicer.minimum', min: 10, max: 1000, reset: DEFAULTS.minimum, hint,
    get: () => options.minimum, change: (v) => set({ minimum: v }), format: (v) => `${v} ms`,
  }, 'lcd')));
  const every = use(labelled('slicer.every', createSelect('slicer.every', EVERY.map((value) => ({ value, label: `slicer.every.${value}` as Key })),
    () => options.steps, (value) => set({ steps: value }))));
  const parts = use(labelled('slicer.parts', lcd({
    label: 'slicer.parts', min: 2, max: 64, reset: DEFAULTS.parts, hint,
    get: () => options.parts, change: (v) => set({ parts: v }), format: String,
  }, 'lcd')));
  const write = use(checkButton('slicer.write', () => options.write, (on) => set({ write: on })));
  /** Solo los mandos del modo elegido. */
  function shown(): void {
    sensitivity.hidden = minimum.hidden = options.mode !== 'transients';
    every.hidden = options.mode !== 'beats';
    parts.hidden = options.mode !== 'equal';
  }
  shown();

  const close = () => findWindow('slicer')?.close();
  const restore = (slices: number[]) => {
    channel.setParams({ slices });
    channel.setNotes(before.notes.map((n) => ({ ...n })));
  };
  const trial = createTrial('slicer', host.hold, () => restore(before.slices));
  const foot = div('melody-foot',
    keyButton('slicer.remove', () => {
      restore([]);
      trial.keep();
      close();
    }), ...trial.buttons());
  const createGui = () => div('tab-slicer', view, count, div('line slicer-line', mode, sensitivity, minimum, every, parts, write),
    tag(div('dim slicer-tip'), 'text', 'slicer.tip', { root: noteName(SLICE_ROOT) }), foot);

  openWindow({
    id: 'slicer', of: channel, title: () => t('slicer'), subtitle: () => channel.name, over: 'piano-roll',
    tabs: [{ id: 'slicer', label: () => t('slicer'), icon: '', createGui }],
    onClose: trial.end,
  });
  slice();
}
