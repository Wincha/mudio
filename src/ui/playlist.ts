import type { Clip, Pattern, Song } from '../core/song.ts';
import { STEPS, type PatternNote } from '../core/notes.ts';
import { isLight } from './forms.ts';

const TRACKS = 100;
const ROW = 30;
const ZOOMS = [1, 2, 4, 8, 16];
// Píxeles del borde derecho de un clip que sirven para cambiar su duración.
const EDGE = 8;
const DEFAULT_COLOR = '#5f7f93';

// Lo que se recuerda al cerrar la ventana y volver a abrirla.
const view = { px: 4, snap: 4, left: 0, top: 0 };

export interface PlaylistEvents {
  hint(text: string): void;
  /** Lleva la reproducción de la canción a ese paso. */
  seek(step: number): void;
  patternMenu(pattern: Pattern, x: number, y: number): void;
}

export interface Playlist {
  el: HTMLElement;
  refresh(): void;
  setPosition(step: number): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

/** Dibujo de las notas de un patrón: una banda por canal y, dentro, más arriba las más agudas. */
export function preview(channels: Iterable<readonly PatternNote[]>, from: number, length: number): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  let d = '';
  let band = 0;
  for (const notes of channels) {
    const pitches = notes.map((n) => n.note);
    const high = Math.max(...pitches);
    const row = 0.9 / (high - Math.min(...pitches) + 1);
    for (const n of notes) {
      if (n.start + n.length < from || n.start >= from + length) continue;
      d += `M${n.start - from} ${band + (high - n.note) * row}h${n.length || 0.8}v${Math.max(0.1, row * 0.8)}h-${n.length || 0.8}z`;
    }
    band++;
  }
  svg.setAttribute('viewBox', `0 0 ${length} ${Math.max(1, band)}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', d);
  return svg;
}

/** Playlist: lista de patrones, regla, pistas y clips. */
export function createPlaylist(song: Song, { hint, seek, patternMenu }: PlaylistEvents): Playlist {
  const el = make('div', 'playlist');
  const picker = make('div', 'picker');
  const main = make('div', 'playlist-main');
  const tools = make('div', 'playlist-tools');
  const scroll = make('div', 'playlist-scroll');
  const ruler = make('div', 'ruler');
  const heads = make('div', 'heads');
  const lanes = make('div', 'lanes');
  const playhead = make('div', 'playhead');
  scroll.append(make('div', 'corner'), ruler, heads, lanes);
  main.append(tools, scroll);
  el.append(picker, main);
  scroll.style.setProperty('--row', String(ROW));
  lanes.style.height = `${TRACKS * ROW}px`;

  const snap = make('select');
  for (const [value, text] of [[16, 'Compás'], [4, 'Tiempo'], [1, 'Paso']] as const) {
    snap.add(new Option(text, String(value)));
  }
  snap.value = String(view.snap);
  snap.onchange = () => {
    view.snap = Number(snap.value);
    // Si se queda el foco, el espacio abriría la lista en vez de reproducir.
    snap.blur();
  };
  const label = make('label', '', 'Ajuste');
  label.append(snap);
  tools.append(label);

  const leds = Array.from({ length: TRACKS }, (_, track) => {
    const head = make('div', 'head', `Pista ${track + 1}`);
    const led = make('button', 'led');
    led.type = 'button';
    led.title = `Encender o apagar la pista ${track + 1}`;
    led.onclick = () => song.toggleTrack(track);
    head.append(led);
    heads.append(head);
    return led;
  });

  let bars = 0;
  let position = song.start;
  function setPosition(step: number): void {
    position = step;
    playhead.dataset.step = String(step);
    playhead.style.transform = `translateX(${step * view.px}px)`;
  }

  function layout(count: number): void {
    bars = count;
    scroll.style.setProperty('--px', String(view.px));
    scroll.style.setProperty('--width', `${bars * STEPS * view.px}px`);
    const every = view.px === 1 ? 4 : 1;
    ruler.replaceChildren(...Array.from({ length: Math.ceil(bars / every) }, (_, i) => {
      const number = make('span', (i * every) % 4 ? '' : 'strong', String(i * every + 1));
      number.style.left = `${i * every * STEPS * view.px}px`;
      return number;
    }));
    setPosition(position);
  }

  function refresh(): void {
    picker.replaceChildren(...song.patterns.map((p) => {
      const b = make('button', 'pick', p.name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(p === song.current));
      b.style.setProperty('--tint', p.color ?? DEFAULT_COLOR);
      b.onclick = () => song.select(p);
      b.oncontextmenu = (e) => {
        e.preventDefault();
        patternMenu(p, e.clientX, e.clientY);
      };
      return b;
    }));
    leds.forEach((led, track) => {
      const on = !song.mutedTracks.has(track);
      led.setAttribute('aria-pressed', String(on));
      led.parentElement!.classList.toggle('off', !on);
    });

    const end = song.clips.reduce((m, c) => Math.max(m, c.start + song.clipLength(c)), 0);
    const needed = Math.max(64, Math.ceil(end / STEPS / 16) * 16 + 16);
    if (needed !== bars) layout(needed);
    lanes.replaceChildren(...song.clips.map((c) => {
      const length = song.clipLength(c);
      const color = c.pattern.color ?? DEFAULT_COLOR;
      const clip = make('div', 'clip');
      clip.append(make('span', '', c.pattern.name), preview(c.pattern.notes.values(), 0, length));
      Object.assign(clip.dataset, { start: c.start, length, track: c.track });
      clip.classList.toggle('light', isLight(color));
      clip.classList.toggle('off', song.mutedTracks.has(c.track));
      clip.style.cssText = `--start:${c.start};--length:${length};--track:${c.track};--tint:${color}`;
      return clip;
    }), playhead);
  }

  const at = (e: PointerEvent) => {
    const box = lanes.getBoundingClientRect();
    return {
      step: Math.max(0, (e.clientX - box.left) / view.px),
      track: Math.max(0, Math.min(TRACKS - 1, Math.floor((e.clientY - box.top) / ROW))),
    };
  };
  // El último es el que se ve encima.
  const clipAt = (step: number, track: number) =>
    song.clips.findLast((c) => c.track === track && step >= c.start && step < c.start + song.clipLength(c));
  const grid = (step: number, how: (x: number) => number) => Math.max(0, how(step / view.snap) * view.snap);
  const atEdge = (c: Clip, step: number) => (c.start + song.clipLength(c) - step) * view.px <= EDGE;

  type Drag =
    | { kind: 'paint'; start: number; track: number; length: number }
    | { kind: 'move'; clip: Clip; grab: number }
    | { kind: 'resize'; clip: Clip }
    | { kind: 'erase' };
  let drag: Drag | undefined;
  const erase = (e: PointerEvent) => {
    const { step, track } = at(e);
    const clip = clipAt(step, track);
    if (clip) song.removeClip(clip);
  };
  lanes.oncontextmenu = (e) => e.preventDefault();
  lanes.onpointerdown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    lanes.setPointerCapture(e.pointerId);
    if (e.button === 2) {
      drag = { kind: 'erase' };
      return erase(e);
    }
    const { step, track } = at(e);
    const clip = clipAt(step, track);
    if (clip) {
      drag = atEdge(clip, step) ? { kind: 'resize', clip } : { kind: 'move', clip, grab: step - clip.start };
      if (clip.pattern !== song.current) song.select(clip.pattern);
      return;
    }
    const start = grid(step, Math.floor);
    drag = { kind: 'paint', start, track, length: song.patternLength(song.current) };
    song.place(song.current, track, start);
  };
  lanes.onpointermove = (e) => {
    const { step, track } = at(e);
    if (!drag) {
      const clip = clipAt(step, track);
      lanes.style.cursor = clip ? (atEdge(clip, step) ? 'ew-resize' : 'move') : '';
    } else if (drag.kind === 'erase') {
      erase(e);
    } else if (drag.kind === 'resize') {
      const { clip } = drag;
      const length = Math.max(view.snap, grid(step, Math.round) - clip.start);
      // Con su duración natural vuelve a seguir al patrón.
      const next = length === song.patternLength(clip.pattern) ? undefined : length;
      if (next !== clip.length) song.change(clip, { length: next });
    } else if (drag.kind === 'move') {
      const start = grid(step - drag.grab, Math.round);
      if (start !== drag.clip.start || track !== drag.clip.track) song.change(drag.clip, { start, track });
    } else {
      // Un clip detrás de otro, también los que el ratón se haya saltado.
      const { length, track: lane } = drag;
      for (let start = drag.start; start <= step; start += length) {
        const busy = song.clips.some((c) =>
          c.track === lane && c.start < start + length && c.start + song.clipLength(c) > start);
        if (!busy) song.place(song.current, lane, start);
      }
    }
  };
  lanes.onlostpointercapture = () => { drag = undefined; };
  lanes.onpointerenter = () =>
    hint('Clic: colocar. Arrastrar: repetir o mover. Borde derecho: duración. Botón derecho: borrar');
  lanes.onpointerleave = () => hint('');

  ruler.onpointerdown = (e) => {
    if (e.button !== 0) return;
    ruler.setPointerCapture(e.pointerId);
    seek(grid(at(e).step, Math.floor));
  };
  ruler.onpointermove = (e) => {
    const step = grid(at(e).step, Math.floor);
    if (ruler.hasPointerCapture(e.pointerId) && step !== song.start) seek(step);
  };
  ruler.onpointerenter = () => hint('Clic: la canción empieza aquí. Ctrl y rueda: zoom');
  ruler.onpointerleave = () => hint('');

  scroll.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const x = e.clientX - lanes.getBoundingClientRect().left;
    const zoom = ZOOMS.indexOf(view.px) - Math.sign(e.deltaY);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, zoom))];
    const grow = next / view.px;
    view.px = next;
    layout(bars);
    // El punto bajo el ratón no se mueve.
    scroll.scrollLeft += x * (grow - 1);
  }, { passive: false });
  scroll.onscroll = () => Object.assign(view, { left: scroll.scrollLeft, top: scroll.scrollTop });

  refresh();
  const { left, top } = view;
  // El desplazamiento no se puede poner hasta que esté en pantalla.
  requestAnimationFrame(() => scroll.scrollTo(left, top));
  return { el, refresh, setPosition };
}
