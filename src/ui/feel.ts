import type { Channel } from '../core/channel.ts';
import { FEEL, feel, GROOVES, grooveOf, type FeelOptions, type GrooveId } from '../core/groove.ts';
import type { PatternNote } from '../core/notes.ts';
import { t, type Key } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect } from './select.ts';
import { findWindow, openWindow } from './window.ts';

/** Lo último que se eligió, hasta que se recarga la página. */
let options: FeelOptions = { ...FEEL };
/** Uno de fábrica, o el de otro canal, por su `id`. */
let source: GrooveId | number | 'none' = 'none';

export interface FeelHost {
  hint(text: string): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** Los demás canales: el groove se puede copiar de uno. */
  others: readonly Channel[];
}

/**
 * Cuantizar en parte, dar groove y humanizar esas notas del canal. Se oye y se ve al momento; «Aceptar» o cerrar lo deja, como un
 * solo paso del historial, y «Cancelar» las devuelve a como estaban.
 */
export function openFeel(channel: Channel, notes: readonly PatternNote[], snap: number, host: FeelHost): void {
  findWindow('feel')?.close();
  options = { ...options, snap: snap >= 0.25 ? snap : 1 };
  const original = notes.map((n) => ({ ...n }));
  const others = host.others.filter((c) => c.notes.length > 0);
  if (typeof source === 'number' && !others.some((c) => c.id === source)) source = 'none';
  const groove = () => (source === 'none' ? undefined : typeof source === 'number' ? grooveOf(others.find((c) => c.id === source)?.notes ?? []) : GROOVES[source]);
  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const put = (from: readonly PatternNote[]) => {
    // Las mismas notas: lo elegido sigue elegido.
    from.forEach(({ start, length, velocity }, i) => Object.assign(notes[i], { start, length, velocity }));
    channel.edited();
  };
  const set = (change: Partial<FeelOptions> = {}) => {
    options = { ...options, ...change };
    for (const c of controls) c.refresh();
    put(feel(original, options, groove()));
  };
  const { hint } = host;
  const percent = (id: 'strength' | 'amount' | 'timing' | 'force', label: Key, whole = 100) => use(labelled(label, knob({
    label, min: 0, max: 100, reset: Math.round(FEEL[id] * whole), hint,
    get: () => Math.round(options[id] * whole), change: (v) => set({ [id]: v / whole }), format: (v) => `${v} %`,
  })));
  const box = (title: Key, ...content: Node[]) => {
    const h = document.createElement('h3');
    h.textContent = t(title);
    const el = div('box', h, div('line', ...content));
    el.setAttribute('role', 'group');
    el.ariaLabel = t(title);
    return el;
  };

  function createGui(): HTMLElement {
    const which = use(labelled('feel.groove', createSelect<GrooveId | number | 'none'>('feel.groove', [
      { value: 'none', label: 'feel.none' },
      ...(Object.keys(GROOVES) as GrooveId[]).map((value) => ({ value, label: `feel.groove.${value}` as const })),
      ...others.map((c) => ({ value: c.id, label: 'feel.groove' as const, name: c.name })),
    ], () => source, (v) => {
      source = v;
      set();
    })));
    return div('tab-feel',
      box('roll.quantize', percent('strength', 'feel.strength'), use(checkButton('feel.ends', () => options.ends, (ends) => set({ ends })))),
      box('feel.groove', which, percent('amount', 'feel.amount')),
      // El tope, medio paso.
      box('feel.human', percent('timing', 'feel.timing', 200), percent('force', 'feel.force'), use(labelled('melody.seed', lcd({
        label: 'melody.seed', min: 1, max: 9999, reset: 1, hint, format: String, get: () => options.seed, change: (seed) => set({ seed }),
      }, 'lcd')))),
      div('melody-foot',
        keyButton('cancel', () => {
          put(original);
          findWindow('feel')?.close();
        }),
        keyButton('accept', () => findWindow('feel')?.close(), 'key primary')));
  }

  host.hold(true);
  openWindow({
    id: 'feel', of: channel, title: () => t('feel'), subtitle: () => channel.name, over: 'piano-roll',
    tabs: [{ id: 'feel', label: () => t('feel'), icon: '', createGui }],
    onClose: () => host.hold(false),
  });
  set();
}
