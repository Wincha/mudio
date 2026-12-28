import { ORDERS, orderTarget, type Link, type Links } from '../core/midi/links.ts';
import { tag } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { button, make, text } from './settings.ts';
import { sourceName } from './linking.ts';

/** Los atajos MIDI del usuario: qué tecla, pad o mando de su equipo hace cada orden de mudio. Son del programa. */
export function createMidiShortcuts(links: Links, describe: (id: string) => string, connected: () => boolean): Control & { destroy(): void } {
  const list = make('ul', 'midi-list orders');
  /** El que espera a que se toque algo, y el enlace que tenía. */
  let waiting: { target: string; before?: Link } | undefined;
  const of = (target: string) => links.list.find((l) => l.target === target);
  const wait = (target?: string) => {
    waiting = target ? { target, before: of(target) } : undefined;
    links.learn(target);
    refresh();
  };

  function refresh(): void {
    if (waiting && of(waiting.target) !== waiting.before) waiting = undefined;
    list.replaceChildren(...ORDERS.map((order) => {
      const target = orderTarget(order);
      const mine = of(target);
      const turn = waiting?.target === target;
      const name = make('span', 'order-name');
      name.textContent = describe(target);
      const learn = button(turn ? 'orders.turn' : 'orders.learn', () => wait(turn ? undefined : target));
      // Ya asignada, el botón dice a qué.
      if (mine && !turn) {
        learn.removeAttribute('data-t');
        learn.textContent = sourceName(mine);
      }
      learn.disabled = !connected();
      tag(learn, 'label', turn ? 'cancel' : 'orders.learnOne', { name: describe(target) });
      const row = make('li', turn ? 'waiting' : '', name, learn);
      if (mine) {
        const remove = make('button', 'window-button');
        remove.type = 'button';
        remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
        tag(tag(remove, 'label', 'links.remove', { name: describe(target) }), 'title', 'links.remove', { name: describe(target) });
        remove.onclick = () => links.remove(target);
        row.append(remove);
      }
      return row;
    }));
  }
  return {
    el: make('section', 'box shortcuts-midi', make('h3', '', text('orders')), text('orders.tip', 'dim'), list),
    refresh,
    destroy() { if (waiting) links.learn(undefined); },
  };
}
