import { clockText } from '../core/console.ts';
import { openMenu } from './popup.ts';
import { MAX_CLIP_GAIN } from '../core/audio-clip.ts';
import { isMod, letterOf } from './keys.ts';
import type { Arrangement, AudioClip, Clip, Pattern, PatternClip, Player, Song } from '../core/song.ts';
import { curveAt, type Curve } from '../core/curve.ts';
import { STEPS, type PatternNote } from '../core/notes.ts';
import { t, tag } from '../i18n/index.ts';
import { isLight, openConfirm, openName, openRename } from './forms.ts';
import { flash } from './flash.ts';
import { createGridEditor, type Following } from './grid-editor.ts';
import { moveIn, oneStop } from './keyboard.ts';
import { onMenu } from './long-press.ts';
import { patternName } from './names.ts';
import { patternTint } from './theme.ts';
import { barsUntil, barSteps } from '../core/markers.ts';
import { createMarkers } from './markers.ts';
import type { View } from './timeline.ts';
import { dropSound, type Sound } from './sound-drag.ts';
import { patternPath, type PatternWave } from '../core/pattern-waves.ts';
import { wavePath } from './waveform.ts';
import type { SampleData } from '../core/types.ts';

const TRACKS = 100;

const view: View = { px: 4, snap: STEPS, left: 0, top: 0 };
const clipboard: { items: Clip[] } = { items: [] };

/** Lo que hace pulsar un clip: lo de siempre, silenciarlo o cortarlo. Se recuerda hasta recargar, como el zoom. */
type Tool = 'draw' | 'mute' | 'cut' | 'unique';
let tool: Tool = 'draw';
const TOOLS: { tool: Tool; key: string; icon: string }[] = [
  { tool: 'draw', key: 'KeyP', icon: '<path d="M2 14l1-4 8-8 3 3-8 8zM9.5 3.5l3 3"/>' },
  { tool: 'mute', key: 'KeyT', icon: '<path d="M2 6h3l4-3.5v11L5 10H2zM11 6l4 4M15 6l-4 4"/>' },
  { tool: 'cut', key: 'KeyC', icon: '<circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><path d="M5.5 10.5 11 2M10.5 10.5 5 2"/>' },
  { tool: 'unique', key: 'KeyU', icon: '<path d="M2 5h7v8H2zM5 5V2h9v8h-5"/><path d="M5.5 7.5v3M4 9h3"/>' },
];

/** El canal con más notas, que es el que mejor distingue a un patrón de otro. */
const busiest = (pattern: Pattern) =>
  [...pattern.notes.values()].reduce((most, notes) => (notes.length > most.length ? notes : most), []);

/** Cómo se ve lo que suena de un canal con sus clips. */
export interface AudioLook { name: string; color: string; sample: SampleData; from: number; to: number; thumb?: string }

export interface PlaylistEvents {
  hint(text: string): void;
  /** Lleva la reproducción de la canción a ese paso. */
  seek(step: number): void;
  patternMenu(pattern: Pattern, x: number, y: number): void;
  /** Abre el lanzador. */
  launch(): void;
  /** Abre el dibujo de un clip de automatización. */
  editCurve(pattern: Pattern): void;
  /** Un clip de automatización para el último mando tocado, con su nombre. Sin ninguno, nada. */
  newCurve(): { name: string; make(): void } | undefined;
  /** Cómo se ve un clip de audio. `from` y `to`, el trozo que suena, en segundos del sample. */
  audio(player: Player): AudioLook;
  audioMenu(player: Player, x: number, y: number): void;
  /** Un sonido soltado en una pista: canal nuevo y su clip ahí. */
  drop(sound: Sound, track: number, start: number): void;
  /** Varios a la vez, cada uno en su pista desde esa. */
  dropAll(sounds: Promise<Sound[]>, track: number, start: number): void;
  /** Se ha metido tiempo en la canción en ese paso o, en negativo, se ha quitado. */
  shifted(from: number, by: number): void;
  /** A qué segundo suena ese paso, con los cambios de tempo. */
  timeOf(step: number): number;
  /** Cambia el tempo de la canción. */
  setBpm(bpm: number): void;
  /** Vuelve a grabar la entrada de audio en ese tramo. */
  redo(range: readonly [number, number]): void;
  practise(): void;
  sheet(): void;
  transpose(): void;
  follow: Following;
  /** La onda de los patrones: la de cada uno, si está calculada, y si se quieren ver. */
  waves: { get(): boolean; set(on: boolean): void; of(pattern: Pattern): PatternWave | undefined };
  /** Si ese canal se oye: si no está callado. */
  heard(player: Player): boolean;
}

export interface Playlist {
  el: HTMLElement;
  refresh(): void;
  /** Con `running`, está sonando. */
  setPosition(step: number, running?: boolean): void;
  /** Enciende en la lista los patrones y sonidos en los que empieza algo entre esos dos pasos de lo que suena. */
  light(from: number, to: number): void;
  chooseAll(): void;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

/** Dibujo de las notas de un patrón: una banda por canal y, dentro, más arriba las más agudas. `turns`, lo que se ve de él y dónde. */
export function preview(channels: Iterable<readonly PatternNote[]>, turns: { at: number; from: number; length: number }[], whole: number): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  let d = '';
  let band = 0;
  for (const notes of channels) {
    const pitches = notes.map((n) => n.note);
    const high = Math.max(...pitches);
    const row = 0.9 / (high - Math.min(...pitches) + 1);
    for (const { at, from, length } of turns) for (const n of notes) {
      if (n.start + n.length < from || n.start >= from + length) continue;
      d += `M${at + n.start - from} ${band + (high - n.note) * row}h${n.length || 0.8}v${Math.max(0.1, row * 0.8)}h-${n.length || 0.8}z`;
    }
    band++;
  }
  svg.setAttribute('viewBox', `0 0 ${whole} ${Math.max(1, band)}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', d);
  return svg;
}

/** La onda de lo que suena un patrón, en lo que enseña de él. */
function patternWave(wave: PatternWave, from: number, length: number, width: number, whole?: number): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'pattern-wave');
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', patternPath(wave, from, length, Math.max(8, Math.min(600, Math.round(width / 2))), whole));
  return svg;
}

/** El dibujo de un clip de automatización, en lo que enseña de su patrón (de 0 a 1; más, si se repite). */
function curveView({ points }: Curve, from: number, to: number, width: number, repeats?: boolean): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  const parts = Math.max(8, Math.min(400, Math.round(width / 3)));
  const place = (x: number) => (repeats ? x % 1 : Math.min(1, x));
  const d = Array.from({ length: parts + 1 }, (_, i) => `L${(i / parts).toFixed(4)} ${(1 - curveAt(points, place(from + (to - from) * i / parts))).toFixed(3)}`).join('');
  svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', `M0 1${d}V1z`);
  return svg;
}

/** La onda de un clip de audio, estirada a lo que ocupa. */
export function wave({ sample, from, to }: AudioLook, share: [number, number], width: number): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 1 1');
  svg.setAttribute('preserveAspectRatio', 'none');
  const [a, b] = share.map((x) => from + (to - from) * x);
  svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', wavePath(sample, a, b, Math.max(8, Math.min(600, Math.round(width / 2)))));
  return svg;
}

/** Un número para cada objeto que no cambia por dentro: distinto si es otro. */
const numbers = new WeakMap<object, number>();
let numbered = 0;
function numberOf(x: object): number {
  let n = numbers.get(x);
  if (n === undefined) numbers.set(x, n = ++numbered);
  return n;
}

/** Playlist: lista de patrones, regla, pistas y clips. */
export function createPlaylist(song: Song, { hint, seek, patternMenu, editCurve, newCurve, launch, follow, audio, audioMenu, drop, dropAll, shifted, timeOf, setBpm, redo, practise, sheet, transpose, heard, waves }: PlaylistEvents): Playlist {
  /** El canal que se coloca al dibujar, en vez del patrón elegido: el del último clip de audio pulsado. */
  let brush: Player | undefined;
  const loudness = (gain: number) => (gain > 0 ? `${gain > 1 ? '+' : ''}${(20 * Math.log10(gain)).toFixed(1)} dB` : '−∞ dB');
  /**
   * Los fundidos y el volumen de un clip de audio: lo que se queda fuera, oscurecido, y tres tiradores arriba. Los de las
   * esquinas se arrastran hacia dentro; el del centro, en vertical. Con doble clic, como de fábrica.
   */
  /** En un clip que dura más que su patrón: dónde empieza cada vuelta, y el botón que lo repite o no. */
  function turns(c: PatternClip, length: number): HTMLElement[] {
    if (length <= song.naturalLength(c)) return [];
    const lines = c.repeats ? song.turnsOf(c).slice(1).filter((_, __, all) => all.length * 4 < length * view.px).map((x) => {
      const line = make('i', 'clip-turn');
      line.style.left = `${(x.start - c.start) / length * 100}%`;
      return line;
    }) : [];
    if (length * view.px < 48) return lines;
    const button = make('button', 'clip-repeat');
    button.type = 'button';
    button.innerHTML = '<svg viewBox="0 0 16 16"><path d="M3.5 7.5A4.5 4.5 0 0 1 12 6M12.5 8.5A4.5 4.5 0 0 1 4 10M12.5 2.5V6H9M3.5 13.5V10H7"/></svg>';
    tag(tag(button, 'label', 'playlist.repeats'), 'title', 'playlist.repeats');
    button.setAttribute('aria-pressed', String(c.repeats === true));
    // La pulsación no es para el clip.
    button.onpointerdown = (e) => e.stopPropagation();
    button.onclick = () => {
      if (c.repeats) delete c.repeats;
      else c.repeats = true;
      song.edited();
    };
    return [...lines, button];
  }
  function envelope(c: AudioClip, length: number): (HTMLElement | SVGSVGElement)[] {
    const [fadeIn, fadeOut] = song.fades(c);
    const { gain = 1 } = c;
    const NS = 'http://www.w3.org/2000/svg';
    const shade = document.createElementNS(NS, 'svg');
    shade.setAttribute('class', 'clip-fades');
    shade.setAttribute('viewBox', '0 0 1 1');
    shade.setAttribute('preserveAspectRatio', 'none');
    const [a, b] = [fadeIn / length, 1 - fadeOut / length];
    if (fadeIn > 0 || fadeOut > 0) shade.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', `M0 1V0H${a}C${a / 2} 0 ${a / 2} 1 0 1zM1 1V0H${b}C${(1 + b) / 2} 0 ${(1 + b) / 2} 1 1 1z`);
    // Sin sitio para cogerlos, estorbarían al mover el clip.
    if (length * view.px < 48) return [shade];
    const handle = (which: 'fadeIn' | 'fadeOut' | 'gain', at: number, say: () => string, drag: (dx: number, dy: number) => void) => {
      const el = make('i', `clip-handle ${which}`);
      el.style.left = `${at * 100}%`;
      tag(el, 'title', `playlist.${which}`);
      el.onpointerdown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const [x, y] = [e.clientX, e.clientY];
        // El clip se vuelve a dibujar con cada cambio: quien escucha tiene que quedarse.
        const move = (now: PointerEvent) => {
          if (now.pointerId !== e.pointerId) return;
          drag((now.clientX - x) / view.px, now.clientY - y);
          song.edited();
          hint(say());
        };
        const end = (now: PointerEvent) => {
          if (now.pointerId !== e.pointerId) return;
          removeEventListener('pointermove', move);
          for (const type of ['pointerup', 'pointercancel'] as const) removeEventListener(type, end);
        };
        addEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, end);
      };
      el.ondblclick = (e) => {
        e.stopPropagation();
        delete c[which];
        song.edited();
      };
      return el;
    };
    const steps = (n: number) => t('unit.steps', { n: Number(n.toFixed(1)) });
    const fade = (which: 'fadeIn' | 'fadeOut', value: number, most: number) => {
      const to = Math.min(most, Math.max(0, value));
      if (to < 0.05) delete c[which];
      else c[which] = to;
    };
    return [
      shade,
      handle('fadeIn', a, () => `${t('playlist.fadeIn')}: ${steps(c.fadeIn ?? 0)}`, (dx) => fade('fadeIn', fadeIn + dx, length - fadeOut)),
      handle('gain', (a + b) / 2, () => `${t('playlist.gain')}: ${loudness(c.gain ?? 1)}`, (_, dy) => {
        // Un píxel, un cuarto de decibelio. Muy abajo, callado.
        const db = 20 * Math.log10(Math.max(gain, 1e-3)) - dy / 4;
        const to = db < -48 ? 0 : Math.min(MAX_CLIP_GAIN, 10 ** (db / 20));
        if (Math.abs(to - 1) < 0.015) delete c.gain;
        else c.gain = to;
      }),
      handle('fadeOut', b, () => `${t('playlist.fadeOut')}: ${steps(c.fadeOut ?? 0)}`, (dx) => fade('fadeOut', fadeOut - dx, length - fadeIn)),
      ...(gain !== 1 ? [make('b', 'clip-gain', loudness(gain))] : []),
    ];
  }
  /** De las tomas de una grabación, cuál es: por su pista, de arriba abajo. */
  const takeName = (c: AudioClip) => {
    if (!c.take) return '';
    const tracks = [...new Set(song.clips.flatMap((x) => (x.audio && x.take === c.take ? [x.track] : [])))].sort((a, b) => a - b);
    return ` · ${tracks.indexOf(c.track) + 1}`;
  };
  // Con un grupo plegado, sus pistas no tienen fila: cada fila es la pista que diga `shown`.
  let shown = song.shownTracks(TRACKS);
  let rowOf = new Map(shown.map((track, row) => [track, row]));
  const trackAt = (row: number) => shown[Math.min(shown.length - 1, Math.max(0, row))];
  const el = make('div', 'playlist');
  const picker = make('div', 'picker');
  /** Los sonidos de los clips de audio, detrás de los patrones en la lista. */
  let sounds: Player[] = [];
  const main = make('div', 'playlist-main');
  const { scroll, ruler, marks, heads, lanes, tools, bar, draw, setBars, setPosition, at, grid, onkeydown, chooseAll, selection } = createGridEditor<Clip>(view, {
    rows: TRACKS, follow, bars: (until) => barsUntil(song.markers, until), rowHeight: { mouse: 30, touch: 44 }, zooms: [1, 2, 4, 8, 16],
    snaps: [{ value: 16, label: 'snap.bar' }, { value: 4, label: 'snap.beat' }, { value: 1, label: 'snap.step' }],
    edge: 8, minLength: 1, end: Infinity, repeat: true, lengths: { label: 'length.bars', unit: 'bar' }, clipboard,
    model: {
      items: () => (shown.length === TRACKS ? song.clips : song.clips.filter((c) => rowOf.has(c.track))),
      read: (c) => ({ start: c.start, length: song.clipLength(c), row: rowOf.get(c.track) ?? 0 }),
      set(c, { start, length, row }) {
        if (start !== undefined) c.start = start;
        if (length !== undefined) song.resize(c, length);
        if (row !== undefined) c.track = trackAt(row);
      },
      clone: (c) => ({ ...c }),
      add(clips) {
        // Al deshacer, los patrones son otros objetos; y el de lo copiado puede haberse eliminado.
        const added = clips.flatMap((c): Clip[] => {
          if (c.audio) {
            const player = song.playerOf(c.audio.id);
            return player ? [{ ...c, audio: player }] : [];
          }
          const pattern = song.patterns.find((x) => x.id === c.pattern.id);
          return pattern ? [{ ...c, pattern }] : [];
        });
        song.clips.push(...added);
        return added;
      },
      remove(gone) { song.clips.splice(0, Infinity, ...song.clips.filter((c) => !gone.has(c))); },
      create(start, row) {
        // Debajo de la última que se ve no hay nada.
        if (row >= shown.length) return undefined;
        const track = shown[row];
        const clip: Clip = brush ? { audio: brush, track, start } : { pattern: song.current, track, start };
        song.clips.push(clip);
        return clip;
      },
      changed: () => song.edited(),
      key(c) {
        const length = song.clipLength(c);
        const off = `${song.mutedTracks.has(c.track)} ${c.muted === true}`;
        const place = `${c.start} ${length} ${rowOf.get(c.track)} ${off} ${view.px}`;
        if (c.audio) {
          const { name, color, sample, from, to, thumb } = audio(c.audio);
          return `${place} ${c.skip} ${c.audio.clipSeconds} ${c.audio.clipStretch} ${numberOf(sample)} ${from} ${to} ${color} ${name}${takeName(c)} ${thumb?.length} ${c.gain} ${song.fades(c)}`;
        }
        const { pattern } = c;
        const heard = pattern.curve ? undefined : waves.of(pattern);
        return `${place} ${heard ? numberOf(heard) : ''} ${c.offset} ${c.repeats} ${song.patternLength(pattern)} ${pattern.color ?? patternTint(pattern.id)} ${contents(pattern)} ${patternName(pattern)}`;
      },
      draw(c) {
        const length = song.clipLength(c);
        const sound = c.audio && audio(c.audio);
        const color = c.audio ? sound!.color : c.pattern.color ?? patternTint(c.pattern.id);
        const clip = make('div', 'clip');
        if (sound?.thumb) {
          const film = make('div', 'film');
          film.style.backgroundImage = `url(${sound.thumb})`;
          clip.append(make('span', '', sound.name), film);
        } else if (c.audio) {
          const handles = envelope(c, length);
          clip.append(make('span', handles.length > 1 ? 'aside' : '', `${sound!.name}${takeName(c)}`), wave(sound!, song.shareOf(c), length * view.px), ...handles);
        } else if (c.pattern.curve) {
          const whole = song.patternLength(c.pattern);
          clip.append(make('span', '', patternName(c.pattern)), curveView(c.pattern.curve, (c.offset ?? 0) / whole, ((c.offset ?? 0) + length) / whole, length * view.px, c.repeats), ...turns(c, length));
        } else {
          const wave = waves.of(c.pattern);
          const whole = song.patternLength(c.pattern);
          clip.append(make('span', '', patternName(c.pattern)), wave ? patternWave(wave, c.offset ?? 0, length, length * view.px, c.repeats ? whole : undefined)
            : preview([busiest(c.pattern)], song.turnsOf(c).map((x) => ({ at: x.start - c.start, from: x.offset ?? 0, length: x.length })), length), ...turns(c, length));
        }
        clip.classList.toggle('audio', c.audio !== undefined);
        Object.assign(clip.dataset, { start: c.start, length, track: c.track });
        clip.classList.toggle('light', color.startsWith('#') && isLight(color));
        clip.classList.toggle('off', song.mutedTracks.has(c.track) || c.muted === true);
        clip.classList.toggle('muted', c.muted === true);
        clip.style.setProperty('--tint', color);
        return clip;
      },
    },
    refresh: () => refresh(),
    spoken: { title: 'playlist', row: (row) => trackName(trackAt(row)), item: (c) => (c.audio ? `${audio(c.audio).name}${takeName(c)}` : patternName(c.pattern)) },
    picked(c) {
      if (c.audio === brush && (c.audio || c.pattern === song.current)) return;
      brush = c.audio;
      if (c.pattern && c.pattern !== song.current) song.select(c.pattern);
      else refresh();
    },
    press(hit, step) {
      if (tool === 'draw') return false;
      if (hit?.audio && hit.take && hit.muted && tool === 'mute') {
        song.chooseTake(hit);
      } else if (hit && tool === 'mute') {
        // Lo elegido va junto: todo como quede el pulsado.
        const muted = hit.muted !== true;
        for (const c of selection.has(hit) ? selection : [hit]) {
          if (muted) c.muted = true;
          else delete c.muted;
        }
        song.edited();
      } else if (hit && tool === 'unique') {
        if (hit.audio) hint(t('playlist.unique.audio'));
        else {
          const [made] = song.makeUnique([hit, ...(selection.has(hit) ? [...selection].filter((c) => c !== hit) : [])]);
          selection.clear();
          if (made.pattern && made.pattern !== hit.pattern) song.select(made.pattern);
          hint(t(made === hit ? 'playlist.unique.already' : 'playlist.unique.done', { name: made.pattern ? patternName(made.pattern) : '' }));
        }
      } else if (hit && tool === 'cut') {
        song.splitTakes(hit, grid(step, Math.round));
      }
      return true;
    },
    cursor: () => ({ draw: undefined, mute: 'pointer', cut: 'crosshair', unique: 'pointer' })[tool],
  });

  const toolButtons = TOOLS.map(({ tool: which, icon }) => {
    const b = make('button', 'tool');
    b.type = 'button';
    b.innerHTML = `<svg viewBox="0 0 16 16">${icon}</svg>`;
    tag(tag(b, 'label', `playlist.tool.${which}`), 'title', `playlist.tool.${which}`);
    b.onclick = () => {
      choose(which);
      b.blur();
    };
    return b;
  });
  const toolGroup = make('div', 'tool-group');
  toolGroup.setAttribute('role', 'group');
  tag(toolGroup, 'label', 'playlist.tools');
  toolGroup.append(...toolButtons);
  tools.prepend(toolGroup);
  // Las disposiciones: varias versiones de la canción con los mismos patrones.
  const arrangementName = (a: Arrangement) => a.name || t('arrangement.name', { n: song.arrangements.indexOf(a) + 1 });
  const arranged = make('button', 'select-box arrangement');
  arranged.type = 'button';
  arranged.setAttribute('aria-haspopup', 'menu');
  tag(tag(arranged, 'label', 'arrangement'), 'title', 'arrangement.tip');
  arranged.append(make('span'));
  arranged.onclick = () => {
    const { left, bottom } = arranged.getBoundingClientRect();
    const now = song.arrangement;
    openMenu(left, bottom, t('arrangement'), [[
      song.arrangements.map((a) => ({ label: arrangementName(a), checked: a === now, run: () => song.selectArrangement(a) })),
      [
        { label: t('arrangement.new'), run: () => { song.addArrangement(); } },
        { label: t('arrangement.copy'), run: () => { song.addArrangement(now); } },
        { label: t('marker.rename'), run: () => openName(arrangementName(now), t('accept'), left, bottom, (name) => song.nameArrangement(now, name === arrangementName(now) ? now.name : name)) },
        { label: t('menu.remove'), disabled: song.arrangements.length === 1, run: () => openConfirm(t('arrangement.remove', { name: arrangementName(now) }), t('remove'), left, bottom, () => song.removeArrangement(now)) },
      ],
    ]]);
    arranged.blur();
  };
  toolGroup.before(arranged);
  // Con un clip de automatización elegido, lo abre; si no, hace uno del último mando tocado.
  const editing = () => brush === undefined && song.current.curve !== undefined;
  const curveButton = make('button', 'tool');
  curveButton.type = 'button';
  curveButton.innerHTML = '<svg viewBox="0 0 16 16"><path d="M2 13C7 13 6 4 9 4s2 5 5 5"/><circle cx="2" cy="13" r="1.3"/><circle cx="14" cy="9" r="1.3"/></svg>';
  curveButton.onclick = () => {
    if (editing()) editCurve(song.current);
    else newCurve()?.make();
    curveButton.blur();
  };
  const launchButton = make('button', 'tool');
  launchButton.type = 'button';
  launchButton.innerHTML = '<svg viewBox="0 0 16 16"><path d="M2.5 2.5h4.5v4.5H2.5zM9 9h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM10 2.5l4 2.3-4 2.3z"/></svg>';
  tag(tag(launchButton, 'label', 'launcher'), 'title', 'launcher.open');
  launchButton.onclick = () => {
    launch();
    launchButton.blur();
  };
  const crossButton = make('button', 'tool');
  crossButton.type = 'button';
  crossButton.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1.5 4h4c4 0 5 8 9 8M1.5 12h4c4 0 5-8 9-8"/></svg>';
  tag(tag(crossButton, 'label', 'playlist.crossfade'), 'title', 'playlist.crossfade');
  crossButton.onclick = () => {
    song.crossfade = !song.crossfade;
    hint(t('playlist.crossfade'));
    crossButton.blur();
  };
  const waveButton = make('button', 'tool');
  waveButton.type = 'button';
  waveButton.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1.5 8h1.5M5 5v6M7.5 2.5v11M10 5.5v5M12.5 7v2M14.5 8h0"/></svg>';
  tag(tag(waveButton, 'label', 'playlist.waves'), 'title', 'playlist.waves.tip');
  waveButton.onclick = () => {
    waves.set(!waves.get());
    waveButton.blur();
  };
  toolGroup.after(curveButton, crossButton, waveButton, launchButton);
  function choose(next: Tool): void {
    tool = next;
    TOOLS.forEach(({ tool: which }, i) => toolButtons[i].setAttribute('aria-pressed', String(which === tool)));
    lanes.style.cursor = '';
    hint(t(`playlist.tool.${tool}`));
  }
  TOOLS.forEach(({ tool: which }, i) => toolButtons[i].setAttribute('aria-pressed', String(which === tool)));

  /** Lo elegido, en un patrón. */
  function join(): void {
    const made = song.joinClips([...selection]);
    if (!made) return hint(t('playlist.join.none'));
    selection.clear();
    selection.add(made);
    refresh();
    hint(t('playlist.join.done', { name: patternName(made.pattern) }));
  }
  const joinButton = (touch: boolean) => {
    const b = make('button', touch ? 'tool' : 'tool join');
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 16 16"><path d="M1.5 3h5v3h-5zM9.5 3h5v3h-5zM1.5 10.5h13v3h-13zM8 4v4.5M6.3 7 8 8.7 9.7 7"/></svg>';
    b.dataset.keys = 'Ctrl+G';
    b.onclick = () => {
      join();
      b.blur();
    };
    return tag(tag(b, 'label', 'playlist.join'), 'title', 'playlist.join');
  };
  // Con el dedo, junto a lo demás que se hace con lo elegido; con el ratón, con las herramientas.
  bar.append(joinButton(true));
  toolGroup.after(joinButton(false));
  main.append(tools, scroll, bar);
  main.onkeydown = (e) => {
    if (isMod(e) && !e.shiftKey && !e.altKey && letterOf(e) === 'g') {
      e.preventDefault();
      e.stopPropagation();
      return join();
    }
    if (isMod(e) && e.key === 'Delete' && markers.cut()) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    // Como en el teclado de notas, sin nada más pulsado: con el playlist delante, ganan las herramientas.
    const picked = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && TOOLS.find((x) => x.key === e.code);
    if (!picked) return onkeydown(e);
    e.preventDefault();
    e.stopPropagation();
    choose(picked.tool);
  };
  el.append(picker, main);

  /** Donde se para el tabulador. */
  let stop: HTMLButtonElement | undefined;
  const leds: HTMLButtonElement[] = Array.from({ length: TRACKS }, (_, track) => {
    const head = make('div', 'head');
    const led = make('button', 'led');
    led.type = 'button';
    tag(led, 'title', 'playlist.track', { n: track + 1 });
    led.onclick = () => song.toggleTrack(track);
    // El tabulador se para una vez en todas las pistas; plegar está también en su menú.
    led.onkeydown = (e) => {
      const to = moveIn(e, rowOf.get(track) ?? 0, shown.length, 'ArrowUp', 'ArrowDown');
      if (to === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      stop = leds[shown[to]];
      oneStop(leds, stop);
      stop.focus();
    };
    const fold = make('button', 'fold');
    fold.type = 'button';
    fold.tabIndex = -1;
    fold.innerHTML = '<svg viewBox="0 0 10 10"><path d="M2 3l3 4 3-4z"/></svg>';
    fold.onclick = () => song.foldTrack(track, !song.tracks.get(track)?.folded);
    head.append(fold, make('span', 'track-name'), led);
    tag(head, 'title', 'playlist.track.tip');
    // Nombre y color, como los de un canal.
    const rename = (x: number, y: number) => openRename({ name: trackName(track), color: song.tracks.get(track)?.color }, x, y, (name, color) => {
      const { child, folded } = song.tracks.get(track) ?? {};
      song.nameTrack(track, { name: name === t('track', { n: track + 1 }) ? '' : name, ...(color && { color }), ...(child && { child }), ...(folded && { folded }) });
    });
    onMenu(head, (x, y) => {
      const look = song.tracks.get(track);
      openMenu(x, y, trackName(track), [[
        [{ label: t('playlist.track.name'), run: () => rename(x, y) }],
        [
          { label: t('playlist.group'), disabled: track === 0 || look?.child === true, run: () => song.groupTrack(track, true) },
          { label: t('playlist.ungroup'), disabled: !look?.child, run: () => song.groupTrack(track, false) },
          { label: t(look?.folded ? 'playlist.unfold' : 'playlist.fold'), disabled: song.group(track).length === 0, run: () => song.foldTrack(track, !look?.folded) },
        ],
      ]]);
    });
    heads.append(head);
    return led;
  });
  const trackName = (track: number) => song.tracks.get(track)?.name || t('track', { n: track + 1 });

  /** Lo que se ve de un patrón, en un texto. Muchos clips son del mismo: se calcula una vez por repintado. */
  const written = new Map<Pattern, string>();
  function contents(pattern: Pattern): string {
    let text = written.get(pattern);
    if (text === undefined) {
      text = pattern.curve ? `${numberOf(pattern.curve.points)} ${song.patternLength(pattern)}` : busiest(pattern).map((n) => `${n.start},${n.length},${n.note}`).join(';');
      written.set(pattern, text);
    }
    return text;
  }
  /** La lista de la izquierda, como está pintada. */
  let picked = '';

  function refresh(): void {
    written.clear();
    shown = song.shownTracks(TRACKS);
    rowOf = new Map(shown.map((track, row) => [track, row]));
    const title = arrangementName(song.arrangement);
    if (arranged.firstElementChild!.textContent !== title) arranged.firstElementChild!.textContent = title;
    const fresh = editing() ? undefined : newCurve();
    curveButton.hidden = !editing() && !fresh;
    crossButton.setAttribute('aria-pressed', String(song.crossfade));
    waveButton.setAttribute('aria-pressed', String(waves.get()));
    // Sin clips de audio no hay nada que fundir.
    crossButton.hidden = !song.crossfade && !song.clips.some((c) => c.audio);
    for (const what of ['label', 'title'] as const) tag(curveButton, what, fresh ? 'curve.add' : 'curve.edit', { name: fresh?.name ?? '' });
    sounds = [...new Set(song.clips.flatMap((c) => (c.audio ? [c.audio] : [])))];
    if (brush && !song.playerOf(brush.id)) brush = undefined;
    if (brush && !sounds.includes(brush)) sounds.push(brush);
    const list = JSON.stringify([song.patterns.map((p) => [numberOf(p), patternName(p), p.color ?? patternTint(p.id), !brush && p === song.current]),
      sounds.map((s) => [numberOf(s), audio(s).name, audio(s).color, s === brush])]);
    if (list !== picked) picker.replaceChildren(...song.patterns.map((p) => {
      const b = make('button', 'pick', patternName(p));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!brush && p === song.current));
      b.style.setProperty('--tint', p.color ?? patternTint(p.id));
      b.onclick = () => {
        brush = undefined;
        song.select(p);
      };
      onMenu(b, (x, y) => patternMenu(p, x, y));
      return b;
    }), ...sounds.map((player) => {
      const { name, color } = audio(player);
      const b = make('button', 'pick audio', name);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(player === brush));
      b.style.setProperty('--tint', color);
      b.onclick = () => {
        brush = player;
        refresh();
      };
      onMenu(b, (x, y) => audioMenu(player, x, y));
      return b;
    }));
    picked = list;
    leds.forEach((led, track) => {
      const on = !song.mutedTracks.has(track);
      led.setAttribute('aria-pressed', String(on));
      const head = led.parentElement!;
      head.classList.toggle('off', !on);
      const name = trackName(track);
      const [fold, label] = head.children as unknown as [HTMLButtonElement, HTMLElement];
      if (label.textContent !== name) label.textContent = name;
      const { color, child, folded } = song.tracks.get(track) ?? {};
      head.hidden = !rowOf.has(track);
      head.classList.toggle('child', child === true);
      const inside = child ? 0 : song.group(track).length;
      fold.hidden = inside === 0;
      if (inside > 0) {
        fold.setAttribute('aria-expanded', String(!folded));
        tag(tag(fold, 'label', folded ? 'playlist.unfold' : 'playlist.fold'), 'title', folded ? 'playlist.unfold.tip' : 'playlist.fold', { n: inside });
      }
      head.classList.toggle('tinted', color !== undefined);
      if (color) head.style.setProperty('--tint', color);
      else head.style.removeProperty('--tint');
    });

    oneStop(leds, stop?.parentElement!.hidden ? undefined : stop);

    const end = song.clips.reduce((m, c) => Math.max(m, c.start + song.clipLength(c)), 0);
    setBars(Math.max(64, Math.ceil(end / STEPS / 16) * 16 + 16));
    markers?.refresh();
    draw();
  }

  /** Las luces puestas en la lista: solo las llevan los que están sonando, que cada una es una capa. */
  const lights = new Map<HTMLElement, HTMLElement>();
  function lightUp(c: Clip | { pattern: Pattern; audio?: undefined }): void {
    const sound = c.audio && song.playerOf(c.audio.id);
    const at = c.audio ? song.patterns.length + sounds.findIndex((s) => s === c.audio || s === sound) : song.patterns.indexOf(c.pattern);
    const el = picker.children[at] as HTMLElement | undefined;
    if (!el) return;
    let light = lights.get(el);
    if (!light) lights.set(el, light = el.appendChild(make('i', 'clip-light')));
    flash(light);
  }
  function light(from: number, to: number): void {
    for (const [on, light] of lights) {
      if (light.style.opacity !== '0' && on.isConnected) continue;
      light.remove();
      lights.delete(on);
    }
    if (song.mode === 'song') song.struck(from, to, heard).forEach(lightUp);
    else if (song.strikes(song.current, from, to, heard)) lightUp({ pattern: song.current });
  }

  const placeOf = (e: DragEvent): [number, number] => {
    const { step, row } = at(e);
    return [trackAt(row), Math.max(0, grid(step, Math.floor))];
  };
  dropSound(lanes, (sound, e) => drop(sound, ...placeOf(e)), (sounds, e) => dropAll(sounds, ...placeOf(e)));
  lanes.onpointerenter = () => hint(t('playlist.tip'));
  lanes.onpointerleave = () => hint('');

  /** Donde se empezó a elegir un tramo, si es lo que se está haciendo. */
  let picking: number | undefined;
  ruler.onpointerdown = (e) => {
    if (e.button !== 0) return;
    ruler.setPointerCapture(e.pointerId);
    picking = e.shiftKey ? Math.max(0, grid(at(e).step, Math.round)) : undefined;
    if (picking !== undefined) song.range = undefined;
    else seek(grid(at(e).step, Math.floor));
  };
  ruler.onpointermove = (e) => {
    if (picking !== undefined) {
      if (!ruler.hasPointerCapture(e.pointerId)) return;
      const to = Math.max(0, grid(at(e).step, Math.round));
      song.range = [Math.min(picking, to), Math.max(picking, to)];
      return;
    }
    const step = grid(at(e).step, Math.floor);
    const { time, hundredths } = clockText(timeOf(step));
    hint(`${t('ruler.at', { bar: barsUntil(song.markers, step + 1).at(-1)!.bar, time: `${time}.${hundredths}` })} · ${t('ruler.tip')}`);
    if (ruler.hasPointerCapture(e.pointerId) && step !== song.start) seek(step);
  };
  ruler.onpointerenter = () => hint(t('ruler.tip'));
  ruler.onpointerleave = () => hint('');

  const markers = createMarkers(song, {
    marks, ruler, hint, seek, shifted, timeOf, setBpm, redo, practise, sheet, transpose,
    barAt(step) {
      const bars = barsUntil(song.markers, step + 1);
      const { step: from, beats, unit } = bars[bars.length - 1];
      return [from, from + barSteps({ beats, unit })];
    },
    stepAt: (x, y) => grid(at({ clientX: x, clientY: y } as MouseEvent).step, Math.round),
  });
  setPosition(song.start);
  refresh();
  return { el, refresh, setPosition, light, chooseAll };
}
