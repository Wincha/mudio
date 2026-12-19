import type { Channel } from '../core/channel.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEPS, type PatternNote } from '../core/notes.ts';
import { t } from '../i18n/index.ts';
import { onLongPress } from './long-press.ts';
import { paintBar, VALUES, valueAt, VELOCITY } from './note-values.ts';
import { noteName } from './piano.ts';
import { createSelect } from './select.ts';
import { createTimeline, type View } from './timeline.ts';

const ROWS = 128;
const ROW = 16;
// Píxeles del borde derecho de una nota que sirven para cambiar su duración.
const EDGE = 6;
// Lo más corto que puede durar una nota, en pasos: un «tick».
const TICK = 1 / 24;

const view: View & { centred: boolean } = { px: 16, snap: 1, left: 0, top: 0, centred: false };
/** La próxima nota sale como la última que se tocó. */
const last = { length: 4, velocity: DEFAULT_VELOCITY, pan: 0 };
let clipboard: PatternNote[] = [];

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
export function createPianoRoll(start: Channel, hint: (text: string) => void): PianoRoll {
  const el = document.createElement('div');
  el.className = 'roll';
  const tools = document.createElement('div');
  tools.className = 'timeline-tools';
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
  const selection = new Set<PatternNote>();
  const { scroll, heads, lanes, playhead, snap, setBars, setPosition, at, grid } = createTimeline(view, {
    rows: ROWS, rowHeight: ROW, zooms: [2, 4, 8, 16, 32, 64],
    snaps: [
      { value: 16, label: 'snap.bar' }, { value: 4, label: 'snap.beat' }, { value: 1, label: 'snap.step' },
      ...[2, 3, 4].map((n) => ({ value: 1 / n, label: 'snap.fraction' as const, args: { n: `1/${n}` } })),
      { value: TICK, label: 'snap.free' },
    ],
    onZoom: () => refresh(),
  });
  tools.append(snap);
  el.append(tools, scroll, values);
  lanes.tabIndex = 0;

  // Filas más oscuras para las teclas negras; el dibujo se repite cada octava.
  const stripes = Array.from({ length: 12 }, (_, i) => {
    const color = isBlack(ROWS - 1 - i) ? '#2a3840' : '#34454f';
    return `${color} ${i * ROW}px ${(i + 1) * ROW - 1}px, #1f2a30 ${(i + 1) * ROW - 1}px ${(i + 1) * ROW}px`;
  });
  lanes.style.setProperty('--stripes', `repeating-linear-gradient(${stripes.join(',')})`);

  // --- teclado ---
  let sounding: number | undefined;
  const silence = (e: PointerEvent) => {
    if (sounding === undefined) return;
    channel.noteOff(sounding, e.timeStamp);
    sounding = undefined;
  };
  const sound = (e: PointerEvent, note: number) => {
    if (sounding === note) return;
    silence(e);
    channel.noteOn(note, { pressedAt: e.timeStamp });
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
  heads.onlostpointercapture = silence;

  // --- notas ---
  function refresh(): void {
    for (const n of selection) if (!channel.notes.includes(n)) selection.delete(n);
    setBars(Math.min(MAX_STEPS / STEPS, Math.max(16, channel.length / STEPS + 4)));
    lanes.replaceChildren(...channel.notes.map((n) => {
      const note = document.createElement('div');
      note.className = 'note';
      note.classList.toggle('step-note', n.length === 0);
      note.classList.toggle('chosen', selection.has(n));
      Object.assign(note.dataset, { start: n.start, length: n.length, note: n.note });
      note.style.cssText = `--start:${n.start};--length:${shownLength(n)};--track:${ROWS - 1 - n.note};--strength:${n.velocity}`;
      note.textContent = noteName(n.note);
      return note;
    }), playhead, frame);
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

  /** Recuadro de selección. */
  const frame = document.createElement('div');
  frame.className = 'frame';
  frame.hidden = true;

  const noteAt = (step: number, row: number) => channel.notes.findLast((n) =>
    n.note === ROWS - 1 - row && step >= n.start && step < n.start + shownLength(n));
  const remove = (gone: (n: PatternNote) => boolean) => {
    const left = channel.notes.filter((n) => !gone(n));
    if (left.length === channel.notes.length) return;
    channel.notes.splice(0, Infinity, ...left);
    channel.edited();
  };
  /** Mueve la selección desde donde estaba al empezar, sin deformarla contra los bordes. */
  const shift = (origins: Map<PatternNote, PatternNote>, steps: number, pitch: number) => {
    const all = [...origins.values()];
    const by = Math.max(-Math.min(...all.map((n) => n.start)),
      Math.min(MAX_STEPS - Math.max(...all.map((n) => n.start + shownLength(n))), steps));
    const up = Math.max(-Math.min(...all.map((n) => n.note)), Math.min(127 - Math.max(...all.map((n) => n.note)), pitch));
    let changed = false;
    for (const [n, from] of origins) {
      changed ||= n.start !== from.start + by || n.note !== from.note + up;
      n.start = from.start + by;
      n.note = from.note + up;
    }
    if (changed) channel.edited();
  };
  const origins = () => new Map([...selection].map((n) => [n, { ...n }]));

  type Drag =
    | { kind: 'move'; note: PatternNote; from: Map<PatternNote, PatternNote>; step: number; row: number }
    | { kind: 'resize'; note: PatternNote; from: Map<PatternNote, PatternNote> }
    | { kind: 'frame'; step: number; row: number }
    | { kind: 'erase' };
  let drag: Drag | undefined;
  const erase = (e: PointerEvent) => {
    const { step, row } = at(e);
    const hit = noteAt(step, row);
    if (hit) remove((n) => n === hit);
  };
  const remember = (n: PatternNote) => {
    last.velocity = n.velocity;
    last.pan = n.pan;
    if (n.length > 0) last.length = n.length;
  };

  lanes.oncontextmenu = (e) => e.preventDefault();
  lanes.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    lanes.setPointerCapture(e.pointerId);
    if (e.button === 2) {
      drag = { kind: 'erase' };
      return erase(e);
    }
    const { step, row } = at(e);
    if (e.ctrlKey) {
      drag = { kind: 'frame', step, row };
      selection.clear();
      return refresh();
    }
    let note = noteAt(step, row);
    if (!note) {
      note = { start: grid(step, Math.floor), note: ROWS - 1 - row, fine: 0, ...last };
      if (note.start >= MAX_STEPS) return;
      selection.clear();
      channel.notes.push(note);
      channel.edited();
      drag = { kind: 'move', note, from: new Map([[note, { ...note }]]), step, row };
      return sound(e, note.note);
    }
    const held = note;
    onLongPress(e, () => {
      drag = { kind: 'erase' };
      silence(e);
      remove((n) => n === held);
    });
    remember(note);
    if (!selection.has(note)) {
      selection.clear();
      selection.add(note);
    }
    if ((note.start + shownLength(note) - step) * view.px <= EDGE) {
      drag = { kind: 'resize', note, from: origins() };
    } else {
      // Con Mayús se arrastra una copia.
      if (e.shiftKey) {
        channel.notes.push(...[...selection].map((n) => ({ ...n })));
        channel.edited();
      }
      drag = { kind: 'move', note, from: origins(), step, row };
      sound(e, note.note);
    }
    refresh();
  };
  lanes.onpointermove = (e) => {
    const { step, row } = at(e);
    if (!drag) {
      const n = noteAt(step, row);
      lanes.style.cursor = n ? ((n.start + shownLength(n) - step) * view.px <= EDGE ? 'ew-resize' : 'move') : '';
      hint(t('roll.notes', { note: noteName(ROWS - 1 - row) }));
    } else if (drag.kind === 'erase') {
      erase(e);
    } else if (drag.kind === 'move') {
      const was = drag.from.get(drag.note)!;
      // Sin moverse a otro sitio de la rejilla, la nota conserva su posición exacta.
      const by = Math.round((step - drag.step) / view.snap) * view.snap;
      const to = by === 0 ? was.start : Math.round((was.start + by) / view.snap) * view.snap;
      shift(drag.from, to - was.start, drag.row - row);
      sound(e, drag.note.note);
    } else if (drag.kind === 'resize') {
      const was = drag.from.get(drag.note)!;
      const by = Math.max(view.snap, grid(step, Math.round) - was.start) - shownLength(was);
      let changed = false;
      for (const [n, from] of drag.from) {
        const length = Math.max(TICK, Math.min(MAX_STEPS - from.start, shownLength(from) + by));
        // Un paso que no se ha llegado a alargar sigue siendo un paso.
        const next = length === shownLength(from) ? from.length : length;
        changed ||= next !== n.length;
        n.length = next;
      }
      remember(drag.note);
      if (changed) channel.edited();
    } else {
      const [x, y] = [Math.min(step, drag.step), Math.min(row, drag.row)];
      const [w, h] = [Math.abs(step - drag.step), Math.abs(row - drag.row) + 1];
      frame.hidden = false;
      frame.style.cssText = `--start:${x};--length:${w};--track:${y};height:${h * ROW}px`;
      selection.clear();
      for (const n of channel.notes) {
        const r = ROWS - 1 - n.note;
        if (n.start < x + w && n.start + shownLength(n) > x && r >= y && r < y + h) selection.add(n);
      }
      refresh();
    }
  };
  lanes.onlostpointercapture = (e) => {
    drag = undefined;
    frame.hidden = true;
    silence(e);
  };
  lanes.onpointerleave = () => hint('');

  el.onkeydown = (e) => {
    const up = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') {
      remove((n) => selection.has(n));
    } else if (up && (e.shiftKey || e.ctrlKey) && selection.size > 0) {
      shift(origins(), 0, e.ctrlKey ? up * 12 : up);
    } else if (e.ctrlKey && e.code === 'KeyA') {
      for (const n of channel.notes) selection.add(n);
      refresh();
    } else if (e.ctrlKey && (e.code === 'KeyC' || e.code === 'KeyX')) {
      if (selection.size > 0) clipboard = [...selection].map((n) => ({ ...n }));
      if (e.code === 'KeyX') remove((n) => selection.has(n));
    } else if (e.ctrlKey && e.code === 'KeyV') {
      paste();
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  /** Pega detrás de lo copiado, en compases enteros; varias veces seguidas, una copia tras otra. */
  function paste(): void {
    if (clipboard.length === 0) return;
    const from = Math.floor(Math.min(...clipboard.map((n) => n.start)) / STEPS);
    const to = Math.ceil(Math.max(...clipboard.map((n) => n.start + shownLength(n))) / STEPS - 1e-9);
    clipboard = clipboard.map((n) => ({ ...n, start: n.start + (to - from) * STEPS }));
    const added = clipboard.filter((n) => n.start < MAX_STEPS).map((n) => ({ ...n }));
    selection.clear();
    for (const n of added) selection.add(n);
    channel.notes.push(...added);
    channel.edited();
  }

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
    requestAnimationFrame(() => { scroll.scrollTop = (ROWS - 0.5 - middle) * ROW - scroll.clientHeight / 2; });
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
