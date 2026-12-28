import { barsUntil } from '../core/markers.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { div } from './dom.ts';
import { onLongPress, SLACK } from './long-press.ts';
import { createFling } from './fling.ts';
import { createTimeline, type Timeline, type TimelineOptions, type View } from './timeline.ts';
import { FOLLOW_MODES, type FollowMode } from '../core/environment.ts';
import { say } from './keyboard.ts';
import { openMenu } from './popup.ts';
import { isMod, letterOf } from './keys.ts';

/** Dónde está y cuánto ocupa algo en la rejilla, en pasos y filas. */
export interface Place {
  start: number;
  length: number;
  row: number;
}

/** Lo que se coloca en la rejilla: notas en el piano roll, clips en el playlist. */
export interface GridModel<T> {
  items(): readonly T[];
  read(item: T): Place;
  /** Cambia el elemento, sin avisar. */
  set(item: T, to: Partial<Place>): void;
  clone(item: T): T;
  /** Añade esos elementos, sin avisar. Devuelve los que hayan quedado. */
  add(items: T[]): T[];
  remove(items: ReadonlySet<T>): void;
  /** Crea uno en un hueco, sin avisar. Nada si ahí no cabe. */
  create(start: number, row: number): T | undefined;
  /** Avisa de que algo ha cambiado. Después hay que llamar a `draw`. */
  changed(): void;
  draw(item: T): HTMLElement;
  /** Todo de lo que depende su dibujo, en un texto: si no cambia, se aprovecha el de antes. Sin ello, se dibuja siempre. */
  key?(item: T): string;
}

export interface GridOptions<T> extends Omit<TimelineOptions, 'rowHeight' | 'onZoom'> {
  model: GridModel<T>;
  /** Alto de cada fila en píxeles, con ratón y con el dedo. */
  rowHeight: { mouse: number; touch: number };
  /** Píxeles del borde derecho que sirven, con el ratón, para cambiar la duración. */
  edge: number;
  minLength: number;
  /** Paso donde acaba la rejilla. */
  end: number;
  /** Al arrastrar desde un hueco se repite uno detrás de otro; si no, se mueve el recién creado. */
  repeat?: boolean;
  /** Duraciones de la barra: 1 equivale a `unit` pasos. */
  /** `unit`, en pasos; `bar`, el compás de donde esté. */
  lengths: { label: Key; unit: number | 'bar' };
  /** Se comparte entre ventanas: se puede copiar de un canal a otro. */
  clipboard: { items: T[] };
  /** Filas que se mueven con Ctrl y las flechas. */
  jump?: number;
  /** Hay que volver a dibujar: ha cambiado la selección o el zoom. */
  refresh(): void;
  /** El puntero pasa por ahí sin pulsar. */
  hover?(step: number, row: number): void;
  /** Lo que es la rejilla, cómo se llama una fila y qué es un elemento: para quien no la ve. */
  spoken: { title: Key; row(row: number): string; item(item: T): string };
  /** Se ha cogido o se ha cambiado la duración. */
  picked?(item: T): void;
  /** Se está moviendo, o acaba de crearse. */
  moving?(item: T, e: PointerEvent): void;
  released?(at: number): void;
  /** Una herramienta que no es dibujar: si se queda la pulsación (con el dedo, el toque), devuelve `true`. */
  press?(hit: T | undefined, step: number, row: number): boolean;
  /** El cursor que pone la herramienta, si no es el de siempre. */
  cursor?(): string | undefined;
  /** Cómo sigue la reproducción. */
  follow?: Following;
}

/** Cómo se sigue la reproducción. Es del programa: se guarda en el entorno. */
export interface Following { get(): FollowMode; set(mode: FollowMode): void }

export interface GridEditor<T> extends Omit<Timeline, 'setPosition'> {
  /** Pone el cabezal. Con `running`, está sonando: si hay que deslizar la rejilla con él, es ahora. */
  setPosition(step: number, running?: boolean): void;
  /** Lo que se ve de un elemento, si está dibujado. */
  shown(item: T): HTMLElement | undefined;
  selection: Set<T>;
  /** Barra con la duración y las acciones de lo elegido. Solo se ve al usar el dedo. */
  bar: HTMLElement;
  /** Ajuste, zoom y elegir varias. */
  tools: HTMLElement;
  draw(): void;
  onkeydown(e: KeyboardEvent): void;
  /** Elige todo y se queda el teclado. */
  chooseAll(): void;
}

type Drag<T> =
  // El dedo acaba de apoyarse: aún puede ser un toque, un arrastre, una pulsación larga o el primero de dos.
  | { kind: 'wait'; down: PointerEvent; hit: T | undefined; edge?: T }
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'move'; item: T; from: Map<T, Place>; step: number; row: number }
  | { kind: 'resize'; item: T; from: Map<T, Place>; grab: number }
  | { kind: 'paint'; start: number; row: number; length: number }
  | { kind: 'frame'; step: number; row: number; base: Set<T> }
  | { kind: 'erase' };

/** Dónde se queda el cabezal al deslizarse la rejilla, de lo que se ve: casi todo es lo que viene. */
const HEAD_AT = 0.22;
/** Lo que tarda en ponerse a su paso, y lo que espera si se está tocando la rejilla, en ms. */
const [CATCH_UP, LET_GO] = [400, 2500];

const LENGTHS: [string, number][] = [['¼', 0.25], ['½', 0.5], ['1', 1], ['2', 2], ['4', 4]];
const ICONS = {
  zoomOut: '<circle cx="7" cy="7" r="5"/><path d="M11 11l4 4M4.5 7h5"/>',
  zoomIn: '<circle cx="7" cy="7" r="5"/><path d="M11 11l4 4M4.5 7h5M7 4.5v5"/>',
  many: '<path d="M1.5 5V1.5H5M11 1.5h3.5V5M14.5 11v3.5H11M5 14.5H1.5V11"/><path d="M5 8l2 2 4-4"/>',
  follow: '<path d="M2 3v10M6 8h8M11 5l3 3-3 3"/>',
  duplicate: '<rect x="1.5" y="1.5" width="9" height="9" rx="1"/><path d="M13 5.5h1.5v9h-9V13"/>',
  remove: '<path d="M2 4h12M6 4V2h4v2M3.5 4l1 10.5h7l1-10.5M6.5 7v5M9.5 7v5"/>',
};

function button(label: Key, content: string, onclick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tool';
  b.innerHTML = content.startsWith('<') ? `<svg viewBox="0 0 16 16">${content}</svg>` : content;
  b.onclick = () => {
    onclick();
    // Si se queda el foco, el espacio volvería a pulsarlo en vez de reproducir.
    b.blur();
  };
  return tag(tag(b, 'label', label), 'title', label);
}

/**
 * La rejilla donde se edita, común al piano roll y al playlist. Con ratón: clic crea, arrastrar mueve, el
 * borde estira, el botón derecho borra, Ctrl elige y Mayús copia. Con el dedo: un toque crea o elige,
 * arrastrar desplaza salvo sobre lo elegido, que se mueve, el tirador estira, mantener borra y dos dedos amplían.
 */
export function createGridEditor<T extends object>(view: View, o: GridOptions<T>): GridEditor<T> {
  const { model } = o;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const timeline = createTimeline(view, { ...o, rowHeight: coarse ? o.rowHeight.touch : o.rowHeight.mouse, onZoom: o.refresh });
  const { scroll, lanes, playhead, at, grid, unit, barAt } = timeline;
  const fling = createFling(scroll);
  const selection = new Set<T>();
  /** El último que se tocó: lleva el tirador. */
  let anchor: T | undefined;
  /** Elegir varias sin teclado: pulsar añade o quita, y arrastrar en vacío rodea. */
  let many = false;
  let touching = false;
  lanes.tabIndex = 0;
  // Las flechas son suyas, no del lector de pantalla.
  lanes.setAttribute('role', 'application');
  tag(lanes, 'label', o.spoken.title);

  const frame = div('frame');
  frame.hidden = true;
  const grip = div('grip');
  // Aparte, para no sacar el tirador de la página al volver a dibujar: el dedo lo tiene cogido.
  const layer = div('layer');
  lanes.append(layer, playhead, frame, grip);

  // --- el teclado: un cursor que se mueve por la rejilla. Solo se ve cuando se usa ---
  const cursor = div('grid-cursor');
  cursor.hidden = true;
  lanes.append(cursor);
  let spot: { step: number; row: number } | undefined;
  const rowHeight = () => lanes.offsetHeight / o.rows;
  function moveCursor(step: number, row: number): void {
    spot = { step: Math.min(o.end === Infinity ? step : o.end - unit(step), Math.max(0, step)), row: Math.min(o.rows - 1, Math.max(0, row)) };
    showCursor();
    const [x, y, high] = [spot.step * view.px, spot.row * rowHeight(), rowHeight()];
    const [wide, tall] = timeline.seen();
    if (x < scroll.scrollLeft || x + 24 > scroll.scrollLeft + wide) scroll.scrollLeft = Math.max(0, x - wide / 3);
    if (y < scroll.scrollTop || y + high > scroll.scrollTop + tall) scroll.scrollTop = Math.max(0, y - tall / 2);
    o.hover?.(spot.step, spot.row);
  }
  function showCursor(): void {
    cursor.hidden = !spot;
    if (spot) cursor.style.cssText = `--start:${spot.step};--length:${unit(spot.step)};--track:${spot.row}`;
  }
  const hideCursor = () => {
    spot = undefined;
    showCursor();
  };
  lanes.addEventListener('blur', hideCursor);
  lanes.addEventListener('pointerdown', hideCursor);
  /** La primera flecha lo pone donde está lo elegido, lo que haya más cerca o lo que se ve. */
  function placeCursor(): void {
    const near = [...selection].at(-1) ?? model.items()[0];
    if (near) {
      const p = model.read(near);
      moveCursor(p.start, p.row);
    } else moveCursor(grid(scroll.scrollLeft / view.px, Math.ceil), Math.floor((scroll.scrollTop + scroll.clientHeight / 2) / rowHeight()));
  }
  /** Dónde empieza lo elegido. */
  const from = () => Math.min(...[...places().values()].map((p) => p.start));
  function onCursorKey(e: KeyboardEvent): boolean {
    if (e.target !== lanes || isMod(e)) return false;
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (by && e.altKey && by[0] !== 0 && selection.size > 0) {
      resize((length) => length + by[0] * unit(from()));
      return true;
    }
    if (by && e.shiftKey && by[0] !== 0 && selection.size > 0) {
      shift(places(), by[0] * unit(by[0] < 0 ? from() - 1e-6 : from()), 0);
      return true;
    }
    if (e.altKey || e.shiftKey) return false;
    if (by) {
      if (!spot) placeCursor();
      // De una fila a otra, sin dejar la rejilla.
      else moveCursor(grid(spot.step, Math.round) + by[0] * unit(by[0] < 0 ? spot.step - 1e-6 : spot.step), spot.row + by[1]);
      return true;
    }
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      if (!spot) placeCursor();
      else {
        const [start, end] = barAt(spot.step);
        moveCursor(e.key === 'PageDown' ? spot.step + end - start : spot.step - start + barAt(Math.max(0, start - 1e-6))[0], spot.row);
      }
      return true;
    }
    if (e.key === 'Escape' && spot) {
      hideCursor();
      return true;
    }
    if (e.key !== 'Enter' || !spot) return false;
    const hit = itemAt(spot.step, spot.row);
    if (hit) toggle(hit);
    else {
      const item = model.create(spot.step, spot.row);
      if (!item) return true;
      choose([item]);
      anchor = item;
      model.changed();
      o.picked?.(item);
    }
    return true;
  }

  // --- herramientas ---
  const tools = div('timeline-tools');
  const manyButton = button('select.many', ICONS.many, () => {
    many = !many;
    manyButton.setAttribute('aria-pressed', String(many));
  });
  manyButton.setAttribute('aria-pressed', 'false');
  tools.append(timeline.snap, button('zoom.out', ICONS.zoomOut, () => timeline.zoom(-1)),
    button('zoom.in', ICONS.zoomIn, () => timeline.zoom(1)), manyButton);
  if (o.follow) {
    const { follow } = o;
    const show = () => followButton.setAttribute('aria-pressed', String(follow.get() !== 'off'));
    const followButton = button('follow', ICONS.follow, () => {
      const { left, bottom } = followButton.getBoundingClientRect();
      openMenu(left, bottom, t('follow'), [[FOLLOW_MODES.map((mode) => ({
        label: t(`follow.${mode}`), checked: follow.get() === mode,
        run() {
          follow.set(mode);
          show();
        },
      }))]]);
    });
    followButton.setAttribute('aria-haspopup', 'menu');
    show();
    tools.append(followButton);
  }

  /** Hasta cuándo se deja quieta: mientras se toca, y un rato después. */
  let still = 0;
  /** Lo que le faltaba para estar en su sitio al empezar a deslizarse, y cuándo fue. */
  let gap = 0;
  let since: number | undefined;
  const release = () => {
    removeEventListener('pointerup', release);
    removeEventListener('pointercancel', release);
    still = performance.now() + LET_GO;
  };
  scroll.addEventListener('pointerdown', () => {
    still = Infinity;
    addEventListener('pointerup', release);
    addEventListener('pointercancel', release);
  }, { capture: true });
  for (const type of ['wheel', 'keydown'] as const) scroll.addEventListener(type, () => { if (still < Infinity) still = performance.now() + LET_GO; }, { passive: true });

  /** Lleva la rejilla a donde está sonando: deslizándose con ello o, si se ha salido de lo que se ve, de un salto. */
  function setPosition(step: number, running = false): void {
    timeline.setPosition(step);
    const mode = o.follow?.get() ?? 'off';
    if (mode === 'off') return;
    const x = step * view.px;
    const left = scroll.scrollLeft;
    const [width] = timeline.seen();
    if (mode === 'smooth' && running) {
      const now = performance.now();
      if (now < still) {
        since = undefined;
        return;
      }
      // Al mismo píxel que el cabezal: si no, temblaría.
      const ratio = devicePixelRatio || 1;
      const goal = Math.max(0, Math.min(scroll.scrollWidth - scroll.clientWidth, Math.round((x - width * HEAD_AT) * ratio) / ratio));
      if (width <= 0) return;
      if (since === undefined) [gap, since] = [goal - left, now];
      // Si no se ve (al empezar otra vuelta), de un salto.
      if (x < left || x > left + width) gap = 0;
      const to = goal - gap * (1 - Math.min(1, (now - since) / CATCH_UP)) ** 3;
      if (Math.abs(to - left) >= 0.5 / ratio) scroll.scrollLeft = to;
      return;
    }
    since = undefined;
    if (width > 0 && (x < left || x > left + width - 8)) scroll.scrollLeft = Math.max(0, x - 8);
  }

  const bar = div('item-bar');
  bar.hidden = true;
  const lengthUnit = () => {
    if (o.lengths.unit !== 'bar') return o.lengths.unit;
    const [start, end] = barAt(anchor ? model.read(anchor).start : 0);
    return end - start;
  };
  const presets = LENGTHS.map(([text, units]) => {
    const b = button(o.lengths.label, text, () => resize(() => units * lengthUnit()));
    // Su nombre es el número: la etiqueta del grupo ya dice de qué.
    b.removeAttribute('data-t-label');
    b.setAttribute('aria-label', text);
    return { b, get length() { return units * lengthUnit(); } };
  });
  bar.append(tag(document.createElement('span'), 'text', o.lengths.label),
    button('length.shorter', '−', () => resize((length) => length - unit(from()))),
    button('length.longer', '+', () => resize((length) => length + unit(from()))),
    ...presets.map((p) => p.b),
    button('duplicate', ICONS.duplicate, duplicate), button('remove', ICONS.remove, () => remove(selection)));

  // --- cambios ---
  const choose = (items: Iterable<T>) => {
    selection.clear();
    for (const item of items) selection.add(item);
  };
  const places = (items: Iterable<T> = selection) => new Map([...items].map((item) => [item, model.read(item)]));
  const itemAt = (step: number, row: number) => model.items().findLast((item) => {
    const p = model.read(item);
    return p.row === row && step >= p.start && step < p.start + p.length;
  });

  function remove(items: Iterable<T>): void {
    const gone = new Set(items);
    if (gone.size === 0) return;
    model.remove(gone);
    model.changed();
  }

  /** Mueve desde donde estaban al empezar, sin deformar el grupo contra los bordes. */
  function shift(from: Map<T, Place>, steps: number, rows: number): void {
    const all = [...from.values()];
    const by = Math.max(-Math.min(...all.map((p) => p.start)), Math.min(o.end - Math.max(...all.map((p) => p.start + p.length)), steps));
    const down = Math.max(-Math.min(...all.map((p) => p.row)), Math.min(o.rows - 1 - Math.max(...all.map((p) => p.row)), rows));
    let changed = false;
    for (const [item, p] of from) {
      const now = model.read(item);
      if (now.start === p.start + by && now.row === p.row + down) continue;
      model.set(item, { start: p.start + by, row: p.row + down });
      changed = true;
    }
    if (changed) model.changed();
  }

  function stretch(from: Map<T, Place>, to: (length: number) => number): void {
    let changed = false;
    for (const [item, p] of from) {
      const length = Math.max(o.minLength, Math.min(o.end - p.start, to(p.length)));
      if (length === model.read(item).length) continue;
      model.set(item, { length });
      changed = true;
    }
    if (changed) model.changed();
  }

  function resize(to: (length: number) => number): void {
    stretch(places(), to);
    if (anchor) o.picked?.(anchor);
  }

  function insert(items: T[]): void {
    const added = model.add(items.filter((item) => model.read(item).start < o.end));
    choose(added);
    anchor = added.at(-1);
    model.changed();
  }

  /** Pone una copia justo detrás, en la rejilla. */
  function duplicate(): void {
    const all = [...places().values()];
    if (all.length === 0) return;
    const start = Math.min(...all.map((p) => p.start));
    const span = Math.max(...all.map((p) => p.start + p.length)) - start;
    const by = Math.ceil(span / unit(start) - 1e-9) * unit(start);
    insert([...selection].map((item) => {
      const copy = model.clone(item);
      model.set(copy, { start: model.read(copy).start + by });
      return copy;
    }));
  }

  /** Pega detrás de lo copiado, en compases enteros; varias veces seguidas, una copia tras otra. */
  function paste(): void {
    const { clipboard } = o;
    if (clipboard.items.length === 0) return;
    const all = clipboard.items.map((item) => model.read(item));
    const [first] = barAt(Math.min(...all.map((p) => p.start)));
    const [, end] = barAt(Math.max(...all.map((p) => p.start + p.length)) - 1e-6);
    for (const item of clipboard.items) model.set(item, { start: model.read(item).start + end - first });
    insert(clipboard.items.map((item) => model.clone(item)));
  }

  // --- un puntero ---
  let drag: Drag<T> | undefined;
  let owner: number | undefined;
  let stopHold = () => {};

  const erase = (e: PointerEvent) => {
    const { step, row } = at(e);
    const hit = itemAt(step, row);
    if (hit) remove([hit]);
  };
  const atEdge = (item: T, step: number) => {
    const p = model.read(item);
    return (p.start + p.length - step) * view.px <= o.edge;
  };
  /** Elige el que se ha cogido, salvo que ya estuviera en el grupo. */
  const pick = (item: T) => {
    if (!selection.has(item)) {
      if (!many) selection.clear();
      selection.add(item);
    }
    anchor = item;
    o.picked?.(item);
  };

  function begin(e: PointerEvent, hit: T | undefined): void {
    const { step, row } = at(e);
    if (!hit && (e.ctrlKey || many)) {
      if (!many) selection.clear();
      drag = { kind: 'frame', step, row, base: new Set(selection) };
      return o.refresh();
    }
    if (!hit) {
      const start = grid(step, Math.floor);
      const item = model.create(start, row);
      if (!item) return;
      // Con el dedo queda elegido, para poder estirarlo enseguida.
      choose(touching ? [item] : []);
      anchor = item;
      const from = places([item]);
      drag = o.repeat ? { kind: 'paint', start, row, length: model.read(item).length } : { kind: 'move', item, from, step, row };
      model.changed();
      return o.moving?.(item, e);
    }
    pick(hit);
    if (!touching && atEdge(hit, step)) {
      const p = model.read(hit);
      drag = { kind: 'resize', item: hit, from: places(), grab: Math.min(0, step - p.start - p.length) };
    } else {
      // Con Mayús se arrastran los originales y queda una copia en su sitio.
      if (e.shiftKey) {
        model.add([...selection].map((item) => model.clone(item)));
        model.changed();
      }
      drag = { kind: 'move', item: hit, from: places(), step, row };
      o.moving?.(hit, e);
    }
    o.refresh();
  }

  function follow(e: PointerEvent): void {
    const { step, row } = at(e);
    if (drag?.kind === 'wait') {
      const { down, hit } = drag;
      const [x, y] = [e.clientX - down.clientX, e.clientY - down.clientY];
      const away = Math.hypot(x, y);
      if (away <= SLACK) return;
      if (drag.edge) {
        const p = model.read(drag.edge);
        drag = { kind: 'resize', item: drag.edge, from: places(), grab: at(down).step - p.start - p.length };
      }
      // Con el dedo, moverse por la rejilla no puede cambiar nada: solo se mueve lo que ya estaba elegido.
      else if (touching && !many && !(hit && selection.has(hit))) {
        // Desde donde deja de ser un toque: ni da un salto, ni pierde un arranque brusco.
        drag = { kind: 'pan', x: down.clientX + (x / away) * SLACK, y: down.clientY + (y / away) * SLACK };
      } else begin(down, hit);
    }
    if (!drag) return;
    if (drag.kind === 'pan') {
      fling.move(drag.x - e.clientX, drag.y - e.clientY, e.timeStamp);
      Object.assign(drag, { x: e.clientX, y: e.clientY });
      return;
    }
    if (drag.kind === 'erase') {
      erase(e);
    } else if (drag.kind === 'move') {
      const was = drag.from.get(drag.item)!;
      // Sin moverse a otro sitio de la rejilla, conserva su posición exacta.
      const size = unit(was.start);
      const by = Math.round((step - drag.step) / size) * size;
      const to = by === 0 ? was.start : grid(was.start + by, Math.round);
      shift(drag.from, to - was.start, row - drag.row);
      o.moving?.(drag.item, e);
    } else if (drag.kind === 'resize') {
      const was = drag.from.get(drag.item)!;
      const by = Math.max(unit(was.start), grid(step - drag.grab, Math.round) - was.start) - was.length;
      stretch(drag.from, (length) => length + by);
      o.picked?.(drag.item);
    } else if (drag.kind === 'paint') {
      // Uno detrás de otro, también los que el puntero se haya saltado.
      const { length, row: lane } = drag;
      let added = false;
      for (let start = drag.start; start <= step; start += length) {
        const busy = model.items().some((item) => {
          const p = model.read(item);
          return p.row === lane && p.start < start + length && p.start + p.length > start;
        });
        added = (!busy && model.create(start, lane) !== undefined) || added;
      }
      if (added) model.changed();
    } else if (drag.kind === 'frame') {
      const [x, y] = [Math.min(step, drag.step), Math.min(row, drag.row)];
      const [w, h] = [Math.abs(step - drag.step), Math.abs(row - drag.row) + 1];
      frame.hidden = false;
      frame.style.cssText = `--start:${x};--length:${w};--track:${y};--rows:${h}`;
      choose(drag.base);
      for (const item of model.items()) {
        const p = model.read(item);
        if (p.start < x + w && p.start + p.length > x && p.row >= y && p.row < y + h) selection.add(item);
      }
      o.refresh();
    }
  }

  /** Un toque, o un clic en el modo de elegir varias. */
  function toggle(item: T): void {
    if (many && selection.has(item)) {
      selection.delete(item);
    } else {
      if (!many) selection.clear();
      selection.add(item);
      anchor = item;
      o.picked?.(item);
    }
    o.refresh();
  }

  function finish(time: number): void {
    stopHold();
    drag = undefined;
    owner = undefined;
    frame.hidden = true;
    o.released?.(time);
  }

  // --- dos dedos ---
  const fingers = new Map<number, { x: number; y: number }>();
  let pinch: { width: number; x: number; y: number; px: number } | undefined;
  /** Tras usar dos dedos, el que quede no dibuja nada hasta levantarlos todos. */
  let spent = false;
  const measure = () => {
    const [a, b] = [...fingers.values()];
    return { width: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  function startPinch(time: number): void {
    // Lo que hubiera empezado el primer dedo se deshace.
    if (drag?.kind === 'move' || drag?.kind === 'resize') {
      for (const [item, p] of drag.from) model.set(item, p);
      model.changed();
    }
    finish(time);
    pinch = { ...measure(), px: view.px };
    spent = true;
  }
  let pinchFrame = 0;
  function movePinch(): void {
    pinchFrame = 0;
    if (!pinch) return;
    const now = measure();
    const { x, y, width, px } = pinch;
    scroll.scrollLeft -= now.x - x;
    scroll.scrollTop -= now.y - y;
    Object.assign(pinch, { x: now.x, y: now.y });
    // Muy juntos, un temblor sería un zoom enorme.
    if (width > 24) timeline.zoomTo(px * (now.width / width), now.x);
  }

  lanes.oncontextmenu = (e) => e.preventDefault();
  // Si no, el navegador toma un arrastre brusco por un lanzamiento y se come el toque siguiente, p. ej. en la barra.
  lanes.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
  // Tocar cualquier parte para lo que siga moviéndose.
  scroll.addEventListener('pointerdown', () => { fling.stop(); });
  lanes.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    const flying = fling.stop();
    if (touching !== (e.pointerType !== 'mouse')) {
      touching = !touching;
      o.refresh();
    }
    if (e.pointerType === 'touch') {
      // El toque que lo para no hace nada más.
      if (fingers.size === 0) spent = flying;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      lanes.setPointerCapture(e.pointerId);
      if (fingers.size === 2) return startPinch(e.timeStamp);
      if (spent) return;
    }
    if (owner !== undefined) return;
    lanes.setPointerCapture(e.pointerId);
    owner = e.pointerId;
    if (e.button === 2) {
      drag = { kind: 'erase' };
      return erase(e);
    }
    const { step, row } = at(e);
    if (e.target instanceof Node && grip.contains(e.target) && anchor) {
      // Un toque en el tirador es un toque en lo que tapa, que es donde va el siguiente.
      drag = { kind: 'wait', down: e, hit: itemAt(step, row), edge: anchor };
      return;
    }
    const hit = isMod(e) ? undefined : itemAt(step, row);
    if (!touching && o.press?.(hit, step, row)) return;
    if (!touching) {
      if (hit && many) drag = { kind: 'wait', down: e, hit };
      else begin(e, hit);
      return;
    }
    drag = { kind: 'wait', down: e, hit };
    if (hit) {
      // Al ir a desplazar no tiene que sonar: si no está elegida, suena con el toque.
      if (selection.has(hit)) o.moving?.(hit, e);
      stopHold = onLongPress(e, () => {
        drag = { kind: 'erase' };
        o.released?.(performance.now());
        remove([hit]);
      });
    }
  };
  lanes.onpointermove = (e) => {
    const finger = fingers.get(e.pointerId);
    if (finger) Object.assign(finger, { x: e.clientX, y: e.clientY });
    if (pinch) {
      // Cada dedo avisa por su lado: una vez por fotograma, con los dos ya en su sitio.
      if (finger) pinchFrame ||= requestAnimationFrame(movePinch);
    } else if (owner === e.pointerId) {
      follow(e);
    } else if (owner === undefined && e.pointerType === 'mouse') {
      const { step, row } = at(e);
      const hit = itemAt(step, row);
      lanes.style.cursor = o.cursor?.() ?? (hit ? (atEdge(hit, step) ? 'ew-resize' : 'move') : '');
      o.hover?.(step, row);
    }
  };
  lanes.onpointerup = (e) => {
    if (owner !== e.pointerId) return;
    if (drag?.kind === 'pan') fling.release(e.timeStamp);
    if (drag?.kind !== 'wait') return;
    const { down, hit } = drag;
    const { step, row } = at(down);
    if (o.press?.(hit, step, row)) return;
    if (hit) {
      if (touching && !selection.has(hit)) o.moving?.(hit, down);
      toggle(hit);
    } else begin(down, undefined);
  };
  lanes.onlostpointercapture = (e) => {
    fingers.delete(e.pointerId);
    if (fingers.size < 2) pinch = undefined;
    if (owner === e.pointerId) finish(e.timeStamp);
  };

  function chooseAll(): void {
    lanes.focus({ preventScroll: true });
    choose(model.items());
    o.refresh();
  }
  const barsOf = o.bars ?? ((until: number) => barsUntil([], until));
  /** Dice dónde está el cursor y qué hay ahí; si acaba de cambiar lo elegido, lo dice de eso. */
  function speak(changed: boolean): void {
    const one = changed ? [...selection].at(-1) : spot && itemAt(spot.step, spot.row);
    const at = one ? model.read(one) : spot && { start: spot.step, row: spot.row, length: 0 };
    if (!at) return;
    const bar = barsOf(at.start + 1).findLast((b) => b.step <= at.start) ?? { step: 0, bar: 1 };
    const place = t('say.place', { what: o.spoken.row(at.row), bar: bar.bar, step: Math.round((at.start - bar.step + 1) * 100) / 100 });
    say(one ? `${place}: ${o.spoken.item(one)}, ${t('say.length', { n: Math.round(at.length * 100) / 100 })}${selection.has(one) ? `, ${t('say.chosen')}` : ''}` : place);
  }
  function onkeydown(e: KeyboardEvent): void {
    const count = selection.size;
    onKey(e);
    if (!e.defaultPrevented) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (count > 0) say(t('say.removed'));
    } else speak(e.shiftKey || e.altKey || isMod(e));
  }
  function onKey(e: KeyboardEvent): void {
    const down = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (onCursorKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      remove(selection);
    } else if (down && (e.shiftKey || (isMod(e) && o.jump)) && selection.size > 0) {
      shift(places(), 0, isMod(e) ? down * o.jump! : down);
    } else if (isMod(e) && letterOf(e) === 'a') {
      chooseAll();
    } else if (isMod(e) && 'cx'.includes(letterOf(e) || ' ')) {
      if (selection.size > 0) o.clipboard.items = [...selection].map((item) => model.clone(item));
      if (letterOf(e) === 'x') remove(selection);
    } else if (isMod(e) && letterOf(e) === 'v') {
      paste();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  /** El dibujo de cada elemento, y con qué se hizo. */
  let drawn = new Map<T, { el: HTMLElement; key: string | undefined; at: string }>();
  function draw(): void {
    const items = model.items();
    for (const item of selection) if (!items.includes(item)) selection.delete(item);
    if (!anchor || !selection.has(anchor)) anchor = [...selection].at(-1);
    // Con cientos de clips, rehacerlos todos en cada paso de un arrastre no cabe en un fotograma.
    const now: typeof drawn = new Map();
    for (const item of items) {
      const key = model.key?.(item);
      const { start, length, row } = model.read(item);
      const at = `--start:${start};--length:${length};--track:${row}`;
      let made = drawn.get(item);
      if (!made || key === undefined || made.key !== key) made = { el: model.draw(item), key, at: '' };
      if (made.at !== at) {
        made.at = at;
        for (const [name, value] of Object.entries({ start, length, track: row })) made.el.style.setProperty(`--${name}`, String(value));
      }
      made.el.classList.toggle('chosen', selection.has(item));
      now.set(item, made);
    }
    for (const [item, { el }] of drawn) if (now.get(item)?.el !== el) el.remove();
    drawn = now;
    // En su orden, moviendo solo lo que no esté en su sitio.
    let next = layer.firstElementChild;
    for (const { el } of now.values()) {
      if (el === next) next = next.nextElementSibling;
      else layer.insertBefore(el, next);
    }
    const active = touching && anchor !== undefined;
    grip.hidden = !active;
    if (bar.hidden === active) bar.hidden = !active;
    if (!active) return;
    const { start, length, row } = model.read(anchor!);
    grip.style.cssText = `--start:${start};--length:${length};--track:${row}`;
    for (const p of presets) p.b.setAttribute('aria-pressed', String([...selection].every((item) => model.read(item).length === p.length)));
  }

  return { ...timeline, setPosition, shown: (item) => drawn.get(item)?.el, selection, bar, tools, draw, onkeydown, chooseAll };
}
