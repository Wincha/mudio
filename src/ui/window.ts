import { onLanguage, t, tag, type Key } from '../i18n/index.ts';
import { GRIP, makeMovable } from './movable.ts';

/**
 * Ventana flotante genérica. No sabe qué aloja: cada pestaña entrega su interfaz como un
 * elemento. `createGui` y `destroyGui` siguen la forma de Web Audio Modules, el formato de
 * plugins de la web, para poder alojar sus interfaces sin adaptadores.
 */
export interface WindowTab {
  id: string;
  label(): string;
  /** SVG en línea. Nunca texto que venga de fuera. */
  icon: string;
  /** Se llama la primera vez que se muestra la pestaña. Su tamaño decide el de la ventana. */
  createGui(): HTMLElement | Promise<HTMLElement>;
  /** Se llama al cerrar la ventana, solo si la interfaz llegó a crearse. */
  destroyGui?(gui: HTMLElement): void;
}

export interface WindowSpec {
  id: string;
  title(): string;
  subtitle?(): string;
  /** Controles comunes, a la derecha de las pestañas. */
  header?: HTMLElement;
  tabs: WindowTab[];
  onClose?(): void;
}

export interface WindowHandle {
  /** Vuelve a leer título, subtítulo y nombres de las pestañas. */
  refresh(): void;
  /** Si ha quedado fuera de la vista, la devuelve a su sitio inicial y contesta `true`. */
  rescue(): boolean;
  close(): void;
}

/** Dónde estaba cada ventana al cerrarla, hasta que se recarga la página. */
const places = new Map<string, { left: number; top: number; width: number }>();
const open = new Map<string, WindowHandle>();
let cascade = 0;
onLanguage(() => { for (const w of open.values()) w.refresh(); });

export function findWindow(id: string): WindowHandle | undefined {
  return open.get(id);
}

function button(className: string, label?: Key, content = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  if (label) tag(tag(b, 'label', label), 'title', label);
  b.innerHTML = content;
  return b;
}

function div(className: string, ...children: (Node | string)[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

/** Abre una ventana. Si ya hay una con ese `id`, la cierra antes. */
export function openWindow(spec: WindowSpec): WindowHandle {
  open.get(spec.id)?.close();
  const name = document.createElement('strong');
  const sub = document.createElement('span');
  const minimise = button('window-button', 'minimise', '<svg viewBox="0 0 12 12"><path d="M2 8h8"/></svg>');
  const close = button('window-button', 'close', '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>');
  const title = div('window-title', name, sub, minimise, close);
  const tabList = div('window-tabs');
  tabList.setAttribute('role', 'tablist');
  const head = div('window-header', tabList, ...(spec.header ? [spec.header] : []));
  // Con una sola pestaña y sin controles, no hay nada que elegir.
  head.hidden = spec.tabs.length === 1 && !spec.header;
  const pages = div('window-pages');
  const body = div('window-body', head, pages);
  const el = div('window', title, body);
  el.setAttribute('role', 'dialog');

  const refresh = () => {
    name.textContent = spec.title();
    sub.textContent = spec.subtitle ? `(${spec.subtitle()})` : '';
    el.setAttribute('aria-label', spec.title());
    for (const { tab, b, page } of tabs) {
      b.title = tab.label();
      for (const e of [b, page]) e.setAttribute('aria-label', tab.label());
    }
  };
  const position = makeMovable(el, title);
  let closed = false;
  const guis: { tab: WindowTab; gui: HTMLElement }[] = [];
  const release = (tab: WindowTab, gui: HTMLElement) => {
    // Un plugin que falle al cerrarse no debe dejar la ventana abierta.
    try { tab.destroyGui?.(gui); } catch (e) { console.error(e); }
  };
  async function mount(tab: WindowTab, page: HTMLElement): Promise<void> {
    try {
      const gui = await tab.createGui();
      if (closed) return release(tab, gui);
      guis.push({ tab, gui });
      page.append(gui);
    } catch (e) {
      console.error(e);
      page.append(div('window-error', t('window.failed', { name: tab.label(), error: e instanceof Error ? e.message : String(e) })));
    }
  }

  const tabs = spec.tabs.map((tab) => {
    const b = button('window-tab', undefined, tab.icon);
    b.setAttribute('role', 'tab');
    const page = div('window-page');
    page.setAttribute('role', 'tabpanel');
    let mounted = false;
    const show = () => {
      for (const t of tabs) {
        t.page.hidden = t.page !== page;
        t.b.setAttribute('aria-selected', String(t.b === b));
      }
      if (!mounted) void mount(tab, page);
      mounted = true;
    };
    b.onclick = show;
    return { tab, b, page, show };
  });
  tabList.append(...tabs.map((t) => t.b));
  pages.append(...tabs.map((t) => t.page));

  const reachable = (width: number) => {
    const { clientWidth, clientHeight } = document.documentElement;
    const x = position.left - scrollX;
    const y = position.top - scrollY;
    return x + width >= GRIP && x <= clientWidth - GRIP && y >= 0 && y <= clientHeight - title.offsetHeight;
  };
  // Aparece donde indica `#desktop`, en cascada y siempre a la vista.
  const placeDefault = () => {
    const origin = document.getElementById('desktop')?.getBoundingClientRect();
    const y = Math.min(Math.max(0, origin?.top ?? 0) + cascade * 28, document.documentElement.clientHeight - GRIP);
    position.place((origin?.left ?? 0) + scrollX + cascade * 28, y + scrollY);
    cascade = (cascade + 1) % 6;
  };
  minimise.onclick = () => { body.hidden = !body.hidden; };

  const handle: WindowHandle = {
    refresh,
    rescue() {
      if (reachable(el.offsetWidth)) return false;
      placeDefault();
      position.raise();
      return true;
    },
    close() {
      if (closed) return;
      closed = true;
      open.delete(spec.id);
      places.set(spec.id, { left: position.left, top: position.top, width: el.offsetWidth });
      for (const { tab, gui } of guis) release(tab, gui);
      el.remove();
      spec.onClose?.();
    },
  };
  close.onclick = handle.close;

  refresh();
  position.raise();
  // En el cuerpo de la página, para poder pasar por encima de todo.
  document.body.append(el);
  const last = places.get(spec.id);
  // Con `put`: la ventana aún no tiene su ancho definitivo y `place` la ajustaría mal.
  if (last) position.put(last.left, last.top);
  if (!last || !reachable(last.width)) placeDefault();
  open.set(spec.id, handle);
  tabs[0]?.show();
  return handle;
}
