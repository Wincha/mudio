import type { Channel } from '../core/channel.ts';
import type { Bar } from '../core/markers.ts';
import { chordNotes, fitToChords, inChord, type ChordSpan } from '../core/chords.ts';
import { arpeggiate, chop, chord, CHORDS, duplicate, flam, flip, glue, legato, quantize, strum, unoverlap, type ChordName } from '../core/note-tools.ts';
import { openFeel } from './feel.ts';
import { SCALES, type ScaleId } from '../core/melody.ts';
import { fitToKey, inKey, isRoot, toKey, type SongKey } from '../core/song-key.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEPS, type PatternNote } from '../core/notes.ts';
import { t, tag } from '../i18n/index.ts';
import { createGridEditor, type Following } from './grid-editor.ts';
import { paintBar, VALUES, valueAt, VELOCITY } from './note-values.ts';
import { isBlackKey, labelled, noteName, rootNames } from '../core/note-name.ts';
import { noteAction } from './video.ts';
import { openMenu, type MenuGroup } from './popup.ts';
import { createSelect } from './select.ts';
import type { View } from './timeline.ts';
import { isMod, letterOf } from './keys.ts';

const ROWS = 128;
// Lo más corto que puede durar una nota, en pasos: un «tick».
const TICK = 1 / 24;

const view: View & { centred: boolean } = { px: 16, snap: 1, left: 0, top: 0, centred: false };
/** La próxima nota sale como la última que se tocó. */
const last: Pick<PatternNote, 'length' | 'velocity' | 'pan' | 'slide'> = { length: 4, velocity: DEFAULT_VELOCITY, pan: 0 };
const clipboard: { items: PatternNote[] } = { items: [] };

/** Lo que el piano roll necesita de la aplicación. */
export interface RollHost {
  hint(text: string): void;
  /** Todos los canales, con el color con que se ven. Las notas de los demás salen detrás. */
  channels(): readonly { channel: Channel; color: string }[];
  /** Si se enseñan las de los demás. Es del programa: se guarda en el entorno. */
  ghosts: { get(): boolean; set(on: boolean): void };
  /** Si sigue la reproducción. También es del programa. */
  follow: Following;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** El patrón empieza a sonar en ese paso: se ha pulsado ahí en la regla. */
  seek(step: number): void;
  /** Los acordes de la canción en el patrón que se edita. */
  chords(): readonly ChordSpan[];
  /** Los compases del patrón hasta ese paso: los de la canción donde suena por primera vez. */
  bars(until: number): readonly Bar[];
  /** De donde sale su tonalidad, que se elige aquí. */
  song: { key: SongKey | undefined };
  /** Sube o baja la canción entera. */
  transpose(): void;
}

/** Cuánto se retrasa cada nota de un acorde al rasguearlo: cuatro «ticks», que no llegan a medio paso. */
const STRUM = 4 * TICK;
/** Lo que se adelanta la nota que pone el flam, en pasos. */
const FLAM = 6 * TICK;
const ENTRY = '<path d="M2 3v10M5 11.5h3v-3h3v-3h3"/>';
const SLIDE = '<path d="M2 13L14 4v9z"/>';
const TOOLS = '<path d="M10.5 1.5a3.5 3.5 0 0 0-3.3 4.6L1.8 11.5a1.4 1.4 0 0 0 2 2l5.4-5.4a3.5 3.5 0 0 0 4.6-3.3l-2 2-2-.6-.6-2z"/>';

export interface PianoRoll {
  el: HTMLElement;
  show(channel: Channel): void;
  /** Los acordes o la tonalidad pueden haber cambiado. */
  drawGuides(): void;
  /** Se ha tocado, o soltado, una tecla de ese canal: escribe si se están metiendo notas paso a paso. */
  pressed(channel: Channel, note: number, velocity: number): void;
  released(channel: Channel, note: number): void;
  chooseAll(): void;
  /** Sin valor, no hay nada sonando que seguir. */
  /** Con `running`, está sonando. */
  setPosition(step: number | undefined, running?: boolean): void;
  destroy(): void;
}

/** Un paso del rack no dura nada, pero se dibuja y se coge como si durara un paso. */
const shownLength = (n: PatternNote) => n.length || 1;

/** Piano roll, sobre las notas del canal en el patrón elegido. */
export function createPianoRoll(start: Channel, host: RollHost, ...extra: HTMLElement[]): PianoRoll {
  const { hint } = host;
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
  const { scroll, ruler, heads, lanes, playhead, tools, bar, selection, draw, setBars, setPosition, onkeydown, chooseAll, at, grid, seen } = createGridEditor<PatternNote>(view, {
    rows: ROWS, rowHeight: { mouse: 16, touch: 28 }, zooms: [2, 4, 8, 16, 32, 64], follow: host.follow, bars: host.bars,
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
        const { key } = host.song;
        const at = ROWS - 1 - row;
        const note = { start, note: key?.lock && !channel.visual ? toKey(key, at) : at, fine: 0, ...last };
        channel.notes.push(note);
        return note;
      },
      changed: () => channel.edited(),
      draw(n) {
        const note = document.createElement('div');
        note.className = 'note';
        note.classList.toggle('step-note', n.length === 0);
        note.classList.toggle('slide', n.slide === true);
        Object.assign(note.dataset, { start: n.start, length: n.length, note: n.note });
        note.style.setProperty('--strength', String(n.velocity));
        // La que no siempre suena, más tenue cuanto menos probable.
        note.classList.toggle('maybe', n.chance !== undefined && n.chance < 1);
        if (n.chance !== undefined) note.style.setProperty('--chance', String(n.chance));
        note.textContent = noteAction(channel, n.note) ?? (channel.synth?.id === 'voice' && n.text ? n.text : noteName(n.note));
        return note;
      },
    },
    refresh: () => refresh(),
    hover: (_, row) => hint(t('roll.notes', { note: noteAction(channel, ROWS - 1 - row) ?? noteName(ROWS - 1 - row) })),
    spoken: { title: 'roll', row: (row) => noteAction(channel, ROWS - 1 - row) ?? noteName(ROWS - 1 - row), item: (n) => (channel.synth?.id === 'voice' && n.text ? n.text : t('say.note')) },
    picked(n) {
      last.velocity = n.velocity;
      last.pan = n.pan;
      if (n.length > 0) last.length = n.length;
    },
    moving: (n, e) => sound(e, n.note, true),
    released: (time) => silence(time),
  });
  // --- herramientas: sobre las notas elegidas o, si no hay, todas ---
  const targets = () => (selection.size > 0 ? channel.notes.filter((n) => selection.has(n)) : [...channel.notes]);
  function change(work: (notes: PatternNote[]) => void): void {
    work(targets());
    channel.edited();
  }
  /** Las nuevas sustituyen a `gone` y, si había algo elegido, quedan elegidas. */
  function replace(gone: readonly PatternNote[], added: PatternNote[]): void {
    const chosen = selection.size > 0;
    const out = new Set(gone);
    channel.notes.splice(0, Infinity, ...channel.notes.filter((n) => !out.has(n)), ...added);
    if (chosen) {
      selection.clear();
      for (const n of added) selection.add(n);
    }
    channel.edited();
  }
  /** Quita esas notas, también de lo elegido. */
  function drop(gone: readonly PatternNote[]): void {
    const out = new Set(gone);
    channel.notes.splice(0, Infinity, ...channel.notes.filter((n) => !out.has(n)));
    for (const n of gone) selection.delete(n);
    channel.edited();
  }
  /** Añade notas sin quitar ninguna; si había algo elegido, sigue elegido con lo nuevo. */
  function more(added: PatternNote[]): void {
    const all = targets();
    replace([], added);
    if (selection.size > 0) for (const n of all) selection.add(n);
    refresh();
  }
  const quantizeNow = () => change((notes) => quantize(notes, view.snap));
  const legatoNow = () => change(legato);
  const glueNow = () => drop(glue(targets()));
  // Las copias quedan elegidas, para seguir duplicando.
  const duplicateNow = () => replace([], duplicate(targets(), view.snap));
  function openTools(): void {
    const { left, bottom } = toolsButton.getBoundingClientRect();
    const ghosts = host.ghosts.get();
    const left_: MenuGroup[] = [
      [
        { label: t('roll.quantize'), shortcut: 'Ctrl+Q', run: quantizeNow },
        { label: t('feel.open'), disabled: channel.notes.length === 0, run: () => openFeel(channel, targets(), view.snap, { hint, hold: host.hold, others: host.channels().map((c) => c.channel).filter((c) => c !== channel) }) },
        { label: t('roll.legato'), shortcut: 'Ctrl+L', run: legatoNow },
        { label: t('roll.glue'), shortcut: 'Ctrl+G', run: glueNow },
        { label: t('roll.unoverlap'), run: () => drop(unoverlap(targets())) },
        { label: t('roll.duplicate'), shortcut: 'Ctrl+B', run: duplicateNow },
        { label: t('roll.flam'), run: () => more(flam(targets(), FLAM)) },
      ],
      // Trocear a algo más fino que un cuarto de paso daría cientos de notas.
      { title: t('roll.chop'), items: [{ label: t('roll.toGrid'), run: () => { const all = targets(); replace(all, chop(all, Math.max(view.snap, 0.25))); } }] },
      { title: t('roll.flip'), items: [
        { label: t('roll.flipTime'), run: () => change((notes) => flip(notes, 'time')) },
        { label: t('roll.flipPitch'), run: () => change((notes) => flip(notes, 'pitch')) },
      ] },
      { title: t('roll.strum'), items: [
        { label: t('roll.strumUp'), run: () => change((notes) => strum(notes, STRUM, 'up')) },
        { label: t('roll.strumDown'), run: () => change((notes) => strum(notes, STRUM, 'down')) },
      ] },
      { title: t('roll.arpeggiate'), items: ([['up', 'roll.strumUp'], ['down', 'roll.strumDown'], ['upDown', 'nfx.mode.upDown']] as const).map(([mode, label]) => ({
        label: t(label), run: () => { const all = targets(); replace(all, arpeggiate(all, Math.max(view.snap, 0.25), mode)); },
      })) },
      [{ label: t('roll.ghosts'), checked: ghosts, run: () => { host.ghosts.set(!ghosts); refresh(); } }],
    ];
    const spans = host.chords();
    const song = [
      { label: t('chords.write'), disabled: spans.length === 0, run: () => more(chordNotes(spans)) },
      { label: t('chords.fit'), disabled: spans.length === 0, run: () => { const all = targets(); replace(all, fitToChords(all, spans).map((n) => ({ ...n }))); } },
    ];
    const chords = (Object.keys(CHORDS) as ChordName[]).map((name) => ({ label: t(`chord.${name}`), run: () => more(chord(targets(), CHORDS[name])) }));
    const { key } = host.song;
    const pick = (title: string, items: MenuGroup) => openMenu(left, bottom, title, [[items]], true);
    const scales = [
      { label: key ? `${t('melody.root')}: ${rootNames()[key.root]}` : t('key.none'), run: () => pick(t('melody.root'), [
        { label: t('key.none'), checked: !key, run: () => { host.song.key = undefined; } },
        ...rootNames().map((name, root) => ({ label: t('melody.name', { name }), checked: key?.root === root, run: () => { host.song.key = { scale: 'major', ...key, root }; } })),
      ]) },
      { label: key ? `${t('melody.scale')}: ${t(`scale.${key.scale}`)}` : t('melody.scale'), disabled: !key, run: () => pick(t('melody.scale'), (Object.keys(SCALES) as ScaleId[]).map((scale) => (
        { label: t(`scale.${scale}`), checked: key?.scale === scale, run: () => { host.song.key = { ...key!, scale }; } }))) },
      { label: t('key.lock'), checked: key?.lock === true, disabled: !key, run: () => { host.song.key = { root: key!.root, scale: key!.scale, ...(!key!.lock && { lock: true }) }; } },
      { label: t('key.fit'), disabled: !key, run: () => change((notes) => fitToKey(notes, key!)) },
      { label: t('transpose.menu'), run: host.transpose },
    ];
    openMenu(left, bottom, t('roll.tools'), [left_, [{ title: t('key'), items: scales }, { title: t('chords'), items: song }, { title: t('roll.chord'), items: chords }]]);
  }
  const toolsButton = document.createElement('button');
  toolsButton.type = 'button';
  toolsButton.className = 'tool';
  toolsButton.innerHTML = `<svg viewBox="0 0 16 16">${TOOLS}</svg>`;
  toolsButton.setAttribute('aria-haspopup', 'menu');
  tag(tag(toolsButton, 'label', 'roll.tools'), 'title', 'roll.tools');
  toolsButton.onclick = () => {
    openTools();
    toolsButton.blur();
  };

  // Con notas elegidas, cambia esas; si no, cómo salen las que se dibujen.
  const slideButton = document.createElement('button');
  slideButton.type = 'button';
  slideButton.className = 'tool';
  slideButton.innerHTML = `<svg viewBox="0 0 16 16">${SLIDE}</svg>`;
  tag(tag(slideButton, 'label', 'roll.slide'), 'title', 'roll.slide.tip');
  const sliding = () => (selection.size > 0 ? targets().every((n) => n.slide) : last.slide === true);
  slideButton.onclick = () => {
    const to = !sliding();
    const mark = (n: Pick<PatternNote, 'slide'>) => {
      if (to) n.slide = true;
      else delete n.slide;
    };
    if (selection.size > 0) change((notes) => notes.forEach(mark));
    else mark(last);
    refresh();
    slideButton.blur();
  };

  // --- escribir paso a paso: cada nota o acorde que se toca, en su sitio, y se avanza al soltar ---
  let entry: number | undefined;
  const pressing = new Set<number>();
  /** Lo que se ha ido metiendo, para poder volver. */
  let entered: { at: number; notes: PatternNote[] }[] = [];
  const cursor = document.createElement('div');
  cursor.className = 'entry-cursor';
  const stride = () => (view.snap >= 0.25 ? view.snap : 1);
  const entryButton = document.createElement('button');
  entryButton.type = 'button';
  entryButton.className = 'tool';
  entryButton.innerHTML = `<svg viewBox="0 0 16 16">${ENTRY}</svg>`;
  tag(tag(entryButton, 'label', 'roll.entry'), 'title', 'roll.entry.tip');
  function moveEntry(to: number | undefined): void {
    entry = to === undefined ? undefined : Math.min(MAX_STEPS - 1, Math.max(0, to));
    entryButton.setAttribute('aria-pressed', String(entry !== undefined));
    cursor.hidden = entry === undefined;
    if (entry === undefined) return;
    cursor.style.setProperty('--start', String(entry));
    cursor.style.setProperty('--length', String(stride()));
    const x = entry * view.px;
    if (x < scroll.scrollLeft || x + 40 > scroll.scrollLeft + seen()[0]) scroll.scrollLeft = Math.max(0, x - 80);
  }
  entryButton.onclick = () => {
    entered = [];
    pressing.clear();
    // Donde está la regla o, si hay algo elegido, detrás.
    const chosen = selection.size > 0 ? Math.max(...targets().map((n) => n.start + shownLength(n))) : 0;
    moveEntry(entry === undefined ? grid(chosen, Math.ceil) : undefined);
    // Sin foco: las teclas del ordenador tocan notas.
    entryButton.blur();
    hint(entry === undefined ? '' : t('roll.entry.tip'));
  };
  moveEntry(undefined);
  function pressed(from: Channel, note: number, velocity: number): void {
    if (entry === undefined || from !== channel) return;
    const added = { ...last, start: entry, length: stride(), note, fine: 0, velocity };
    if (pressing.size === 0) entered.push({ at: entry, notes: [] });
    pressing.add(note);
    // La misma nota en el mismo sitio, una vez.
    if (channel.notes.some((n) => n.note === note && Math.abs(n.start - added.start) < 1e-6)) return;
    entered.at(-1)!.notes.push(added);
    channel.notes.push(added);
    channel.edited();
  }
  function released(from: Channel, note: number): void {
    if (entry === undefined || from !== channel || !pressing.delete(note) || pressing.size > 0) return;
    moveEntry(entry + stride());
  }
  /** Las flechas dejan un silencio o vuelven; borrar quita lo último que se metió. */
  function entryKey(e: KeyboardEvent): boolean {
    if (entry === undefined || isMod(e) || e.altKey) return false;
    if (e.key === 'ArrowRight') moveEntry(entry + stride());
    else if (e.key === 'ArrowLeft') moveEntry(entry - stride());
    else if (e.key === 'Escape') moveEntry(undefined);
    else if (e.key === 'Backspace') {
      const gone = entered.pop();
      if (gone) drop(gone.notes);
      moveEntry(gone?.at ?? entry - stride());
    } else return false;
    return true;
  }

  tools.append(toolsButton, slideButton, entryButton, ...extra);
  el.append(tools, scroll, values, bar);
  el.onkeydown = (e) => {
    const quick = isMod(e) && !e.shiftKey && !e.altKey && { q: quantizeNow, l: legatoNow, g: glueNow, b: duplicateNow }[letterOf(e)];
    if (!quick && entryKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!quick) return onkeydown(e);
    e.preventDefault();
    e.stopPropagation();
    quick();
  };

  // Filas más oscuras para las teclas negras; el dibujo se repite cada octava.
  const stripes = Array.from({ length: 12 }, (_, i) => {
    const color = isBlackKey(ROWS - 1 - i) ? 'var(--lane-alt)' : 'var(--lane)';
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
    key.className = isBlackKey(note) ? 'piano-key black' : 'piano-key';
    key.dataset.note = String(note);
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

  // --- las notas de los demás canales, detrás y sin cogerse ---
  const ghostLayer = document.createElement('div');
  ghostLayer.className = 'ghosts';
  lanes.prepend(ghostLayer);
  lanes.append(cursor);
  function drawGhosts(): void {
    const others = host.ghosts.get() ? host.channels().filter((c) => c.channel !== channel) : [];
    ghostLayer.replaceChildren(...others.flatMap(({ channel: other, color }) => other.notes.map((n) => {
      const ghost = document.createElement('div');
      ghost.className = 'ghost';
      ghost.style.cssText = `--start:${n.start};--length:${shownLength(n)};--track:${ROWS - 1 - n.note};--tint:${color}`;
      return ghost;
    })));
  }

  // --- notas ---
  /** En un canal de vídeo, cada tecla dice su acción; en los demás, la octava. */
  function labelKeys(): void {
    for (const key of heads.children as HTMLCollectionOf<HTMLElement>) {
      const note = Number(key.dataset.note);
      const action = noteAction(channel, note);
      key.classList.toggle('action', action !== undefined);
      key.textContent = action ?? (labelled(note) ? noteName(note) : '');
    }
  }

  /** Los acordes de la canción debajo de las notas: cada fila que es de uno, sombreada, y su tónica, más. */
  const shades = document.createElement('div');
  shades.className = 'chord-layer';
  lanes.prepend(shades);
  let shaded = '';
  function drawChords(): void {
    const spans = host.chords();
    const key = JSON.stringify(spans);
    if (key === shaded) return;
    shaded = key;
    shades.replaceChildren(...spans.map((c) => {
      const el = document.createElement('div');
      el.className = 'chord-span';
      el.style.setProperty('--start', String(c.start));
      el.style.setProperty('--length', String(c.end - c.start));
      // De arriba abajo, una octava que se repite.
      const stops = Array.from({ length: 12 }, (_, i) => {
        const note = ROWS - 1 - i;
        const paint = !inChord(c, note) ? '#0000' : (note - c.root) % 12 === 0 ? 'var(--chord-root)' : 'var(--chord-note)';
        return `${paint} calc(var(--row) * ${i}px) calc(var(--row) * ${i + 1}px)`;
      });
      el.style.backgroundImage = `repeating-linear-gradient(${stops.join(',')})`;
      const name = document.createElement('span');
      name.textContent = c.name;
      el.append(name);
      return el;
    }));
  }

  /** Las filas que no son de la tonalidad, oscurecidas, y su tónica, marcada. */
  const outside = document.createElement('div');
  outside.className = 'key-layer';
  lanes.prepend(outside);
  let keyed: SongKey | undefined;
  function drawKey(): void {
    const { key } = host.song;
    if (key === keyed) return;
    keyed = key;
    const stops = Array.from({ length: 12 }, (_, i) => {
      const note = ROWS - 1 - i;
      const paint = !key || (inKey(key, note) && !isRoot(key, note)) ? '#0000' : isRoot(key, note) ? 'var(--key-root)' : 'var(--key-out)';
      return `${paint} calc(var(--row) * ${i}px) calc(var(--row) * ${i + 1}px)`;
    });
    outside.style.backgroundImage = key ? `repeating-linear-gradient(${stops.join(',')})` : '';
    for (const el of heads.children as HTMLCollectionOf<HTMLElement>) el.classList.toggle('out', key !== undefined && !inKey(key, Number(el.dataset.note)));
  }

  /** Lo que sale de la canción: sus compases, su tonalidad y sus acordes. */
  function drawGuides(): void {
    setBars(Math.min(MAX_STEPS / STEPS, Math.max(16, channel.length / STEPS + 4)));
    drawKey();
    drawChords();
  }

  function refresh(): void {
    if (entry !== undefined) cursor.style.setProperty('--length', String(stride()));
    slideButton.setAttribute('aria-pressed', String(sliding()));
    // Las notas de un canal de vídeo son acciones, y las de un equipo no deslizan.
    slideButton.hidden = channel.visual !== undefined || channel.midi !== undefined;
    labelKeys();
    drawGuides();
    draw();
    drawGhosts();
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
    if (next !== channel) moveEntry(undefined);
    channel = next;
    selection.clear();
    // Lo que cambie en los demás canales se ve detrás.
    const others = host.channels().map((c) => c.channel).filter((c) => c !== channel);
    const stops = [channel.onChange(refresh), ...others.map((c) => c.onChange(drawGhosts))];
    stop = () => { for (const s of stops) s(); };
    refresh();
    requestAnimationFrame(look);
  }
  /** Lleva la vista a las notas del canal si no se ve ninguna; la primera vez, siempre. */
  function look(): void {
    const high = lanes.offsetHeight / ROWS;
    if (high === 0) return;
    const row = (note: number) => (ROWS - 0.5 - note) * high - scroll.scrollTop;
    const notes = channel.notes.map((n) => n.note);
    if (view.centred && (notes.length === 0 || notes.some((n) => row(n) > 0 && row(n) < seen()[1]))) return;
    view.centred = true;
    const middle = notes.length > 0 ? (Math.min(...notes) + Math.max(...notes)) / 2 : 60;
    scroll.scrollTop += row(middle) - scroll.clientHeight / 2;
  }
  // La regla dice dónde empieza a sonar el patrón, como la del playlist en la canción.
  ruler.onpointerdown = (e) => {
    if (e.button !== 0) return;
    ruler.setPointerCapture(e.pointerId);
    host.seek(grid(at(e).step, Math.floor));
  };
  ruler.onpointermove = (e) => {
    if (ruler.hasPointerCapture(e.pointerId)) host.seek(grid(at(e).step, Math.floor));
  };
  ruler.onpointerenter = () => host.hint(t('roll.ruler.tip'));
  ruler.onpointerleave = () => host.hint('');

  show(start);
  return {
    drawGuides, pressed, released, chooseAll,
    el, show,
    setPosition(step, running) {
      playhead.hidden = step === undefined;
      if (step !== undefined) setPosition(step, running);
    },
    destroy: () => stop(),
  };
}
