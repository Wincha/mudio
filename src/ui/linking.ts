import { orderOf, type Link, type Links } from '../core/midi/links.ts';
import { noteName } from '../core/note-name.ts';
import { t, tag } from '../i18n/index.ts';
import { showDone } from './hint.ts';

/** De dónde viene un enlace: el mando o la nota, y su canal. */
export const sourceName = ({ channel, control, note }: Link) =>
  (note === undefined ? t('links.control', { n: control!, channel: channel + 1 }) : t('links.note', { note: noteName(note), channel: channel + 1 }));

export interface LinkingHost {
  links: Links;
  /** Nombre completo de un mando. */
  describe(id: string): string;
}

function button(className: string, run: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.onclick = run;
  return b;
}

/** Enlazar los mandos de un equipo MIDI: se toca uno de mudio y se mueve el del equipo, tantas veces como haga falta. */
export function createLinking({ links, describe }: LinkingHost) {
  let chosen: string | undefined;
  let stop: (() => void) | undefined;
  const mark = () => {
    for (const el of document.querySelectorAll('[data-chosen]')) el.removeAttribute('data-chosen');
    if (chosen) for (const el of document.querySelectorAll(`[data-target="${chosen}"]`)) el.setAttribute('data-chosen', '');
  };

  /** Con uno ya elegido, se enlaza ese y se acaba. */
  function start(only?: string): void {
    if (stop) return;
    const text = document.createElement('span');
    text.setAttribute('role', 'status');
    tag(text, 'text', 'links.pick');
    const unlink = tag(button('key', () => {
      if (chosen) links.remove(chosen);
      pick(undefined);
    }), 'text', 'links.unlink');
    const done = tag(button('key primary', () => stop?.()), 'text', 'links.finish');
    const bar = document.createElement('div');
    bar.className = 'link-bar';
    bar.append(text, unlink, done);

    function pick(id: string | undefined): void {
      chosen = id;
      links.learn(id);
      mark();
      if (id) tag(text, 'text', 'links.turn', { name: describe(id) });
      else tag(text, 'text', 'links.pick');
      unlink.hidden = !id || !links.list.some((l) => l.target === id);
    }
    const under = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('[data-target]') : null);
    // Antes que nadie: mientras tanto, tocar un mando es elegirlo y no moverlo.
    const take = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key === 'Escape') {
        e.stopPropagation();
        return stop?.();
      }
      const el = under(e);
      if (!el || (e instanceof KeyboardEvent && e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'pointerdown' || e.type === 'keydown') pick(el.dataset.target);
    };
    const types = ['pointerdown', 'click', 'dblclick', 'contextmenu', 'wheel', 'keydown'];
    for (const type of types) addEventListener(type, take, { capture: true, passive: false });
    const before = links.onChange;
    links.onChange = () => {
      before();
      const id = chosen;
      if (!id || !links.list.some((l) => l.target === id)) return;
      if (only) {
        stop?.();
        return showDone(t('links.one', { name: describe(id) }));
      }
      pick(undefined);
      tag(text, 'text', 'links.done', { name: describe(id) });
    };
    document.documentElement.toggleAttribute('data-linking', true);
    document.body.append(bar);
    pick(only);
    stop = () => {
      stop = undefined;
      for (const type of types) removeEventListener(type, take, { capture: true });
      links.onChange = before;
      pick(undefined);
      bar.remove();
      document.documentElement.removeAttribute('data-linking');
    };
  }

  return {
    start,
    stop: () => stop?.(),
    /** Los de los mandos de la canción, para verlos y quitarlos. */
    rows: () => links.list.filter((l) => !orderOf(l.target)).map((link) => {
      const { target } = link;
      const name = document.createElement('span');
      name.className = 'link-name';
      name.textContent = name.title = describe(target);
      const from = document.createElement('span');
      from.className = 'dim';
      from.textContent = sourceName(link);
      const remove = button('window-button', () => links.remove(target));
      remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      tag(tag(remove, 'label', 'links.remove', { name: describe(target) }), 'title', 'links.remove', { name: describe(target) });
      const row = document.createElement('li');
      row.append(name, from, remove);
      return row;
    }),
  };
}
export type Linking = ReturnType<typeof createLinking>;
