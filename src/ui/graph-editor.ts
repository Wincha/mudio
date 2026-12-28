import type { Channel } from '../core/channel.ts';
import { stepOf, STEPS } from '../core/notes.ts';
import { t, tag } from '../i18n/index.ts';
import { isCompact } from './layout.ts';
import { paintBar, VALUES, valueAt, VELOCITY, type NoteValue } from './note-values.ts';
import { isMod } from './keys.ts';

export interface GraphEditor {
  el: HTMLElement;
  /** Se pone bajo esa fila y edita su canal. */
  show(channel: Channel, row: HTMLElement): void;
  scrollTo(first: number): void;
  /** Cuántos pasos se ven. */
  setVisible(count: number): void;
  refresh(): void;
  destroy(): void;
}

/** Panel bajo la fila del canal, con una barra por paso. */
export function createGraphEditor(hint: (text: string) => void, start: number, count: number): GraphEditor {
  const el = document.createElement('div');
  el.className = 'graph';
  el.setAttribute('role', 'group');
  tag(el, 'label', 'graph');
  const area = document.createElement('div');
  area.className = 'graph-area';
  const tabs = document.createElement('div');
  tabs.className = 'graph-tabs';
  tabs.setAttribute('role', 'tablist');
  el.append(area, tabs);

  let channel: Channel | undefined;
  let row: HTMLElement | undefined;
  let stop = () => {};
  let first = start;
  let value = VELOCITY;

  const notesAt = (column: number) => channel?.notes.filter((n) => stepOf(n) === first + column) ?? [];
  const columns: { column: HTMLElement; bar: HTMLElement }[] = [];
  const createColumn = (i: number) => {
    const column = document.createElement('div');
    column.className = 'graph-column';
    const bar = column.appendChild(document.createElement('div'));
    column.onkeydown = (e) => {
      const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      const [note] = notesAt(i);
      if (!by || !note || isMod(e) || e.shiftKey) return;
      e.preventDefault();
      set(i, value.get(note) + by);
      channel!.edited();
    };
    area.append(column);
    return { column, bar };
  };
  const buttons = VALUES.map((v) => {
    const b = document.createElement('button');
    b.type = 'button';
    tag(b, 'text', v.label);
    b.setAttribute('role', 'tab');
    b.onclick = () => {
      value = v;
      refresh();
    };
    tabs.append(b);
    return b;
  });

  function set(column: number, to: number): void {
    const next = Math.min(value.max, Math.max(value.min, to));
    const notes = notesAt(column);
    for (const n of notes) value.set(n, next);
    if (notes.length > 0) hint(`${t('step', { n: first + column + 1 })}, ${t(value.label)}: ${value.format(next)}`);
  }

  function refresh(): void {
    if (row) {
      el.style.top = `${row.offsetTop + row.offsetHeight}px`;
      const cell = row.querySelector<HTMLElement>('.steps-cell')!;
      el.style.left = `${cell.offsetLeft}px`;
      el.style.width = `${cell.offsetWidth}px`;
      // Lo que sobresale por debajo de los canales: el rack le hace sitio, o su lista lo recortaría.
      const list = el.parentElement;
      const end = [...list?.querySelectorAll<HTMLElement>('.channel') ?? []].at(-1);
      if (end) list!.style.setProperty('--below', `${Math.max(0, el.offsetTop + el.offsetHeight - end.offsetTop - end.offsetHeight)}px`);
    }
    buttons.forEach((b, i) => b.setAttribute('aria-selected', String(VALUES[i] === value)));
    columns.forEach(({ column, bar }, i) => {
      const [note] = notesAt(i);
      column.classList.toggle('bar', i > 0 && (first + i) % STEPS === 0);
      bar.hidden = !note;
      if (!note) {
        // Sin nota no hay nada que ajustar: deja de ser un control.
        for (const a of ['role', 'tabindex', 'data-t-label', 'aria-label', 'aria-valuenow']) column.removeAttribute(a);
        return;
      }
      const now = value.get(note);
      column.setAttribute('role', 'slider');
      column.tabIndex = 0;
      tag(column, 'label', 'step', { n: first + i + 1 });
      column.setAttribute('aria-valuemin', String(value.min));
      column.setAttribute('aria-valuemax', String(value.max));
      column.setAttribute('aria-valuenow', String(now));
      column.setAttribute('aria-valuetext', value.format(now));
      paintBar(bar, value, now);
    });
  }

  // Punto anterior del trazo, para no saltarse columnas si el ratón va deprisa.
  let last: { column: number; to: number } | undefined;
  const stroke = (e: PointerEvent, of: NoteValue) => {
    const box = area.getBoundingClientRect();
    // Entre tiempos hay un hueco: cuenta como la columna anterior.
    const column = Math.max(0, columns.findLastIndex((c) => c.column.getBoundingClientRect().left <= e.clientX));
    const to = e.buttons & 2 ? of.reset : valueAt(of, (box.bottom - e.clientY) / box.height);
    const from = last ?? { column, to };
    const by = Math.sign(column - from.column);
    for (let c = from.column; c !== column; c += by) {
      set(c, Math.round(from.to + ((to - from.to) * (c - from.column)) / (column - from.column)));
    }
    set(column, to);
    last = { column, to };
    channel?.edited();
  };
  area.oncontextmenu = (e) => e.preventDefault();
  area.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    area.setPointerCapture(e.pointerId);
    last = undefined;
    stroke(e, value);
  };
  area.onpointermove = (e) => { if (area.hasPointerCapture(e.pointerId)) stroke(e, value); };
  area.onpointerenter = () => hint(t('graph.tip'));
  area.onpointerleave = () => hint('');

  const setVisible = (next: number) => {
    while (columns.length > next) columns.pop()!.column.remove();
    while (columns.length < next) columns.push(createColumn(columns.length));
    refresh();
  };
  setVisible(count);

  return {
    el, refresh, setVisible,
    show(next, nextRow) {
      stop();
      channel = next;
      row = nextRow;
      stop = channel.onChange(refresh);
      refresh();
      if (isCompact()) el.scrollIntoView({ block: 'nearest' });
    },
    scrollTo(next) {
      first = next;
      refresh();
    },
    destroy() {
      stop();
      el.remove();
    },
  };
}
