import { trackTarget } from '../core/automation.ts';
import { isPlainOutput, MASTER, TRACKS, type Mixer } from '../core/mixer.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { knob, labelled, type Control } from './drag-value.ts';
import { openMenu } from './popup.ts';

export interface RoutingHost {
  hint(text: string): void;
  /** Nombre de una pista, con lo que lleva. */
  describe(track: number): string;
  /** Las que se están usando. */
  used(): ReadonlySet<number>;
}

export interface Routing extends Control {
  show(track: number): void;
  /** Si la pista elegida tiene la salida cambiada. */
  changed(): boolean;
}

function div(className: string, ...children: Node[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

function button(className: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  return b;
}

const formatSeparation = (v: number) => (v === 0 ? '0 %' : t(v < 0 ? 'unit.mono' : 'unit.wide', { n: Math.abs(v) }));

/** La salida de una pista: separación, lados, fase, y a qué otras va. */
export function createRouting(mixer: Mixer, { hint, describe, used }: RoutingHost): Routing {
  let track = MASTER;
  const now = () => mixer.tracks[track];
  const separation = labelled('mixer.separation', knob({
    label: 'mixer.separation', min: -100, max: 100, reset: 0, hint, format: formatSeparation,
    get: () => Math.round(now().separation * 100), change: (v) => mixer.change(track, { separation: v / 100 }), target: () => trackTarget(track, 'separation'),
  }, 'big'));
  const check = (label: Key, key: 'swapped' | 'inverted'): Control => {
    const el = button('check');
    const led = document.createElement('i');
    led.className = 'option';
    el.append(led, tag(document.createElement('span'), 'text', label));
    el.onclick = () => mixer.change(track, { [key]: !now()[key] });
    return { el, refresh: () => { for (const x of [el, led]) x.setAttribute('aria-pressed', String(now()[key])); } };
  };
  const checks = [check('fx.swap', 'swapped'), check('fx.polarity', 'inverted')];

  const rows = div('sends');
  const add = button('key');
  tag(add, 'text', 'mixer.sends.add');
  add.onclick = () => {
    const { left, bottom } = add.getBoundingClientRect();
    const known = used();
    let free = 1;
    while (free < TRACKS && known.has(free)) free++;
    const to = [...known, MASTER].filter((i, at, all) => i !== track && all.indexOf(i) === at).sort((a, b) => a - b);
    const item = (i: number, label: string) => ({
      label, disabled: !mixer.canSend(track, i) || now().sends.some((s) => s.track === i), run: () => mixer.setSend(track, i, 1),
    });
    openMenu(left, bottom, t('mixer.sends.add'), [[
      to.map((i) => item(i, describe(i))),
      ...(free < TRACKS ? [[item(free, t('mixer.free', { name: describe(free) }))]] : []),
    ]]);
  };
  const note = div('dim');
  const from = div('dim');
  const heading = tag(document.createElement('strong'), 'text', 'mixer.sends');

  /** Las filas se conservan mientras sean las mismas, para poder arrastrar su mando. */
  let shown = '';
  let levels: { control: Control; name: HTMLElement; to: number; el: HTMLElement }[] = [];
  const row = (to: number) => {
    const name = document.createElement('span');
    const level = () => now().sends.find((s) => s.track === to)?.level ?? 0;
    const control = knob({
      label: 'mixer.send.level', min: 0, max: 100, reset: 100, hint, format: (v) => `${v} %`,
      get: () => Math.round(level() * 100), change: (v) => mixer.setSend(track, to, v / 100),
    });
    const remove = button('slot-remove');
    tag(tag(remove, 'label', 'remove'), 'title', 'remove');
    remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
    remove.onclick = () => mixer.setSend(track, to, undefined);
    const el = div('send', name, control.el, remove);
    el.setAttribute('role', 'group');
    return { control, name, to, el };
  };

  const refresh = () => {
    separation.refresh();
    for (const c of checks) c.refresh();
    const { sends } = now();
    const key = [track, ...sends.map((s) => s.track)].join();
    if (key !== shown) {
      shown = key;
      levels = sends.map((s) => row(s.track));
      rows.replaceChildren(...levels.map((l) => l.el));
    }
    for (const { control, name, to, el } of levels) {
      name.textContent = name.title = describe(to);
      el.setAttribute('aria-label', name.textContent);
      control.refresh();
    }
    add.hidden = track === MASTER;
    note.textContent = track === MASTER ? t('mixer.sends.master') : sends.length === 0 ? t('mixer.sends.none') : '';
    const sources = track === MASTER ? [] : mixer.sourcesOf(track);
    from.textContent = sources.length > 0 ? t('mixer.from', { names: sources.map(describe).join(', ') }) : '';
  };
  return {
    el: div('routing', div('routing-stereo', separation.el, div('', ...checks.map((c) => c.el))), heading, rows, note, add, from),
    refresh,
    changed: () => !isPlainOutput(now(), track),
    show(next) {
      track = next;
      refresh();
    },
  };
}
