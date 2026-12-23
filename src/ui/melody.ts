import { fitToChords, type ChordSpan } from '../core/chords.ts';
import type { Channel } from '../core/channel.ts';
import { CONTOURS, generateMelody, GRIDS, MELODY_DEFAULTS, SCALES, type MelodyOptions, type ScaleId } from '../core/melody.ts';
import type { PatternNote } from '../core/notes.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow } from './window.ts';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const GRID_NAMES = ['1/32', '1/16', '1/8', '1/8', '1/4'];
const MAX_SEED = 9999;
export const DICE = '<svg viewBox="0 0 16 16"><rect x="2.5" y="2.5" width="11" height="11" rx="2.5"/><path d="M5.5 5.5h0M10.5 5.5h0M8 8h0M5.5 10.5h0M10.5 10.5h0" stroke-width="2.2"/></svg>';

/** Si la melodía se ajusta a los acordes de la canción. */
let following = true;
/** Lo último que se eligió, hasta que se recarga la página. */
let options: MelodyOptions = { ...MELODY_DEFAULTS };

export interface MelodyHost {
  hint(text: string): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** Los acordes de la canción en este patrón. */
  chords(): readonly ChordSpan[];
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
 * Generador de melodías sobre las notas del canal en el patrón elegido. Lo que se cambia se oye y se
 * ve al momento; «Aceptar» o cerrar lo deja, como un solo paso del historial, y «Cancelar» lo quita.
 */
export function openMelody(channel: Channel, host: MelodyHost): void {
  findWindow('melody')?.close();
  const original: PatternNote[] = channel.notes.map((n) => ({ ...n }));
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const refresh = () => { for (const c of controls) c.refresh(); };
  const generate = () => {
    channel.notes.splice(0, Infinity, ...fitToChords(generateMelody(options, original), options.notes && following ? host.chords() : []).map((n) => ({ ...n })));
    channel.edited();
  };
  const set = (change: Partial<MelodyOptions>) => {
    options = { ...options, ...change };
    refresh();
    generate();
  };
  const { hint } = host;

  type Numeric = { [K in keyof MelodyOptions]: MelodyOptions[K] extends number ? K : never }[keyof MelodyOptions];
  /** Un mando de 0 a 100 % sobre una opción de 0 a 1. */
  const amount = (id: Numeric, label: Key) => use(labelled(label, knob({
    label, min: 0, max: 100, reset: Math.round(MELODY_DEFAULTS[id] * 100), hint,
    get: () => Math.round(options[id] * 100), change: (v) => set({ [id]: v / 100 }), format: (v) => `${v} %`,
  })));
  /** Un número entero. */
  const count = (id: Numeric, label: Key, min: number, max: number, format: (v: number) => string = String) => use(labelled(label, lcd({
    label, min, max, reset: MELODY_DEFAULTS[id], hint, format,
    get: () => options[id], change: (v) => set({ [id]: v }),
  }, 'lcd')));
  /** Casilla de una opción que se enciende y se apaga. */
  const check = (id: 'notes' | 'levels' | 'glue' | 'startOnRoot' | 'endOnRoot' | 'bipolar' | 'reset', label: Key) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'check';
    const led = document.createElement('i');
    led.className = 'option';
    el.append(led, tag(document.createElement('span'), 'text', label));
    el.onclick = () => set({ [id]: !options[id] });
    return use({ el, refresh: () => { for (const x of [el, led]) x.setAttribute('aria-pressed', String(options[id])); } });
  };
  /** Solo si la canción tiene acordes en este patrón. */
  const follow = () => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'check';
    const led = document.createElement('i');
    led.className = 'option';
    el.append(led, tag(document.createElement('span'), 'text', 'chords.follow'));
    el.onclick = () => {
      following = !following;
      set({});
    };
    return use({ el, refresh() {
      el.hidden = host.chords().length === 0;
      for (const x of [el, led]) x.setAttribute('aria-pressed', String(following));
    } });
  };
  const select = <T>(label: Key, choices: { value: T; label: Key; args?: Record<string, string> }[], get: () => T, change: (value: T) => void) =>
    use(labelled(label, createSelect(label, choices, get, change)));
  /** La semilla, con ‹ › para pasar a la anterior y a la siguiente. */
  const seed = (id: 'seed' | 'levelsSeed') => {
    const step = (by: number) => set({ [id]: ((options[id] - 1 + by + MAX_SEED) % MAX_SEED) + 1 });
    const value = count(id, 'melody.seed', 1, MAX_SEED);
    const arrow = (label: Key, text: string, by: number) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key seed-step';
      b.textContent = text;
      b.onclick = () => step(by);
      return tag(tag(b, 'label', label), 'title', label);
    };
    return div('line melody-seed', arrow('melody.seed.previous', '‹', -1), value, arrow('melody.seed.next', '›', 1));
  };
  const box = (toggle: HTMLElement, tip: Key, ...content: Node[]) => {
    const title = document.createElement('h3');
    title.append(toggle);
    const note = tag(document.createElement('p'), 'text', tip);
    note.className = 'dim';
    return div('box', title, ...content, note);
  };

  function createGui(): HTMLElement {
    const notes = box(check('notes', 'melody.notes'), 'melody.notes.tip',
      div('line melody-line',
        count('octave', 'melody.octave', 0, 9),
        count('range', 'melody.range', 1, 4, (v) => t('melody.octaves', { n: v })),
        select('melody.root', NAMES.map((name, value) => ({ value, label: 'melody.name' as const, args: { name } })), () => options.root, (root) => set({ root })),
        select('melody.scale', (Object.keys(SCALES) as ScaleId[]).map((value) => ({ value, label: `scale.${value}` as const })), () => options.scale, (scale) => set({ scale })),
        count('bars', 'melody.bars', 1, 8),
        select('melody.grid', GRIDS.map((value, i) => ({ value: value as number, label: (i === 2 ? 'melody.triplet' : 'melody.name') as Key, args: { name: GRID_NAMES[i] } })), () => options.grid, (grid) => set({ grid }))),
      div('line melody-line',
        amount('population', 'melody.population'), amount('length', 'melody.length'), amount('variation', 'melody.variation'),
        count('leap', 'melody.leap', 0, 12, (v) => t('melody.degrees', { n: v })),
        select('melody.contour', CONTOURS.map((value) => ({ value, label: `contour.${value}` as const })), () => options.contour, (contour) => set({ contour })),
        count('stack', 'melody.stack', 1, 4), amount('repeat', 'melody.repeat'), amount('accent', 'melody.accent')),
      div('line melody-line', check('glue', 'melody.glue'), check('startOnRoot', 'melody.startOnRoot'), check('endOnRoot', 'melody.endOnRoot'), follow(), seed('seed')));
    const levels = box(check('levels', 'melody.levels'), 'melody.levels.tip',
      div('line melody-line', amount('velocity', 'melody.velocity'), amount('pan', 'melody.pan'), amount('fine', 'melody.fine'),
        check('bipolar', 'melody.bipolar'), check('reset', 'melody.resetLevels'), seed('levelsSeed')));
    const foot = div('melody-foot',
      keyButton('melody.defaults', () => set({ ...MELODY_DEFAULTS })),
      keyButton('cancel', () => {
        channel.notes.splice(0, Infinity, ...original.map((n) => ({ ...n })));
        channel.edited();
        findWindow('melody')?.close();
      }),
      keyButton('accept', () => findWindow('melody')?.close(), 'key primary'));
    return div('tab-melody', notes, levels, foot);
  }

  host.hold(true);
  openWindow({
    id: 'melody', title: () => t('melody'), subtitle: () => channel.name, over: 'piano-roll',
    tabs: [{ id: 'melody', label: () => t('melody'), icon: '', createGui }],
    onClose: () => host.hold(false),
  });
  generate();
}
