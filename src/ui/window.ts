import { onLanguage, t, tag, type Key } from '../i18n/index.ts';
import { div } from './dom.ts';
import { byKeyboard } from './keyboard.ts';
import { isCompact, isTouch, onLayout } from './layout.ts';
import { GRIP, makeMovable, workspace, type Movable } from './movable.ts';
import type { OpenWindow, Place } from '../core/project-state.ts';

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
  /** `tab`, la pestaña que se ve. */
  title(tab?: string): string;
  subtitle?(): string;
  /** Controles comunes, a la derecha de las pestañas. */
  header?: HTMLElement;
  /** En la barra del título, si lo que aloja tiene presets. Ver `presets.ts`. */
  presets?: { el: HTMLElement; refresh(): void; destroy(): void };
  tabs: WindowTab[];
  /** La pestaña con la que se abre. Sin ella, la primera. */
  first?: string;
  /** En pantallas pequeñas, la ventana que se queda debajo y a la que se vuelve al cerrar esta. */
  over?: string;
  /** Lo que tapa lo menos posible al abrirse por primera vez. */
  beside?(): DOMRect | undefined;
  /** `gone`: se cierra porque lo que edita (`of`) se ha ido del proyecto. */
  onClose?(gone: boolean): void;
  /** Lo que edita mientras está abierta: si se va del proyecto, se cierra. */
  of?: object;
  /** Con qué nombre se guarda en el proyecto que está abierta, para volver a abrirla. Sin él, no se guarda. */
  keep?(): string | undefined;
  /** Lo que se lleva el foco al abrirla con el teclado. Sin ello, la propia ventana. */
  focus?(): HTMLElement | undefined;
}

export interface WindowHandle {
  /** Vuelve a leer título, subtítulo y nombres de las pestañas. */
  refresh(): void;
  /** Si no está a la vista, la trae y contesta `true`. */
  rescue(): boolean;
  /** La trae aunque solo la tape otra. */
  raise(): void;
  close(gone?: boolean): void;
}

/** Dónde estaba cada ventana al cerrarla. Va con el proyecto. */
const places = new Map<string, Place>();
interface Opened extends WindowHandle {
  id: string;
  el: HTMLElement;
  of?: object;
  over?: string;
  title(): string;
  key(): string | undefined;
  relocate(): void;
  uncover(): void;
  place(): Place | undefined;
  moveTo(p: Place): void;
  /** Cómo está, para dejarla igual otro día. */
  describe(): OpenWindow | undefined;
  restore(w: OpenWindow): void;
  focus(): void;
}
const open = new Map<string, Opened>();
const placedListeners = new Set<() => void>();
/** Avisa al acabar de mover una ventana. */
export const onPlaced = (listener: () => void) => void placedListeners.add(listener);
const placed = () => { for (const listener of placedListeners) listener(); };

/** Dónde está o estuvo cada ventana suelta. */
export function windowPlaces(): Record<string, Place> {
  const out = Object.fromEntries(places);
  for (const [id, w] of open) {
    const p = w.place();
    if (p) out[id] = p;
  }
  return out;
}

/** Las ventanas, donde estaban en otro proyecto: las abiertas se mueven y las demás saldrán ahí. */
export function setWindowPlaces(saved: Record<string, Place>): void {
  places.clear();
  for (const [id, p] of Object.entries(saved)) places.set(id, p);
  for (const [id, w] of open) {
    const p = saved[id];
    if (p) w.moveTo(p);
  }
}

/**
 * En pantallas pequeñas se ve una cada vez: las que se quitan de en medio quedan apartadas, sin gastar nada, y se vuelven
 * a abrir desde la tira de abajo (`dock.ts`) o al ensanchar la pantalla.
 */
export interface Parked extends OpenWindow { title(): string }
const parked = new Map<string, Parked>();
/** Las que tienen su botón en las pestañas no se apartan: se abren desde él. */
const TABBED = new Set(['piano-roll', 'playlist', 'mixer', 'launcher']);
const hasTab = (key: string) => TABBED.has(key.split(':')[0]);
/** Más no caben en la tira. */
const MOST = 6;
let reopener: (id: string) => void = () => {};
/** Quien sabe abrir cada ventana por su nombre fijo. */
export const onReopen = (opener: (id: string) => void) => { reopener = opener; };

function remember(w: Opened, now: OpenWindow): void {
  parked.delete(now.id);
  parked.set(now.id, { ...now, title: w.title });
}
function park(w: Opened): void {
  const now = w.describe();
  if (now && !hasTab(now.id)) {
    remember(w, now);
    const extra = [...parked.keys()].filter((id) => !hasTab(id));
    if (extra.length > MOST) parked.delete(extra[0]);
  }
  w.close();
}
/** Quita de en medio lo que haya abierto: en pantallas pequeñas, para volver al rack. */
export function parkWindows(): void {
  for (const w of [...open.values()]) park(w);
}
/** Olvida una apartada. */
export function unpark(id: string): void {
  parked.delete(id);
  changed();
}

/** Las de la tira: apartadas o abiertas, la de delante marcada. */
export function extraWindows(): { id: string; title(): string; front: boolean }[] {
  const front = frontWindow();
  const shown = [...open].flatMap(([id, w]) => {
    const key = w.key();
    return key && !hasTab(key) ? [{ id: key, title: w.title, front: id === front }] : [];
  });
  return [...[...parked.values()].filter((p) => !hasTab(p.id) && !shown.some((s) => s.id === p.id)).map(({ id, title }) => ({ id, title, front: false })), ...shown];
}

/** Las abiertas, la de delante la última. */
const stacked = () => {
  const z = (w: Opened) => Number(w.el.style.zIndex);
  return [...open.values()].sort((a, b) => z(a) - z(b));
};
/** Lo que hay abierto, la de delante la última. */
export function openWindows(): OpenWindow[] {
  return [...[...parked.values()].map(({ title: _, ...p }) => p), ...stacked().flatMap((w) => w.describe() ?? [])];
}

/** Abre una por su nombre fijo, como estaba. */
export function reopenWindow(w: OpenWindow): void {
  const known = () => [...open.values()].find((o) => o.key() === w.id);
  parked.delete(w.id);
  const was = known();
  if (was) was.raise();
  else reopener(w.id);
  known()?.restore(w);
  changed();
}
/** Una apartada, delante. */
export function showParked(id: string): void {
  const w = parked.get(id);
  if (w) reopenWindow(w);
  else [...open.values()].find((o) => o.key() === id)?.raise();
}

/** Al abrir un proyecto salen sus ventanas, pero nadie las ha pedido: el foco no se mueve. */
let reopening = false;

/** Las de otro proyecto, en lugar de las que haya. `title`, para las que se queden apartadas. */
export function setOpenWindows(list: readonly OpenWindow[], title: (id: string) => string | undefined): void {
  reopening = true;
  for (const w of [...open.values()]) if (w.key()) w.close();
  parked.clear();
  const known = list.filter((w) => title(w.id) !== undefined);
  if (!isCompact()) known.forEach(reopenWindow);
  else {
    for (const w of known.slice(0, -1)) parked.set(w.id, { ...w, title: () => title(w.id) ?? w.id });
    if (known.length > 0) reopenWindow(known.at(-1)!);
  }
  reopening = false;
  changed();
}
/**
 * Con sitio de sobra ya no hay nada que apartar. Y al quedarse estrecha, como al girar una tableta, las de detrás se apartan
 * todas, también las que tienen pestaña: al volver tienen que estar como estaban. Las que no se podrían volver a abrir
 * se quedan, con la que tengan debajo.
 */
onLayout(() => {
  const list = stacked();
  const front = list.at(-1);
  if (isCompact()) {
    const stay = list.filter((w) => w === front || !w.key());
    for (const w of list) {
      if (stay.some((s) => s === w || open.get(s.over ?? '') === w)) continue;
      remember(w, w.describe()!);
      w.close();
    }
  } else {
    for (const { title: _, ...w } of [...parked.values()]) reopenWindow(w);
    front?.raise();
  }
  changed();
});
const positions = new Set<Movable>();
const frontListeners = new Set<() => void>();
const changed = () => { for (const listener of frontListeners) listener(); };
/** Avisa al abrir, cerrar o traer delante una ventana. */
export const onFront = (listener: () => void) => void frontListeners.add(listener);
/** La que está por delante de las demás. */
export const frontWindow = (): string | undefined => stacked().at(-1)?.id;
export const windowCount = () => open.size;
/** La cierra. Dice si había alguna. */
export function closeFront(): boolean {
  const front = frontWindow();
  if (front) open.get(front)!.close();
  return front !== undefined;
}

/**
 * Lleva el foco a la siguiente ventana (`by` 1) o a la anterior (-1), en el orden en que se abrieron; entre la última y la
 * primera está `home`, lo que no es una ventana.
 */
export function turnWindow(by: 1 | -1, home: () => void): void {
  const all = [...open.values()];
  const at = all.findIndex((w) => w.el.contains(document.activeElement));
  const next = at < 0 ? (by > 0 ? 0 : all.length - 1) : at + by;
  if (!all[next]) return home();
  all[next].raise();
  all[next].focus();
}

/** Cierra las que estén editando eso. */
export function closeWindowsOf(what: object): void {
  for (const w of [...open.values()]) if (w.of === what) w.close(true);
}

/** Aparta las ventanas que hayan quedado debajo de lo que hay a la izquierda del espacio de trabajo. */
export function uncoverWindows(): void {
  for (const w of open.values()) w.uncover();
}

/** Lo que se aparta una ventana para no tapar el título de otra. */
const STEP = 28;
/** Lo que queda entre una ventana y lo que tiene al lado. */
const GAP = 8;
onLanguage(() => { for (const w of open.values()) w.refresh(); });
onLayout(() => { for (const w of open.values()) w.relocate(); });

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

/** Abre una ventana. Si ya hay una con ese `id`, la cierra antes. */
export function openWindow(spec: WindowSpec): WindowHandle {
  // Desde dónde se ha pedido: ahí vuelve el foco al cerrarla.
  const from = byKeyboard() && !reopening ? document.activeElement : undefined;
  open.get(spec.id)?.close();
  // Solo se ve una: cerrar las demás evita que aparezcan al cerrar esta.
  if (isCompact()) for (const [id, w] of [...open]) if (id !== spec.over) park(w);
  const name = document.createElement('strong');
  const sub = document.createElement('span');
  const minimise = button('window-button minimise', 'minimise', '<svg viewBox="0 0 12 12"><path d="M2 8h8"/></svg>');
  const close = button('window-button', 'close', '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>');
  const maximise = button('window-button maximise', 'maximise', '<svg viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>');
  // Solo si lo que aloja cambia de tamaño.
  maximise.hidden = true;
  const title = div('window-title', name, sub, ...(spec.presets ? [spec.presets.el] : []), maximise, minimise, close);
  const tabList = div('window-tabs');
  tabList.setAttribute('role', 'tablist');
  const head = div('window-header', tabList, ...(spec.header ? [spec.header] : []));
  // Con una sola pestaña y sin controles, no hay nada que elegir.
  head.hidden = spec.tabs.length === 1 && !spec.header;
  const pages = div('window-pages');
  const body = div('window-body', head, pages);
  const el = div('window', title, body);
  el.setAttribute('role', 'dialog');

  let showing = (spec.tabs.find((x) => x.id === spec.first) ?? spec.tabs[0])?.id;
  const refresh = () => {
    name.textContent = spec.title(showing);
    sub.textContent = spec.subtitle ? `(${spec.subtitle()})` : '';
    el.setAttribute('aria-label', spec.title(showing));
    spec.presets?.refresh();
    for (const { tab, b, page } of tabs) {
      b.title = tab.label();
      for (const e of [b, page]) e.setAttribute('aria-label', tab.label());
    }
  };
  const position = makeMovable(el, title, placed);
  let closed = false;
  /** Todavía no tiene sitio como ventana suelta. */
  let unplaced = isCompact();
  /** Mientras tanto, el que tenía. */
  let wide: OpenWindow | undefined;
  const guis: { tab: WindowTab; gui: HTMLElement }[] = [];
  const release = (tab: WindowTab, gui: HTMLElement) => {
    // Un plugin que falle al cerrarse no debe dejar la ventana abierta.
    try { tab.destroyGui?.(gui); } catch (e) { console.error(e); }
  };
  /** Con la pantalla estrecha no se estira nada: se vuelve a mirar al ensancharla. */
  const findSizable = () => {
    sizable ??= guis.find(({ gui }) => getComputedStyle(gui).resize !== 'none')?.gui;
    maximise.hidden = !sizable;
  };
  async function mount(tab: WindowTab, page: HTMLElement): Promise<void> {
    try {
      const gui = await tab.createGui();
      if (closed) return release(tab, gui);
      guis.push({ tab, gui });
      page.append(gui);
      findSizable();
    } catch (e) {
      console.error(e);
      page.append(div('window-error', t('window.failed', { name: tab.label(), error: e instanceof Error ? e.message : String(e) })));
    }
  }

  const tabs = spec.tabs.map((tab) => {
    const b = button('window-tab', undefined, tab.icon);
    b.dataset.tab = tab.id;
    b.setAttribute('role', 'tab');
    const page = div('window-page');
    page.setAttribute('role', 'tabpanel');
    let mounted = false;
    const show = () => {
      for (const t of tabs) {
        t.page.hidden = t.page !== page;
        t.b.setAttribute('aria-selected', String(t.b === b));
      }
      if (mounted) return undefined;
      mounted = true;
      return mount(tab, page);
    };
    const chosen = () => {
      showing = tab.id;
      return show();
    };
    b.onclick = () => {
      void chosen();
      refresh();
      placed();
    };
    return { tab, b, page, show: chosen };
  });
  tabList.append(...tabs.map((t) => t.b));
  pages.append(...tabs.map((t) => t.page));

  const reachable = (width: number) => {
    const { clientWidth, clientHeight } = document.documentElement;
    const x = position.left - scrollX;
    const y = position.top - scrollY;
    return x + width >= GRIP && x <= clientWidth - GRIP && y >= 0 && y <= clientHeight - title.offsetHeight;
  };
  // En el centro de lo que se ve del espacio de trabajo o al lado de `beside`, y un poco más allá si ya hay otra justo ahí.
  const where = (): Place => ({ left: position.left, top: position.top, width: el.offsetWidth, ...(position.out && { out: true }) });
  const placeDefault = () => {
    const { clientWidth, clientHeight } = document.documentElement;
    const area = workspace();
    const ceiling = Math.max(0, area.top - scrollY);
    const from = Math.max(scrollX, area.left);
    const last = scrollX + clientWidth - el.offsetWidth;
    let left = Math.round((from + last) / 2);
    const next = spec.beside?.();
    if (next) {
      // Por el lado donde queda más sitio.
      const right = clientWidth - next.right > scrollX + next.left - from;
      left = Math.min(last, scrollX + (right ? next.right + GAP : next.left - GAP - el.offsetWidth));
    }
    left = Math.max(from, left);
    let top = scrollY + ceiling + Math.max(0, Math.round((clientHeight - ceiling - el.offsetHeight) / 2));
    const taken = (p: Movable) => p !== position && Math.abs(p.left - left) < STEP && Math.abs(p.top - top) < STEP;
    while ([...positions].some(taken)) {
      left += STEP;
      top += STEP;
    }
    position.place(left, top);
    position.contain();
  };
  minimise.onclick = () => {
    body.hidden = !body.hidden;
    placed();
  };

  /** Lo que se puede estirar, y cómo estaba antes de maximizarla. */
  let sizable: HTMLElement | undefined;
  let before: { left: number; top: number; width: string; height: string; maxWidth: string; maxHeight: string } | undefined;
  /** La estira a lo que se ve del espacio de trabajo. */
  function fill(): void {
    if (!sizable) return;
    const { clientWidth, clientHeight } = document.documentElement;
    const area = workspace();
    const left = Math.max(area.left, scrollX);
    const top = Math.max(area.top, scrollY);
    const right = Math.min(area.right, scrollX + clientWidth);
    const bottom = Math.min(area.bottom, scrollY + clientHeight);
    position.put(left, top);
    // Lo que ocupa la ventana alrededor de lo que se estira: título, pestañas y bordes.
    const [aroundX, aroundY] = [el.offsetWidth - sizable.offsetWidth, el.offsetHeight - sizable.offsetHeight];
    Object.assign(sizable.style, { maxWidth: 'none', maxHeight: 'none', width: `${right - left - aroundX}px`, height: `${bottom - top - aroundY}px` });
  }
  function setMaximised(on: boolean): void {
    if (!sizable || on === (before !== undefined)) return;
    el.classList.toggle('maximised', on);
    if (on) {
      const { width, height, maxWidth, maxHeight } = sizable.style;
      before = { left: position.left, top: position.top, width, height, maxWidth, maxHeight };
      body.hidden = false;
      fill();
    } else {
      const { left, top, ...size } = before!;
      before = undefined;
      Object.assign(sizable.style, size);
      position.put(left, top);
    }
    maximise.innerHTML = on ? '<svg viewBox="0 0 12 12"><rect x="2" y="4" width="6" height="6" rx="1"/><path d="M4 4V2h6v6H8"/></svg>' : '<svg viewBox="0 0 12 12"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';
    tag(maximise, 'title', on ? 'unmaximise' : 'maximise');
    tag(maximise, 'label', on ? 'unmaximise' : 'maximise');
    placed();
  }
  maximise.onclick = () => setMaximised(before === undefined);
  title.ondblclick = (e) => {
    if ((e.target as Element).closest('button, input, select')) return;
    setMaximised(before === undefined);
  };
  const refit = () => { if (before) fill(); };
  addEventListener('resize', refit);

  const first = tabs.find((x) => x.tab.id === spec.first) ?? tabs[0];
  let content: Promise<void> | undefined;
  const handle: Opened = {
    id: spec.id, el, refresh, of: spec.of, over: spec.over, title: spec.title, key: () => spec.keep?.(),
    describe() {
      const id = spec.keep?.();
      if (!id) return undefined;
      const tab = spec.tabs.length > 1 && { tab: showing };
      if (wide) return { ...wide, id, ...tab };
      // Sin sitio como ventana suelta, el último que tuvo; el 0, sin tamaño, es que no ha tenido ninguno.
      const at = before ? { left: before.left, top: before.top, width: el.offsetWidth } : handle.place() ?? places.get(spec.id) ?? { left: 0, top: 0, width: 0 };
      const { width, height } = before ?? sizable?.style ?? { width: '', height: '' };
      const size = [parseFloat(width), parseFloat(height)];
      return {
        id, ...at, ...(size.every((n) => n > 0) && { size: size as [number, number] }),
        ...(before ? { state: 'maximised' } : body.hidden && { state: 'minimised' }), ...tab,
      };
    },
    restore(w) {
      tabs.find((x) => x.tab.id === w.tab)?.show();
      refresh();
      if (w.width > 0) places.set(spec.id, { left: w.left, top: w.top, width: w.width, ...(w.out && { out: true }) });
      if (unplaced) {
        wide = w;
        return;
      }
      const put = () => {
        position.put(w.left, w.top);
        if (!reachable(el.offsetWidth)) placeDefault();
        else if (w.out) position.out = true;
        else position.contain();
        // Solo si hay algo que la tape: con el ratón puede asomar por el borde de la pantalla.
        if (workspace().left > 0 || isTouch()) handle.uncover();
      };
      const { left, top } = position;
      if (w.width > 0) put();
      if (w.state === 'minimised') body.hidden = true;
      void content?.then(() => {
        if (closed) return;
        if (sizable && w.size) Object.assign(sizable.style, { width: `${w.size[0]}px`, height: `${w.size[1]}px` });
        if (w.width > 0 && position.left === left && position.top === top) put();
        if (w.state === 'maximised') setMaximised(true);
      });
    },
    place: () => (unplaced ? undefined : where()),
    moveTo(p: Place) {
      if (unplaced) return;
      position.put(p.left, p.top);
      if (!reachable(el.offsetWidth)) placeDefault();
      else if (p.out) position.out = true;
      else position.contain();
      handle.uncover();
    },
    relocate() {
      if (!unplaced || isCompact()) return;
      unplaced = false;
      findSizable();
      placeDefault();
      const was = wide ?? places.get(spec.id);
      wide = undefined;
      if (was) handle.restore({ id: spec.id, ...was, tab: showing });
    },
    uncover: () => { if (!unplaced) position.uncover(); },
    raise() {
      if (handle.rescue()) return;
      position.raise();
      changed();
    },
    rescue(): boolean {
      if (isCompact()) {
        if (frontWindow() === spec.id) return false;
        position.raise();
        changed();
        return true;
      }
      if (reachable(el.offsetWidth)) return false;
      placeDefault();
      position.raise();
      return true;
    },
    focus() {
      el.tabIndex = -1;
      (spec.focus?.() ?? el).focus({ preventScroll: true });
    },
    close(gone = false) {
      if (closed) return;
      closed = true;
      const inside = el.contains(document.activeElement);
      removeEventListener('resize', refit);
      position.forget();
      positions.delete(position);
      open.delete(spec.id);
      if (!unplaced) places.set(spec.id, where());
      for (const { tab, gui } of guis) release(tab, gui);
      el.remove();
      spec.presets?.destroy();
      spec.onClose?.(gone);
      changed();
      if (inside && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    },
  };
  // Las de la canción no: ahí, Escape calla lo que suena.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || spec.keep?.()) return;
    e.stopPropagation();
    handle.close();
  });
  close.onclick = () => handle.close();

  refresh();
  position.raise();
  // En el cuerpo de la página, para poder pasar por encima de todo.
  document.body.append(el);
  const last = places.get(spec.id);
  // Con `put`: la ventana aún no tiene su ancho definitivo y `place` la ajustaría mal.
  if (last) {
    position.put(last.left, last.top);
    position.out = last.out === true;
  }
  positions.add(position);
  open.set(spec.id, handle);
  changed();
  content = first?.show();
  if (!unplaced && (!last || !reachable(last.width))) {
    placeDefault();
    const { left, top } = position;
    // Con el contenido dentro ya se sabe lo que ocupa. Si mientras tanto la han movido, se queda ahí.
    void content?.then(() => {
      if (!closed && position.left === left && position.top === top) placeDefault();
    });
  } else if (isTouch()) void content?.then(() => { if (!closed) handle.uncover(); });
  const was = parked.get(spec.keep?.() ?? '');
  if (was) {
    parked.delete(was.id);
    handle.restore({ ...was, tab: spec.first ?? was.tab });
  }
  // Si lo que aloja ya se ha llevado el foco, se queda ahí.
  if (from !== undefined) void content?.then(() => {
    if (!closed && (document.activeElement === from || document.activeElement === document.body)) handle.focus();
  });
  return handle;
}
