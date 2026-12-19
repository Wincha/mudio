import type { Clip, Pattern, Song } from '../core/song.ts';
import { STEPS, type PatternNote } from '../core/notes.ts';
import { t, tag } from '../i18n/index.ts';
import { isLight } from './forms.ts';
import { createGridEditor } from './grid-editor.ts';
import { patternName } from './names.ts';
import { patternTint } from './theme.ts';
import type { View } from './timeline.ts';

const TRACKS = 100;

const view: View = { px: 4, snap: 4, left: 0, top: 0 };
const clipboard: { items: Clip[] } = { items: [] };

/** El canal con más notas, que es el que mejor distingue a un patrón de otro. */
const busiest = (pattern: Pattern) =>
  [...pattern.notes.values()].reduce((most, notes) => (notes.length > most.length ? notes : most), []);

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
  const { scroll, ruler, heads, lanes, tools, bar, draw, setBars, setPosition, at, grid, onkeydown } = createGridEditor<Clip>(view, {
    rows: TRACKS, rowHeight: { mouse: 30, touch: 44 }, zooms: [1, 2, 4, 8, 16],
    snaps: [{ value: 16, label: 'snap.bar' }, { value: 4, label: 'snap.beat' }, { value: 1, label: 'snap.step' }],
    edge: 8, minLength: 1, end: Infinity, repeat: true, lengths: { label: 'length.bars', unit: STEPS }, clipboard,
    model: {
      items: () => song.clips,
      read: (c) => ({ start: c.start, length: song.clipLength(c), row: c.track }),
      set(c, { start, length, row }) {
        if (start !== undefined) c.start = start;
        // Con su duración natural vuelve a seguir al patrón.
        if (length !== undefined) c.length = length === song.patternLength(c.pattern) ? undefined : length;
        if (row !== undefined) c.track = row;
      },
      clone: (c) => ({ ...c }),
      add(clips) {
        // Al deshacer, los patrones son otros objetos; y el de lo copiado puede haberse eliminado.
        const added = clips.flatMap((c) => {
          const pattern = song.patterns.find((x) => x.id === c.pattern.id);
          return pattern ? [{ ...c, pattern }] : [];
        });
        song.clips.push(...added);
        return added;
      },
      remove(gone) { song.clips.splice(0, Infinity, ...song.clips.filter((c) => !gone.has(c))); },
      create(start, track) {
        const clip: Clip = { pattern: song.current, track, start };
        song.clips.push(clip);
        return clip;
      },
      changed: () => song.edited(),
      draw(c) {
        const length = song.clipLength(c);
        const color = c.pattern.color ?? patternTint(c.pattern.id);
        const clip = make('div', 'clip');
        clip.append(make('span', '', patternName(c.pattern)), preview([busiest(c.pattern)], 0, length));
        Object.assign(clip.dataset, { start: c.start, length, track: c.track });
        clip.classList.toggle('light', isLight(color));
        clip.classList.toggle('off', song.mutedTracks.has(c.track));
        clip.style.setProperty('--tint', color);
        return clip;
      },
    },
    refresh: () => refresh(),
    picked: (c) => { if (c.pattern !== song.current) song.select(c.pattern); },
  });
  main.append(tools, scroll, bar);
  main.onkeydown = onkeydown;
  el.append(picker, main);

  const leds = Array.from({ length: TRACKS }, (_, track) => {
    const head = make('div', 'head');
    const led = make('button', 'led');
    led.type = 'button';
    tag(led, 'title', 'playlist.track', { n: track + 1 });
    led.onclick = () => song.toggleTrack(track);
    head.append(tag(make('span'), 'text', 'track', { n: track + 1 }), led);
    heads.append(head);
    return led;
  });

  function refresh(): void {
    picker.replaceChildren(...song.patterns.map((p) => {
      const b = make('button', 'pick', patternName(p));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(p === song.current));
      b.style.setProperty('--tint', p.color ?? patternTint(p.id));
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
    setBars(Math.max(64, Math.ceil(end / STEPS / 16) * 16 + 16));
    draw();
  }

  lanes.onpointerenter = () => hint(t('playlist.tip'));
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
  ruler.onpointerenter = () => hint(t('ruler.tip'));
  ruler.onpointerleave = () => hint('');

  setPosition(song.start);
  refresh();
  return { el, refresh, setPosition };
}
