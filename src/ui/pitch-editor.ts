import type { Channel } from '../core/channel.ts';
import { NOTE_NAMES } from '../core/chords.ts';
import { SCALES, type ScaleId } from '../core/melody.ts';
import type { SongKey } from '../core/song-key.ts';
import { changesTune, correctAll, joinNotes, listenNotes, moveNotes, splitNote, type TunedNote } from '../core/retune.ts';
import { changesSound, defaultSampleFx } from '../core/sample-fx.ts';
import { renderSample } from '../core/sample-renderer.ts';
import { HOP } from '../core/transcribe.ts';
import { monoOf, type SampleData } from '../core/types.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import type { ListenJob } from '../worklets/listen.worker.ts';
import { div, keyButton } from './dom.ts';
import { knob, labelled, type Control } from './drag-value.ts';
import { onMenu } from './long-press.ts';
import { noteName } from './piano.ts';
import { openMenu } from './popup.ts';
import { createSelect } from './select.ts';
import { createTrial } from './trial.ts';
import { findWindow, openWindow } from './window.ts';
import { isMod, letterOf } from './keys.ts';

/** Lo último que se eligió, hasta que se recarga la página. */
const options = { key: 0, scale: 'chromatic' as ScaleId, amount: 100 };
/** Píxeles por segundo, de lo más lejos a lo más cerca. */
const [FAR, NEAR] = [10, 800];
/** Las filas que se ven como poco, en semitonos. */
const ROWS = 14;

export interface PitchEditorHost {
  ctx: AudioContext;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** La tonalidad de la canción: es la que se propone. */
  key?: SongKey;
}

/** Escuchar una voz larga lleva su tiempo: en un hilo aparte, que se cierra al acabar. */
function listen(x: Float32Array<ArrayBuffer>, rate: number): Promise<ReturnType<typeof listenNotes>> {
  const worker = new Worker(new URL('../worklets/listen.worker.ts', import.meta.url), { type: 'module' });
  return new Promise<ReturnType<typeof listenNotes>>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<ReturnType<typeof listenNotes>>) => resolve(data);
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage({ x, rate } satisfies ListenJob, [x.buffer]);
  }).finally(() => worker.terminate());
}

/**
 * Las notas que canta el sample del canal, cada una a su altura: se arrastran a otra, se llevan todas a una escala o se
 * les quita el vibrato. El canal lo toca ya corregido; «Aceptar» lo deja como un solo paso del historial, y
 * cancelar o cerrar lo quita.
 */
export function openPitchEditor(channel: Channel, host: PitchEditorHost): void {
  findWindow('retune')?.close();
  if (host.key) Object.assign(options, { key: host.key.root, scale: host.key.scale });
  const { ctx, hint } = host;
  const { source, tuned: before } = channel;
  const { x, rate } = monoOf(source);
  const seconds = x.length / rate;
  let notes: readonly TunedNote[] = before ?? [];
  let contour: (number | undefined)[] = [];
  let chosen: ReadonlySet<number> = new Set();
  /** Desde dónde se escucha, en segundos. */
  let cursor = 0;
  let heard = false;
  let closed = false;
  let zoom = 0;

  const view = document.createElement('canvas');
  view.className = 'retune-view';
  view.tabIndex = 0;
  view.setAttribute('role', 'application');
  tag(view, 'label', 'retune');
  const space = div('retune-space', view);
  const scroll = div('retune-scroll', space);
  const status = div('retune-status');
  status.setAttribute('role', 'status');

  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };

  // ---- Lo que se ve

  /** La nota de arriba y las filas que hay. Solo cambia al abrir y al soltar, no mientras se arrastra. */
  let top = 72;
  let rows = ROWS;
  function fit(): void {
    const all = notes.flatMap((n) => [n.pitch, n.to]);
    const [low, high] = all.length > 0 ? [Math.min(...all), Math.max(...all)] : [60, 60];
    rows = Math.max(ROWS, Math.ceil(high - low) + 5);
    top = Math.ceil((low + high + rows) / 2);
  }
  const least = () => Math.max(FAR, Math.min(NEAR, scroll.clientWidth / seconds));
  const px = () => Math.max(least(), zoom);
  function lay(): void {
    space.style.width = `${Math.max(scroll.clientWidth, Math.floor(seconds * px()))}px`;
    view.style.width = `${scroll.clientWidth}px`;
  }
  const height = () => view.clientHeight;
  const rowHeight = () => height() / rows;
  const yOf = (pitch: number) => (top - pitch) * rowHeight();
  const xOf = (time: number) => time * px() - scroll.scrollLeft;

  let asked = 0;
  const redraw = () => { asked ||= requestAnimationFrame(draw); };
  function draw(): void {
    asked = 0;
    const [width, tall] = [view.clientWidth, height()];
    if (width === 0 || closed) return;
    const ratio = devicePixelRatio;
    const [w, h] = [Math.round(width * ratio), Math.round(tall * ratio)];
    if (view.width !== w || view.height !== h) [view.width, view.height] = [w, h];
    const g = view.getContext('2d')!;
    const css = getComputedStyle(view);
    const [accent, ink, dim] = ['--accent', '--ink', '--dim'].map((name) => css.getPropertyValue(name));
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, tall);
    const row = rowHeight();
    const degrees: readonly number[] = SCALES[options.scale];
    // Las filas de la escala, claras; con todas, las teclas blancas.
    const lit = (n: number) => (options.scale === 'chromatic' ? !NOTE_NAMES[(n + 120) % 12].includes('#') : degrees.includes((n - options.key + 120) % 12));
    g.fillStyle = dim;
    for (let n = top; n > top - rows - 1; n--) {
      g.globalAlpha = lit(n) ? 0.14 : 0.04;
      g.fillRect(0, yOf(n) - row / 2 + 0.5, width, row - 1);
    }
    const [from, to] = [scroll.scrollLeft / px(), (scroll.scrollLeft + width) / px()];
    /** El tono de `start` a `end`, movido como diga `at`. */
    const line = (start: number, end: number, at: (pitch: number) => number) => {
      g.beginPath();
      let on = false;
      // De lejos sobran miradas: una por píxel.
      const every = Math.max(1, Math.floor(1 / (px() * HOP)));
      for (let i = Math.max(0, Math.floor(Math.max(from, start) / HOP)); i < Math.min(contour.length, Math.ceil(Math.min(to, end) / HOP)); i += every) {
        const p = contour[i];
        if (p !== undefined) g[on ? 'lineTo' : 'moveTo'](xOf((i + 0.5) * HOP), yOf(at(p)));
        on = p !== undefined;
      }
      g.stroke();
    };
    g.strokeStyle = dim;
    g.lineWidth = 1;
    g.globalAlpha = 0.8;
    line(0, seconds, (p) => p);
    notes.forEach((n, i) => {
      if (n.end < from || n.start > to) return;
      const picked = chosen.has(i);
      const tall = Math.max(6, Math.min(row, 22));
      g.globalAlpha = picked ? 0.75 : 0.4;
      g.fillStyle = accent;
      g.beginPath();
      g.roundRect(xOf(n.start), yOf(n.to) - tall / 2, Math.max(2, (n.end - n.start) * px() - 1), tall, 3);
      g.fill();
      g.globalAlpha = 1;
      if (picked) {
        g.strokeStyle = ink;
        g.lineWidth = 1.5;
        g.stroke();
      }
      g.strokeStyle = ink;
      g.lineWidth = 1.5;
      line(n.start, n.end, (p) => n.to + n.keep * (p - n.pitch));
    });
    g.globalAlpha = 1;
    // Los nombres, encima de todo y siempre a la vista.
    g.font = '10px system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillStyle = dim;
    for (let n = top; n > top - rows; n--) if (n % 12 === 0 || row >= 14) g.fillText(noteName(n), 4, yOf(n));
    g.fillStyle = accent;
    g.fillRect(Math.round(xOf(playing ? playhead() : cursor)), 0, playing ? 2 : 1, tall);
    if (playing) redraw();
  }

  function describe(): void {
    const [first] = chosen;
    const n = notes[first];
    if (!heard) tag(status, 'text', 'retune.listening');
    else if (notes.length === 0) tag(status, 'text', 'retune.nothing');
    else if (chosen.size === 1 && n) {
      tag(status, 'text', 'retune.note', { from: exact(n.pitch), to: exact(n.to) });
    } else tag(status, 'text', chosen.size > 0 ? 'retune.chosen' : 'retune.count', { n: String(chosen.size || notes.length) });
  }
  /** La nota y lo que se desvía de ella, en centésimas. */
  const exact = (pitch: number) => {
    const cents = Math.round((pitch - Math.round(pitch)) * 100);
    return `${noteName(Math.round(pitch))}${cents === 0 ? '' : ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}`}`;
  };
  const refresh = () => {
    for (const c of controls) c.refresh();
    describe();
    redraw();
  };

  // ---- Lo que se cambia

  const all = () => new Set(notes.keys());
  /** Las elegidas o, sin ninguna, todas. */
  const aimed = () => (chosen.size > 0 ? chosen : all());
  function put(to: readonly TunedNote[]): void {
    notes = to;
    channel.tuned = changesTune(notes) ? notes : undefined;
    refresh();
  }
  const pick = (which: ReadonlySet<number>) => {
    chosen = which;
    const [first] = which;
    if (first !== undefined) cursor = notes[first].start;
    refresh();
  };
  /** Trae a la vista la elegida. */
  function reveal(i: number): void {
    const { start, end } = notes[i];
    if (xOf(start) < 40) scroll.scrollLeft = start * px() - 40;
    else if (xOf(end) > view.clientWidth) scroll.scrollLeft = end * px() - view.clientWidth + 40;
  }
  const correct = () => {
    put(correctAll(notes, options.key, options.scale, options.amount / 100, aimed()));
    fit();
  };
  const back = (which: ReadonlySet<number>) => {
    put(notes.map((n, i) => (which.has(i) ? { ...n, to: n.pitch, keep: 1 } : n)));
    fit();
  };

  /** La nota que hay ahí, con algo de margen para el dedo. */
  function hit(clientX: number, clientY: number): number {
    const box = view.getBoundingClientRect();
    const time = (clientX - box.left + scroll.scrollLeft) / px();
    const y = clientY - box.top;
    const near = (i: number) => Math.abs(yOf(notes[i].to) - y);
    const i = notes.findIndex((n) => time >= n.start && time < n.end);
    return i >= 0 && near(i) <= Math.max(14, rowHeight()) ? i : -1;
  }
  const timeAt = (clientX: number) => Math.min(seconds, Math.max(0, (clientX - view.getBoundingClientRect().left + scroll.scrollLeft) / px()));

  let drag: { y: number; from: readonly TunedNote[] } | undefined;
  view.onpointerdown = (e) => {
    if (e.button !== 0) return;
    view.focus({ preventScroll: true });
    const i = hit(e.clientX, e.clientY);
    if (i < 0) {
      if (!e.shiftKey) chosen = new Set();
      cursor = timeAt(e.clientX);
      return refresh();
    }
    if (e.shiftKey) {
      const now = new Set(chosen);
      if (!now.delete(i)) now.add(i);
      return pick(now);
    }
    if (!chosen.has(i)) pick(new Set([i]));
    drag = { y: e.clientY, from: notes };
    view.setPointerCapture(e.pointerId);
  };
  view.onpointermove = (e) => {
    if (!drag) return;
    const by = (drag.y - e.clientY) / rowHeight();
    // Un clic que tiembla no la mueve. Con Alt o Ctrl, sin ir a notas enteras.
    const fine = e.altKey || isMod(e);
    const to = Math.abs(by) < (fine ? 0.02 : 0.5) ? drag.from : moveNotes(drag.from, chosen, by, fine);
    if (to !== notes) put(to);
  };
  view.onlostpointercapture = () => {
    drag = undefined;
    fit();
    redraw();
  };
  view.onkeydown = (e) => {
    const [first] = chosen;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step && !isMod(e) && notes.length > 0) {
      const next = Math.min(notes.length - 1, Math.max(0, first === undefined ? 0 : first + step));
      pick(new Set([next]));
      reveal(next);
    } else if (by && !isMod(e) && chosen.size > 0) {
      put(moveNotes(notes, chosen, e.altKey ? by * 0.1 : by * (e.shiftKey ? 12 : 1), e.altKey));
      fit();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && chosen.size > 0) back(chosen);
    else if (letterOf(e) === 'a' && isMod(e)) pick(all());
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  onMenu(view, (mx, my) => {
    const i = hit(mx, my);
    drag = undefined;
    if (i >= 0 && !chosen.has(i)) pick(new Set([i]));
    const at = timeAt(mx);
    const change = (to: readonly TunedNote[]) => {
      put(to);
      pick(new Set([i]));
    };
    openMenu(mx, my, t('retune'), [[
      [
        { label: t('retune.back'), disabled: i < 0, run: () => back(chosen) },
        { label: t('retune.split'), disabled: i < 0, run: () => change(splitNote(notes, i, at, contour)) },
        { label: t('retune.join'), disabled: i < 0 || i + 1 >= notes.length, run: () => change(joinNotes(notes, i, contour)) },
      ],
      [{ label: t('retune.all'), shortcut: 'Ctrl+A', disabled: notes.length === 0, run: () => pick(all()) }],
    ]]);
  });
  /** Más cerca o más lejos, sin que se mueva lo que hay en `at`. */
  function closer(times: number, at = scroll.clientWidth / 2): void {
    const time = (scroll.scrollLeft + at) / px();
    zoom = Math.min(NEAR, Math.max(least(), px() * times));
    lay();
    scroll.scrollLeft = time * px() - at;
    redraw();
  }
  scroll.onscroll = redraw;
  scroll.addEventListener('wheel', (e) => {
    if (!isMod(e)) {
      // Aquí no hay nada que desplazar en vertical.
      if (e.deltaX === 0 && !e.shiftKey) scroll.scrollLeft += e.deltaY;
      else return;
    } else closer(2 ** (-e.deltaY / 300), e.clientX - scroll.getBoundingClientRect().left);
    e.preventDefault();
  }, { passive: false });

  // ---- Escucharlo

  let playing: { node: AudioBufferSourceNode; from: number; at: number } | undefined;
  let playable: { notes: readonly TunedNote[]; sample: SampleData } | undefined;
  let turn = 0;
  const playhead = () => Math.min(seconds, playing!.from + Math.max(0, ctx.currentTime - playing!.at));
  function stop(): void {
    turn++;
    if (!playing) return;
    playing.node.onended = null;
    playing.node.stop();
    playing.node.disconnect();
    playing = undefined;
    refresh();
  }
  /** Solo la voz, desde el cursor: sin los efectos del sample ni el mixer, para oír bien lo que se corrige. */
  async function play(): Promise<void> {
    stop();
    const mine = turn;
    if (playable?.notes !== notes) {
      const now = notes;
      if (!changesSound(channel.fx)) await channel.ready();
      const sample = changesSound(channel.fx) ? await renderSample(source, defaultSampleFx(), now) : channel.sample;
      playable = { notes: now, sample };
    }
    await ctx.resume();
    if (mine !== turn || closed) return;
    const { channels, sampleRate } = playable.sample;
    const buffer = ctx.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((pcm, c) => buffer.copyToChannel(pcm, c));
    const node = new AudioBufferSourceNode(ctx, { buffer });
    node.connect(ctx.destination);
    node.onended = stop;
    const from = cursor >= seconds - 0.01 ? 0 : cursor;
    node.start(0, from);
    playing = { node, from, at: ctx.currentTime };
    refresh();
  }

  // ---- La ventana

  const key = use(labelled('melody.root', createSelect('melody.root', NOTE_NAMES.map((name, value) => ({ value, label: 'melody.name' as const, args: { name } })),
    () => options.key, (value) => { options.key = value; refresh(); })));
  const scale = use(labelled('melody.scale', createSelect('melody.scale', (Object.keys(SCALES) as ScaleId[]).map((value) => ({ value, label: `scale.${value}` as const })),
    () => options.scale, (value) => { options.scale = value; refresh(); })));
  const percent = (label: Key, get: () => number, change: (v: number) => void) =>
    use(labelled(label, knob({ label, min: 0, max: 100, reset: 100, hint, get, change, format: (v) => `${v} %` })));
  const amount = percent('retune.amount', () => options.amount, (v) => { options.amount = v; });
  const keep = percent('retune.keep', () => Math.round((notes[[...aimed()][0]]?.keep ?? 1) * 100),
    (v) => {
      const which = aimed();
      put(notes.map((n, i) => (which.has(i) ? { ...n, keep: v / 100 } : n)));
    });
  const listenButton = keyButton('retune.play', () => (playing ? stop() : host.report(play())));
  controls.push({ el: listenButton, refresh: () => tag(listenButton, 'text', playing ? 'retune.stop' : 'retune.play') });
  const correctButton = keyButton('retune.correct', correct);
  const step = (text: string, label: Key, times: number) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'key retune-zoom';
    b.textContent = text;
    b.onclick = () => closer(times);
    return tag(tag(b, 'label', label), 'title', label);
  };
  controls.push({ el: correctButton, refresh: () => { correctButton.disabled = listenButton.disabled = notes.length === 0; } });

  const close = () => findWindow('retune')?.close();
  const trial = createTrial('retune', host.hold, () => { channel.tuned = before; });
  const foot = div('melody-foot',
    keyButton('retune.reset', () => back(all())),
    ...trial.buttons());
  const createGui = () => div('tab-retune',
    div('line retune-line', key, scale, amount, correctButton, keep),
    scroll,
    div('line retune-line', listenButton, step('−', 'retune.farther', 1 / 1.5), step('+', 'retune.closer', 1.5), status),
    tag(div('dim slicer-tip'), 'text', 'retune.tip'), foot);

  const resized = new ResizeObserver(() => {
    lay();
    redraw();
  });
  resized.observe(scroll);
  // Con otro sample, estas notas ya no son de nadie.
  const left = channel.onChange(() => { if (channel.source !== source) close(); });
  openWindow({
    id: 'retune', of: channel, title: () => t('retune'), subtitle: () => channel.name,
    tabs: [{ id: 'retune', label: () => t('retune'), icon: '', createGui }],
    onClose(gone) {
      closed = true;
      stop();
      left();
      resized.disconnect();
      trial.end(gone || channel.source !== source);
    },
  });
  fit();
  refresh();
  host.report(listen(x, rate).then((found) => {
    if (closed) return;
    heard = true;
    contour = found.contour;
    if (!before) notes = found.notes;
    fit();
    refresh();
  }));
}
