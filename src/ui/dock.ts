import { t } from '../i18n/index.ts';
import { div } from './dom.ts';
import { isCompact } from './layout.ts';
import { closeFront, extraWindows, onFront, showParked, unpark } from './window.ts';

/** La tira de abajo en pantallas pequeñas: las ventanas que se han quitado de en medio, a un toque. */
export function createDock(): void {
  const el = document.getElementById('dock')!;
  el.setAttribute('role', 'group');
  let shown = '';
  const refresh = () => {
    const list = isCompact() ? extraWindows() : [];
    // Con una sola, y a la vista, no hay nada a lo que volver.
    el.hidden = !list.some((w) => !w.front);
    const key = JSON.stringify([el.hidden, list.map((w) => [w.id, w.title(), w.front])]);
    if (key === shown) return;
    shown = key;
    el.setAttribute('aria-label', t('dock'));
    el.replaceChildren(...(el.hidden ? [] : list).map(({ id, title, front }) => {
      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'dock-name';
      name.textContent = title();
      name.setAttribute('aria-pressed', String(front));
      name.onclick = () => showParked(id);
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'dock-close';
      close.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
      close.setAttribute('aria-label', t('dock.close', { name: title() }));
      close.onclick = () => (front ? closeFront() : unpark(id));
      const chip = div(front ? 'front' : '', name, close);
      return chip;
    }));
    el.querySelector('.front')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  onFront(refresh);
  refresh();
}
