import type { Effect } from '../core/effects.ts';
import { effectTarget, parseTarget } from '../core/automation.ts';
import { canFollow, type Follow } from '../core/followers.ts';
import type { Knobs } from '../core/knobs.ts';
import type { Mixer } from '../core/mixer.ts';
import { t, tag } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { lcd, type Control } from './drag-value.ts';
import { showHint as hint } from './hint.ts';

let describe = (id: string) => id;
/** Dice cómo se llama cada mando, y marca los que siguen a un modulador. */
export function connectFollows(mixer: Mixer, name: (id: string) => string): void {
  describe = name;
  follows = (id) => mixer.follows.some((f) => f.target === id);
}
export let follows: (id: string) => boolean = () => false;

/** Mientras suena, los mandos que siguen a un modulador se mueven también en pantalla. Se llama otra vez si cambia lo que siguen. */
export function watchFollows(mixer: Mixer, knobs: Knobs): (playing: boolean) => void {
  let stop: (() => void)[] = [];
  return (playing) => {
    for (const s of stop) s();
    stop = [];
    if (!playing) return;
    for (const [source, mine] of Map.groupBy(mixer.follows, (f) => f.source)) {
      const place = parseTarget(source);
      if (!place || !('track' in place) || place.slot === undefined || !mixer.tracks[place.track].effects[place.slot]?.on) continue;
      stop.push(mixer.onMeter(place.track, place.slot, (value) => { for (const { target, from, to } of mine) knobs.follow(target, from + (to - from) * value); }),
        () => { for (const { target } of mine) knobs.follow(target); });
    }
  };
}

let stopPicking: (() => void) | undefined;
/** Espera a que se toque un mando que pueda seguir a algo; mientras tanto, tocarlo es elegirlo y no moverlo. */
function pick(done: (id: string) => void): void {
  stopPicking?.();
  const text = document.createElement('span');
  text.setAttribute('role', 'status');
  tag(text, 'text', 'follows.pick');
  const bar = div('link-bar', text, keyButton('cancel', () => stopPicking?.()));
  const take = (e: Event) => {
    if (e instanceof KeyboardEvent && e.key === 'Escape') {
      e.stopPropagation();
      return stopPicking?.();
    }
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-target]') : null;
    if (!el || (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    e.stopPropagation();
    // El clic llega después de la pulsación: hasta entonces hay que seguir quedándose con todo.
    if (e.type !== 'click' && e.type !== 'keydown') return;
    const id = el.dataset.target!;
    if (!canFollow(id)) return tag(text, 'text', 'follows.cannot', { name: describe(id) }) && undefined;
    stopPicking?.();
    done(id);
  };
  const types = ['pointerdown', 'click', 'dblclick', 'contextmenu', 'wheel', 'keydown'];
  for (const type of types) addEventListener(type, take, { capture: true, passive: false });
  document.documentElement.toggleAttribute('data-linking', true);
  document.body.append(bar);
  stopPicking = () => {
    stopPicking = undefined;
    for (const type of types) removeEventListener(type, take, { capture: true });
    bar.remove();
    document.documentElement.removeAttribute('data-linking');
  };
}

/** Lo que mueve un modulador, en su ventana: cada mando con su recorrido, y añadir otro. */
export function followList(mixer: Mixer, track: number, effect: Effect): Control {
  const source = () => effectTarget(track, mixer.tracks[track].effects.indexOf(effect), 'mix');
  const set = (target: string, change: Partial<Follow> | undefined) => {
    mixer.follows = mixer.follows.flatMap((f) => (f.target !== target ? [f] : change ? [{ ...f, ...change }] : []));
  };
  const list = document.createElement('ul');
  const add = keyButton('follows.add', () => pick((target) => {
    // Un mando sigue a uno solo: si ya seguía a otro, lo deja.
    mixer.follows = [...mixer.follows.filter((f) => f.target !== target), { source: source(), target, from: 0, to: 1 }];
    hint(t('follows.done', { name: describe(target) }));
  }));
  const el = div('follow-list', tag(document.createElement('strong'), 'text', 'follows'), list, add);
  let shown = '';
  const refresh = () => {
    const mine = mixer.follows.filter((f) => f.source === source());
    const now = JSON.stringify(mine.map((f) => [f.target, describe(f.target)]));
    for (const row of rows) row();
    if (now === shown) return;
    shown = now;
    rows = [];
    list.replaceChildren(...mine.map(({ target }) => {
      const name = document.createElement('span');
      name.className = 'link-name';
      name.textContent = name.title = describe(target);
      const end = (which: 'from' | 'to') => {
        const label = which === 'from' ? 'param.from' : 'param.to';
        const c = lcd({ label, min: 0, max: 100, reset: which === 'from' ? 0 : 100, hint, format: (v) => `${v} %`,
          get: () => Math.round((mixer.follows.find((f) => f.target === target)?.[which] ?? 0) * 100), change: (v) => set(target, { [which]: v / 100 }) }, 'lcd');
        rows.push(c.refresh);
        return c.el;
      };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'window-button';
      remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      tag(tag(remove, 'label', 'follows.remove', { name: describe(target) }), 'title', 'follows.remove', { name: describe(target) });
      remove.onclick = () => set(target, undefined);
      const row = document.createElement('li');
      row.append(name, end('from'), end('to'), remove);
      return row;
    }));
  };
  let rows: (() => void)[] = [];
  refresh();
  return { el, refresh };
}
