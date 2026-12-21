import type { Channel } from '../core/channel.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEPS, type PatternNote } from '../core/notes.ts';
import { t } from '../i18n/index.ts';
import { createGridEditor } from './grid-editor.ts';
import { paintBar, VALUES, valueAt, VELOCITY } from './note-values.ts';
import { noteName } from './piano.ts';
import { createSelect } from './select.ts';
import type { View } from './timeline.ts';

const ROWS = 128;
// Lo más corto que puede durar una nota, en pasos: un «tick».
const TICK = 1 / 24;

const view: View & { centred: boolean } = { px: 16, snap: 1, left: 0, top: 0, centred: false };
/** La próxima nota sale como la última que se tocó. */
const last = { length: 4, velocity: DEFAULT_VELOCITY, pan: 0 };
const clipboard: { items: PatternNote[] } = { items: [] };

export interface PianoRoll {
  el: HTMLElement;
  show(channel: Channel): void;
  /** Sin valor, no hay nada sonando que seguir. */
  setPosition(step: number | undefined): void;
  destroy(): void;
}

const isBlack = (note: number) => noteName(note).includes('#');
/** Un paso del rack no dura nada, pero se dibuja y se coge como si durara un paso. */
const shownLength = (n: PatternNote) => n.length || 1;

/** Piano roll, sobre las notas del canal en el patrón elegido. */
export function createPianoRoll(start: Channel, hint: (text: string) => void, ...extra: HTMLElement[]): PianoRoll {
  const el = document.createElement('div');
  el.className = 'roll';
  const values = document.createElement('div');
  values.className = 'values';
  const valuesArea = document.createElement('div');
  valuesArea.className = 'values-area';
  const stems = document.createElement('div');
  stems.className = 'stems';
  valuesArea.append(stems);

  let channel = start;
  let stop = () => {};
  let value = VELOCITY;
  const picker = createSelect('roll.lane', VALUES.slice(1).map((v) => ({ value: v, label: v.label })), () => value, (v) => {
    value = v;
    refresh();
  });
  values.append(picker.el, valuesArea);
  const { scroll, heads, lanes, playhead, tools, bar, selection, draw, setBars, setPosition, onkeydown } = createGridEditor<PatternNote>(view, {
    rows: ROWS, rowHeight: { mouse: 16, touch: 28 }, zooms: [2, 4, 8, 16, 32, 64],
    snaps: [
      { value: 16, label: 'snap.bar' }, { value: 4, label: 'snap.beat' }, { value: 1, label: 'snap.step' },
      ...[2, 3, 4].map((n) => ({ value: 1 / n, label: 'snap.fraction' as const, args: { n: `1/${n}` } })),
      { value: TICK, label: 'snap.free' },
    ],
    edge: 6, minLength: TICK, end: MAX_STEPS, lengths: { label: 'length.steps', unit: 1 }, jump: 12, clipboard,
    model: {
      items: () => channel.notes,
      read: (n) => ({ start: n.start, length: shownLength(n), row: ROWS - 1 - n.note }),
      set(n, { start, length, row }) {
        if (start !== undefined) n.start = start;
        // Un paso que no se ha llegado a alargar sigue siendo un paso.
        if (length !== undefined && length !== shownLength(n)) n.length = length;
        if (row !== undefined) n.note = ROWS - 1 - row;
      },
      clone: (n) => ({ ...n }),
      add(notes) {
        channel.notes.push(...notes);
        return notes;
      },
      remove(gone) { channel.notes.splice(0, Infinity, ...channel.notes.filter((n) => !gone.has(n))); },
      create(start, row) {
        if (start >= MAX_STEPS) return undefined;
        const note = { start, note: ROWS - 1 - row, fine: 0, ...last };
        channel.notes.push(note);
        return note;
      },
      changed: () => channel.edited(),
      draw(n) {
        const note = document.createElement('div');
        note.className = 'note';
        note.classList.toggle('step-note', n.length === 0);
        Object.assign(note.dataset, { start: n.start, length: n.length, note: n.note });
        note.style.setProperty('--strength', String(n.velocity));
        note.textContent = noteName(n.note);
        return note;
      },
    },
    refresh: () => refresh(),
    hover: (_, row) => hint(t('roll.notes', { note: noteName(ROWS - 1 - row) })),
    picked(n) {
      last.velocity = n.velocity;
      last.pan = n.pan;
      if (n.length > 0) last.length = n.length;
    },
    moving: (n, e) => sound(e, n.note, true),
    released: (time) => silence(time),
  });
  tools.append(...extra);
  el.append(tools, scroll, values, bar);
  el.onkeydown = onkeydown;

  // Filas más oscuras para las teclas negras; el dibujo se repite cada octava.
  const stripes = Array.from({ length: 12 }, (_, i) => {
    const color = isBlack(ROWS - 1 - i) ? 'var(--lane-alt)' : 'var(--lane)';
    const at = (rows: number, px = 0) => `calc(var(--row) * ${rows}px - ${px}px)`;
    return `${color} ${at(i)} ${at(i + 1, 1)}, color-mix(in srgb, var(--line) 60%, #0000) ${at(i + 1, 1)} ${at(i + 1)}`;
  });
  lanes.style.setProperty('--stripes', `repeating-linear-gradient(${stripes.join(',')})`);

  // --- teclado ---
  let sounding: number | undefined;
  const silence = (time: number) => {
    if (sounding === undefined) return;
    channel.noteOff(sounding, time);
    sounding = undefined;
  };
  const sound = (e: PointerEvent, note: number, preview = false) => {
    if (sounding === note) return;
    silence(e.timeStamp);
    channel.noteOn(note, { pressedAt: e.timeStamp, preview });
    sounding = note;
  };
  for (let note = ROWS - 1; note >= 0; note--) {
    const key = document.createElement('div');
    key.className = isBlack(note) ? 'piano-key black' : 'piano-key';
    key.dataset.note = String(note);
    if (note % 12 === 0) key.textContent = noteName(note);
    heads.append(key);
  }
  const playKey = (e: PointerEvent) => {
    const key = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('.piano-key');
    if (key) sound(e, Number(key.dataset.note));
  };
  heads.onpointerdown = (e) => {
    if (e.button !== 0) return;
    heads.setPointerCapture(e.pointerId);
    playKey(e);
  };
  heads.onpointermove = (e) => { if (heads.hasPointerCapture(e.pointerId)) playKey(e); };
  heads.onlostpointercapture = (e) => silence(e.timeStamp);

  // --- notas ---
  function refresh(): void {
    setBars(Math.min(MAX_STEPS / STEPS, Math.max(16, channel.length / STEPS + 4)));
    draw();
    stems.replaceChildren(...channel.notes.map((n) => {
      const stem = document.createElement('div');
      stem.className = 'stem';
      stem.classList.toggle('chosen', selection.has(n));
      stem.dataset.value = String(value.get(n));
      stem.style.left = `${n.start * view.px}px`;
      paintBar(stem, value, value.get(n));
      return stem;
    }));
    follow();
  }
  // El carril de abajo no se desplaza solo: sigue a la rejilla.
  const follow = () => { stems.style.transform = `translateX(${-scroll.scrollLeft}px)`; };
  scroll.addEventListener('scroll', follow);

  lanes.onpointerleave = () => hint('');

  // --- carril de valores ---
  let lastX: number | undefined;
  const stroke = (e: PointerEvent) => {
    const box = valuesArea.getBoundingClientRect();
    const x = e.clientX - box.left + scroll.scrollLeft;
    const [a, b] = [Math.min(x, lastX ?? x) - 6, Math.max(x, lastX ?? x) + 6];
    lastX = x;
    const to = e.buttons & 2 ? value.reset : valueAt(value, (box.bottom - e.clientY) / box.height);
    const hit = channel.notes.filter((n) => n.start * view.px >= a && n.start * view.px <= b);
    // De un acorde, solo las notas elegidas, si hay alguna.
    const chosen = hit.filter((n) => selection.has(n));
    if (hit.length === 0) return;
    for (const n of chosen.length > 0 ? chosen : hit) value.set(n, to);
    hint(`${t(value.label)}: ${value.format(to)}`);
    channel.edited();
  };
  valuesArea.oncontextmenu = (e) => e.preventDefault();
  valuesArea.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    valuesArea.setPointerCapture(e.pointerId);
    lastX = undefined;
    stroke(e);
  };
  valuesArea.onpointermove = (e) => { if (valuesArea.hasPointerCapture(e.pointerId)) stroke(e); };
  valuesArea.onpointerleave = () => hint('');

  function show(next: Channel): void {
    stop();
    channel = next;
    selection.clear();
    stop = channel.onChange(refresh);
    refresh();
  }
  show(start);
  if (!view.centred) {
    view.centred = true;
    const notes = channel.notes.map((n) => n.note);
    const middle = notes.length > 0 ? (Math.min(...notes) + Math.max(...notes)) / 2 : 60;
    requestAnimationFrame(() => { scroll.scrollTop = (ROWS - 0.5 - middle) * (lanes.offsetHeight / ROWS) - scroll.clientHeight / 2; });
  }
  return {
    el, show,
    setPosition(step) {
      playhead.hidden = step === undefined;
      if (step !== undefined) setPosition(step);
    },
    destroy: () => stop(),
  };
}
