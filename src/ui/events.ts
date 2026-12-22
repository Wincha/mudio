import { paintLane, type Point } from '../core/automation.ts';
import type { Knobs } from '../core/knobs.ts';
import { STEPS } from '../core/notes.ts';
import type { Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';

export interface EventsHost {
  song: Song;
  knobs: Knobs;
  /** Nombre completo de un mando. */
  describe(id: string): string;
  hint(text: string): void;
  /** Un clip de automatización para ese mando. */
  clip(id: string): void;
}

export interface EventsView {
  el: HTMLElement;
  refresh(): void;
  setPosition(step: number | undefined): void;
}

/** Lo menos que ocupa en pantalla cada trozo que se dibuja, en píxeles. */
const FINEST = 5;

function div(className: string, ...children: Node[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

/** Los mandos que se mueven solos en el patrón o en la canción, cada uno con su dibujo, que se puede retocar. */
export function createEvents({ song, knobs, describe, hint, clip }: EventsHost): EventsView {
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'key';
  const asClip = document.createElement('button');
  asClip.type = 'button';
  asClip.className = 'key';
  asClip.onclick = () => { if (knobs.last) clip(knobs.last); };
  const none = div('dim');
  const list = div('event-list');
  const rows = new Map<string, { el: HTMLElement; refresh(): void }>();
  const lanes = () => song.editedLanes;

  add.onclick = () => {
    const { last } = knobs;
    if (!last || lanes().has(last)) return;
    lanes().set(last, [[0, knobs.valueOf(last) ?? 0]]);
    song.edited();
  };

  function row(id: string): { el: HTMLElement; refresh(): void } {
    const name = document.createElement('span');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'slot-remove';
    remove.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 2l8 8M10 2l-8 8"/></svg>';
    remove.onclick = () => {
      lanes().delete(id);
      song.edited();
    };
    const graph = div('event-graph');
    graph.innerHTML = '<svg preserveAspectRatio="none" viewBox="0 0 1 1"><path class="area"/><path class="line"/></svg>';
    const [area, line] = graph.querySelectorAll('path');
    graph.setAttribute('role', 'img');

    const place = (e: PointerEvent) => {
      const box = graph.getBoundingClientRect();
      let grid = 1;
      while (grid < STEPS * 4 && (box.width / song.length) * grid < FINEST) grid *= 2;
      const step = Math.min(song.length - grid, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * song.length / grid) * grid));
      return { grid, step, value: Math.min(1, Math.max(0, 1 - (e.clientY - box.top) / box.height)) };
    };
    let last: ReturnType<typeof place> | undefined;
    const paint = (e: PointerEvent) => {
      const now = place(e);
      const from = last ?? now;
      lanes().set(id, paintLane(lanes().get(id) ?? [], from.step, now.step, from.value, now.value, now.grid, song.length));
      last = now;
      hint(`${describe(id)}: ${Math.round(now.value * 100)} %`);
      song.edited();
    };
    graph.onpointerdown = (e) => {
      if (e.button !== 0) return;
      graph.setPointerCapture(e.pointerId);
      last = undefined;
      paint(e);
    };
    graph.onpointermove = (e) => { if (graph.hasPointerCapture(e.pointerId)) paint(e); };
    const refresh = () => {
      name.textContent = name.title = describe(id);
      for (const el of [remove, graph]) el.setAttribute('aria-label', t(el === remove ? 'events.remove' : 'events.draw', { name: name.textContent }));
      remove.title = t('events.remove', { name: name.textContent });
      const points = (lanes().get(id) ?? []).filter(([step]) => step < song.length);
      const d = pathOf(points, song.length, knobs.fixedOf(id) ?? 0);
      line.setAttribute('d', d);
      area.setAttribute('d', `${d}V1H0Z`);
      graph.style.setProperty('--bar', `${(STEPS / song.length) * 100}%`);
    };
    const el = div('event-row', div('event-name', name, remove), graph);
    return { el, refresh };
  }

  const refresh = () => {
    const ids = [...lanes().keys()];
    for (const [id, { el }] of rows) {
      if (ids.includes(id)) continue;
      el.remove();
      rows.delete(id);
    }
    for (const id of ids) {
      if (!rows.has(id)) {
        const made = row(id);
        rows.set(id, made);
        list.append(made.el);
      }
      rows.get(id)!.refresh();
    }
    tag(none, 'text', 'events.none');
    none.hidden = ids.length > 0;
    const { last } = knobs;
    add.disabled = !last || ids.includes(last);
    asClip.hidden = !last;
    if (last) asClip.textContent = t('curve.add', { name: describe(last) });
    add.textContent = last ? t('events.add', { name: describe(last) }) : t('events.touch');
  };
  refresh();
  return {
    el: div('events', add, asClip, none, list), refresh,
    setPosition(step) {
      list.classList.toggle('playing', step !== undefined);
      if (step !== undefined) list.style.setProperty('--at', `${(step / song.length) * 100}%`);
    },
  };
}

/** En escalones, como suena. Antes del primero, `base`. */
function pathOf(points: readonly Point[], length: number, base: number): string {
  const y = (value: number) => (1 - value).toFixed(4);
  let d = `M0 ${y(points[0]?.[0] === 0 ? points[0][1] : base)}`;
  for (const [step, value] of points) d += `H${(step / length).toFixed(5)}V${y(value)}`;
  return `${d}H1`;
}
