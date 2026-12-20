let closeCurrent: (() => void) | undefined;

/** Muestra `el` flotando en un punto de la pantalla. Se cierra con Escape o al pulsar fuera; solo hay uno a la vez. */
export function openPopup(el: HTMLElement, x: number, y: number): () => void {
  closeCurrent?.();
  const before = document.activeElement;
  const outside = (e: Event) => { if (!e.composedPath().includes(el)) close(); };
  const close = () => {
    if (closeCurrent !== close) return;
    closeCurrent = undefined;
    removeEventListener('pointerdown', outside, true);
    const focused = el.contains(document.activeElement);
    el.remove();
    if (focused && before instanceof HTMLElement) before.focus({ preventScroll: true });
  };
  closeCurrent = close;
  el.classList.add('popup');
  el.tabIndex = -1;
  // Lo que se teclea aquí no toca notas ni mueve el transporte.
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
  });
  el.addEventListener('keyup', (e) => { if (e.code === 'Space') e.stopPropagation(); });
  addEventListener('pointerdown', outside, true);
  document.body.append(el);
  const { width, height } = el.getBoundingClientRect();
  el.style.left = `${Math.max(0, Math.min(x, document.documentElement.clientWidth - Math.ceil(width)))}px`;
  el.style.top = `${Math.max(0, Math.min(y, document.documentElement.clientHeight - Math.ceil(height)))}px`;
  el.focus({ preventScroll: true });
  return close;
}

export interface MenuItem {
  label: string;
  shortcut?: string;
  /** Si está, la opción es una casilla. */
  checked?: boolean;
  disabled?: boolean;
  run(): void;
}

/** Opciones seguidas. Con `title`, su nombre va encima. */
export type MenuGroup = MenuItem[] | { title?: string; items: MenuItem[] };

/** Menú en columnas; cada columna son grupos separados por una línea. Con `titled`, su nombre se ve arriba. */
export function openMenu(x: number, y: number, label: string, columns: MenuGroup[][], titled = false): void {
  const el = document.createElement('div');
  el.className = 'menu';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', label);
  el.oncontextmenu = (e) => e.preventDefault();
  if (titled) {
    el.classList.add('titled');
    const title = el.appendChild(document.createElement('strong'));
    title.textContent = label;
  }
  for (const groups of columns) {
    const column = el.appendChild(document.createElement('div'));
    for (const each of groups) {
      const { title, items } = Array.isArray(each) ? { title: undefined, items: each } : each;
      const group = column.appendChild(document.createElement('div'));
      group.setAttribute('role', 'group');
      if (title) {
        group.setAttribute('aria-label', title);
        group.appendChild(document.createElement('small')).textContent = title;
      }
      for (const item of items) {
        const b = group.appendChild(document.createElement('button'));
        b.type = 'button';
        b.disabled = item.disabled ?? false;
        b.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
        if (item.checked !== undefined) b.setAttribute('aria-checked', String(item.checked));
        const text = b.appendChild(document.createElement('span'));
        text.textContent = item.label;
        if (item.shortcut) b.appendChild(document.createElement('kbd')).textContent = item.shortcut;
        b.onclick = () => {
          close();
          item.run();
        };
        b.onpointerenter = () => b.focus({ preventScroll: true });
      }
    }
  }
  el.onkeydown = (e) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!move) return;
    e.preventDefault();
    const all = [...el.querySelectorAll<HTMLButtonElement>('button:enabled')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    all[at < 0 ? (move > 0 ? 0 : all.length - 1) : (at + move + all.length) % all.length].focus();
  };
  const close = openPopup(el, x, y);
}
