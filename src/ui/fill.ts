import type { Channel } from '../core/channel.ts';
import { FILL_DEFAULTS, FILL_MODES, fillSequence, fillSteps, MAX_FILL, type FillOptions } from '../core/fill.ts';
import { stepNote, type PatternNote } from '../core/notes.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow } from './window.ts';

/** Lo último que se eligió, hasta que se recarga la página. */
let options: FillOptions = { ...FILL_DEFAULTS };

export interface FillHost {
  hint(text: string): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** El color con que se ve el canal. */
  color: string;
}

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

function keyButton(label: Key, onclick: () => void, className = 'key'): HTMLButtonElement {
  const b = tag(document.createElement('button'), 'text', label);
  b.type = 'button';
  b.className = className;
  b.onclick = onclick;
  return b;
}

/**
 * Relleno avanzado de los pasos de un canal en el patrón elegido. Lo que se cambia se oye y se ve al momento;
 * «Aceptar» o cerrar lo deja, como un solo paso del historial, y «Cancelar» devuelve los pasos de antes.
 */
export function openFill(channel: Channel, host: FillHost): void {
  findWindow('fill')?.close();
  const original: PatternNote[] = channel.notes.map((n) => ({ ...n }));
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const apply = () => channel.setNotes(fillSteps(options, channel.length).map(stepNote));
  const set = (change: Partial<FillOptions>) => {
    options = { ...options, ...change };
    // Lo que se corre no puede pasar de la secuencia.
    options.shift = Math.min(options.shift, options.length - 1);
    for (const c of controls) c.refresh();
    apply();
  };
  const { hint } = host;
  const count = (id: 'length' | 'every' | 'hits' | 'shift', label: Key, min: number, max: () => number) => {
    const c = labelled(label, lcd({
      label, min, max: MAX_FILL, reset: FILL_DEFAULTS[id], hint, format: String,
      get: () => options[id], change: (v) => set({ [id]: Math.min(v, max()) }),
    }, 'lcd'));
    return { el: c.el, refresh: () => { c.refresh(); c.el.style.display = shown(id) ? '' : 'none'; } };
  };
  /** Lo que importa en cada modo. */
  const shown = (id: string) => ({ every: options.mode === 'every', hits: options.mode === 'euclid', density: options.mode === 'random', seed: options.mode === 'random' }[id] ?? true);

  function createGui(): HTMLElement {
    const mode = use(labelled('fill.mode', createSelect('fill.mode', FILL_MODES.map((value) => ({ value, label: `fill.mode.${value}` as const })),
      () => options.mode, (m) => set({ mode: m, ...(m === 'manual' && { manual: fillSequence(options), shift: 0 }) }))));
    const density = labelled('fill.density', knob({
      label: 'fill.density', min: 0, max: 100, reset: Math.round(FILL_DEFAULTS.density * 100), hint,
      get: () => Math.round(options.density * 100), change: (v) => set({ density: v / 100 }), format: (v) => `${v} %`,
    }));
    const seed = labelled('melody.seed', lcd({
      label: 'melody.seed', min: 1, max: 9999, reset: 1, hint, format: String, get: () => options.seed, change: (v) => set({ seed: v }),
    }, 'lcd'));
    const hide = (c: Control, id: string): Control => ({ el: c.el, refresh: () => { c.refresh(); c.el.style.display = shown(id) ? '' : 'none'; } });
    // Los pasos de la secuencia: pulsar uno lo cambia, y pasa a ser a mano.
    const steps = div('fill-steps');
    steps.style.setProperty('--c', host.color);
    const drawSteps = () => {
      const sequence = fillSequence(options);
      steps.replaceChildren(...sequence.map((on, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'step';
        b.setAttribute('aria-pressed', String(on));
        tag(b, 'label', 'step', { n: i + 1 });
        b.onclick = () => set({ mode: 'manual', shift: 0, manual: sequence.with(i, !on) });
        return b;
      }));
    };
    use({ el: steps, refresh: drawSteps });
    const note = tag(document.createElement('p'), 'text', 'fill.tip');
    note.className = 'dim';
    const foot = div('melody-foot',
      keyButton('melody.defaults', () => set({ ...FILL_DEFAULTS, manual: undefined })),
      keyButton('cancel', () => {
        channel.setNotes(original);
        findWindow('fill')?.close();
      }),
      keyButton('accept', () => findWindow('fill')?.close(), 'key primary'));
    return div('tab-melody tab-fill',
      div('line melody-line', mode, use(count('length', 'fill.length', 1, () => MAX_FILL)), use(count('every', 'fill.every', 1, () => options.length)),
        use(count('hits', 'fill.hits', 0, () => options.length)), use(count('shift', 'fill.shift', 0, () => options.length - 1)),
        use(hide(density, 'density')), use(hide(seed, 'seed'))),
      steps, note, foot);
  }

  host.hold(true);
  openWindow({
    id: 'fill', title: () => t('fill'), subtitle: () => channel.name,
    tabs: [{ id: 'fill', label: () => t('fill'), icon: '', createGui }],
    onClose: () => host.hold(false),
  });
  apply();
}
