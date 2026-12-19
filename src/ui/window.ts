/**
 * Ventana flotante genérica. No sabe qué aloja: cada pestaña entrega su interfaz como un
 * elemento. `createGui` y `destroyGui` siguen la forma de Web Audio Modules, el formato de
 * plugins de la web, para poder alojar sus interfaces sin adaptadores.
 */
export interface WindowTab {
  id: string;
  label: string;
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
  subtitle(): string;
  /** Controles comunes, a la derecha de las pestañas. */
  header?: HTMLElement;
  tabs: WindowTab[];
  onClose?(): void;
}

export interface WindowHandle {
  /** Vuelve a leer título y subtítulo. */
  refresh(): void;
  close(): void;
}

const open = new Map<string, WindowHandle>();
let front = 10;
let cascade = 0;

export function findWindow(id: string): WindowHandle | undefined {
  return open.get(id);
}

function button(className: string, label: string, content = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.setAttribute('aria-label', label);
  b.title = label;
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
  const minimise = button('window-button', 'Minimizar', '<svg viewBox="0 0 12 12"><path d="M2 8h8"/></svg>');
  const close = button('window-button', 'Cerrar', '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>');
  const title = div('window-title', name, sub, minimise, close);
  const tabList = div('window-tabs');
  tabList.setAttribute('role', 'tablist');
  const pages = div('window-pages');
  const body = div('window-body', div('window-header', tabList, ...(spec.header ? [spec.header] : [])), pages);
  const el = div('window', title, body);
  el.setAttribute('role', 'dialog');

  const refresh = () => {
    name.textContent = spec.title();
    sub.textContent = `(${spec.subtitle()})`;
    el.setAttribute('aria-label', spec.title());
  };
  const raise = () => { el.style.zIndex = String(++front); };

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
      page.append(div('window-error', `No se pudo abrir «${tab.label}»: ${e instanceof Error ? e.message : String(e)}`));
    }
  }

  const tabs = spec.tabs.map((tab) => {
    const b = button('window-tab', tab.label, tab.icon);
    b.setAttribute('role', 'tab');
    const page = div('window-page');
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-label', tab.label);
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
    return { b, page, show };
  });
  tabList.append(...tabs.map((t) => t.b));
  pages.append(...tabs.map((t) => t.page));

  let left = 0;
  let top = 0;
  const place = (x: number, y: number) => {
    // El título nunca sale del todo, o no habría por dónde recuperarla.
    left = Math.max(80 - el.offsetWidth, Math.min(document.documentElement.clientWidth - 80, x));
    top = Math.max(0, y);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  };
  let grab: { x: number; y: number } | undefined;
  title.onpointerdown = (e) => {
    if (e.button !== 0 || (e.target as Element).closest('button')) return;
    title.setPointerCapture(e.pointerId);
    grab = { x: e.clientX - left, y: e.clientY - top };
  };
  title.onpointermove = (e) => { if (grab) place(e.clientX - grab.x, e.clientY - grab.y); };
  title.onlostpointercapture = () => { grab = undefined; };
  el.addEventListener('pointerdown', raise, true);
  minimise.onclick = () => { body.hidden = !body.hidden; };

  const handle: WindowHandle = {
    refresh,
    close() {
      if (closed) return;
      closed = true;
      open.delete(spec.id);
      for (const { tab, gui } of guis) release(tab, gui);
      el.remove();
      spec.onClose?.();
    },
  };
  close.onclick = handle.close;

  refresh();
  raise();
  // En el cuerpo de la página, para poder pasar por encima de todo. Aparece donde indica `#desktop`.
  document.body.append(el);
  const origin = document.getElementById('desktop')?.getBoundingClientRect();
  place((origin?.left ?? 0) + scrollX + cascade * 28, (origin?.top ?? 0) + scrollY + cascade * 28);
  cascade = (cascade + 1) % 6;
  open.set(spec.id, handle);
  tabs[0]?.show();
  return handle;
}
