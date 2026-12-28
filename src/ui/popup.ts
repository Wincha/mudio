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

export const hasPopup = () => closeCurrent !== undefined;
/** Cierra el que esté abierto. Dice si había alguno. */
export function closePopup(): boolean {
  const there = closeCurrent !== undefined;
  closeCurrent?.();
  return there;
}

export interface MenuItem {
  label: string;
  shortcut?: string;
  /** Si está, la opción es una casilla. */
  checked?: boolean;
  disabled?: boolean;
  run(): void;
}

/**
 * Opciones seguidas. Con `title`, su nombre va encima. Con `numbered`, el nombre las abre y las cierra, van por su número en
 * una rejilla y elegir una no cierra el menú: son muchas, para ir probándolas.
 */
export type MenuGroup = MenuItem[] | { title?: string; numbered?: undefined; items: MenuItem[] } | { title: string; numbered: true; items: MenuItem[] };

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
      const { title, numbered, items } = Array.isArray(each) ? { title: undefined, numbered: undefined, items: each } : each;
      const group = column.appendChild(document.createElement('div'));
      group.setAttribute('role', 'group');
      let box: HTMLElement = group;
      if (title) {
        group.setAttribute('aria-label', title);
        if (numbered) box = fold(group, title, items.some((i) => i.checked));
        else group.appendChild(document.createElement('small')).textContent = title;
      }
      for (const [i, item] of items.entries()) {
        const b = box.appendChild(document.createElement('button'));
        b.type = 'button';
        b.disabled = item.disabled ?? false;
        b.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
        if (item.checked !== undefined) b.setAttribute('aria-checked', String(item.checked));
        const text = b.appendChild(document.createElement('span'));
        text.textContent = numbered ? String(i + 1) : item.label;
        if (numbered) b.setAttribute('aria-label', item.label);
        if (item.shortcut) b.appendChild(document.createElement('kbd')).textContent = item.shortcut;
        b.onclick = () => {
          if (numbered) for (const other of el.querySelectorAll('[aria-checked=true]')) other.setAttribute('aria-checked', 'false');
          else close();
          item.run();
          if (numbered) b.setAttribute('aria-checked', 'true');
        };
        b.onpointerenter = () => b.focus({ preventScroll: true });
      }
    }
  }
  el.onkeydown = (e) => {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const end = { Home: 0, End: -1 }[e.key];
    const letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey ? e.key.toLowerCase() : undefined;
    if (!move && end === undefined && !letter) return;
    e.preventDefault();
    const all = [...el.querySelectorAll<HTMLButtonElement>('button:enabled')].filter((b) => b.checkVisibility());
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (end !== undefined) return all.at(end)?.focus();
    // Con una letra, la siguiente que empiece por ella.
    if (letter) return [...all.slice(at + 1), ...all.slice(0, at + 1)].find((b) => b.textContent!.trim().toLowerCase().startsWith(letter))?.focus();
    if (!move) return;
    all[at < 0 ? (move > 0 ? 0 : all.length - 1) : (at + move + all.length) % all.length].focus();
  };
  const close = openPopup(el, x, y);
  // Con uno elegido más abajo, se ve.
  el.querySelector('.menu-numbers [aria-checked=true]')?.scrollIntoView({ block: 'nearest' });
}

/** La línea que abre y cierra un grupo, y dónde van sus opciones. */
function fold(group: HTMLElement, title: string, open: boolean): HTMLElement {
  const line = group.appendChild(document.createElement('button'));
  line.type = 'button';
  line.className = 'menu-fold';
  line.setAttribute('role', 'menuitem');
  line.textContent = title;
  const box = group.appendChild(document.createElement('div'));
  box.className = 'menu-numbers';
  const show = (on: boolean) => {
    box.hidden = !on;
    line.setAttribute('aria-expanded', String(on));
    if (on) box.scrollIntoView({ block: 'nearest' });
  };
  line.onclick = () => show(box.hidden !== false);
  line.onpointerenter = () => line.focus({ preventScroll: true });
  show(open);
  return box;
}
