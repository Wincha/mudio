import { boundary, Launcher, launchTracks, QUANTA, sceneAt, type LaunchTrack } from '../core/launcher.ts';
import type { Arrangement, Pattern, Song } from '../core/song.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { labelled } from './drag-value.ts';
import { isLight } from './forms.ts';
import { patternName } from './names.ts';
import { preview } from './playlist.ts';
import { createSelect } from './select.ts';
import { patternTint } from './theme.ts';

/** Las pistas del playlist. */
const TRACKS = 100;
/** Lo que tarda en llegar al audio lo que se lanza, en segundos: más cerca, entra en el siguiente. */
const REACH = 0.06;
const QUANTUM_NAMES: Record<(typeof QUANTA)[number], { label: Key; n: number }> = {
  4: { label: 'launcher.beat', n: 1 }, 16: { label: 'pattern.bar', n: 1 }, 32: { label: 'pattern.bars', n: 2 }, 64: { label: 'pattern.bars', n: 4 },
};

/** Cada cuánto entra lo que se lanza, hasta que se recarga la página. */
let every: number = 16;

export interface LauncherHost {
  song: Song;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** El paso del transporte que se está calculando. */
  now(): number;
  /** El que se oye. */
  heard(): number;
  stepSeconds(): number;
  /** Arranca el transporte desde cero con lo que se lance en él. */
  play(launcher: Launcher): Promise<void>;
  halt(): void;
}

export interface LauncherView {
  el: HTMLElement;
  /** Tras cambiar los patrones o el playlist. */
  refresh(): void;
  /** Una vez por fotograma mientras suena. */
  tick(): void;
}

/** Lo tocado, como una disposición nueva: lo que había en el playlist se queda en la suya. */
function toPlaylist(song: Song, launcher: Launcher, end: number): Arrangement {
  const made = song.addArrangement();
  song.clips.push(...launcher.clips(song.patterns, 0, end, (p) => song.patternLength(p))
    .map((c) => (c.start + song.clipLength(c) > end ? { ...c, length: end - c.start } : c)));
  song.edited();
  return made;
}

/** Los patrones como botones, uno por pista a la vez, que entran y salen a compás. */
export function createLauncher(host: LauncherHost): LauncherView {
  const { song, hint } = host;
  /** Lo último que se tocó, para llevarlo al playlist, y hasta dónde. */
  let played: { launcher: Launcher; end: number } | undefined;
  const pads: { track: number; pattern: Pattern; el: HTMLElement; shown?: string }[] = [];
  const rows = div('launch-rows');
  const scenes = div('launch-scenes');
  const keep = keyButton('launcher.keep', () => {
    if (song.live) host.halt();
    if (!played) return;
    const made = toPlaylist(song, played.launcher, played.end);
    played = undefined;
    song.nameArrangement(made, t('launcher.performance'));
    hint(t('launcher.kept', { name: made.name }));
  });
  tag(keep, 'title', 'launcher.keep.tip');
  const quantum = labelled('launcher.every', createSelect('launcher.every', QUANTA.map((value) => (
    { value: value as number, label: QUANTUM_NAMES[value].label, args: { n: QUANTUM_NAMES[value].n } })), () => every, (value) => { every = value; }));
  quantum.refresh();
  const stopAll = keyButton('launcher.stopAll', () => change((l, at) => l.stopAll(at)));

  /** Hace algo con lo que suena, en el siguiente compás. Parado, arranca y entra ya. */
  function change(what: (launcher: Launcher, at: number, now: number) => void, starts = false): void {
    if (song.live) {
      const now = host.now();
      what(song.live, boundary(now, every, REACH / host.stepSeconds()), now);
      song.edited();
      tick();
    } else if (starts) {
      const launcher = new Launcher();
      what(launcher, 0, 0);
      host.report(host.play(launcher));
    }
  }

  function pad(track: number, pattern: Pattern): HTMLElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pad';
    const color = pattern.color ?? patternTint(pattern.id);
    el.style.setProperty('--tint', color);
    el.classList.toggle('light', color.startsWith('#') && isLight(color));
    const name = document.createElement('span');
    name.textContent = patternName(pattern);
    const busiest = [...pattern.notes.values()].reduce((a, b) => (b.length > a.length ? b : a), []);
    el.append(name, preview([busiest], 0, song.patternLength(pattern)));
    el.onclick = () => {
      change((l, at, now) => l.press(track, pattern, now, at), true);
      el.blur();
    };
    pads.push({ track, pattern, el });
    return el;
  }

  function row({ track, patterns }: LaunchTrack): HTMLElement {
    const look = song.tracks.get(track);
    const stop = document.createElement('button');
    stop.type = 'button';
    stop.className = 'launch-stop';
    const name = look?.name || t('track', { n: track + 1 });
    tag(tag(stop, 'label', 'launcher.stop', { name }), 'title', 'launcher.stop', { name });
    stop.onclick = () => change((l, at) => l.stop(track, at));
    const title = document.createElement('span');
    title.className = 'launch-name';
    title.textContent = name;
    return div('launch-row', stop, title, div('launch-pads', ...patterns.map((p) => pad(track, p))));
  }

  /** Lo que se ve ahora: se rehace solo si cambia, que se avisa con cada nota que se toca en el patrón. */
  let shown = '';
  function refresh(): void {
    const tracks = launchTracks(song.clips, song.patterns, TRACKS);
    const now = JSON.stringify([tracks.map(({ track, patterns }) => [track, song.tracks.get(track)?.name, patterns.map((p) => [p.id, p.name, p.color, song.patternLength(p), [...p.notes.values()].map((n) => n.length)])]), song.markers]);
    if (now === shown) return tick();
    shown = now;
    pads.length = 0;
    rows.replaceChildren(...tracks.map(row));
    // Una escena por marcador de sitio: todo lo que suena ahí en el playlist, de una vez.
    const places = song.markers.filter((m) => m.kind === 'jump' || m.kind === 'loop');
    scenes.hidden = places.length === 0;
    scenes.replaceChildren(...places.map((m) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.textContent = m.name || t(m.kind === 'loop' ? 'marker.loop' : 'marker.jump');
      b.onclick = () => change((l, at, now) => {
        const scene = sceneAt(song.clips, m.step, (c) => song.clipLength(c));
        for (const { track } of tracks) {
          const pattern = scene.get(track);
          if (!pattern) l.stop(track, at);
          else if (l.stateOf(track, pattern, now) !== 'playing') l.launch(track, pattern, at);
        }
      }, true);
      return b;
    }));
    tick();
  }

  function tick(): void {
    const { live } = song;
    const now = live ? host.heard() : 0;
    // Parado, lo tocado queda a mano; hasta donde se oyó.
    if (live?.used) played = { launcher: live, end: Math.max(now, 1) };
    for (const p of pads) {
      const state = live?.stateOf(p.track, p.pattern, now) ?? '';
      if (state === p.shown) continue;
      p.shown = state;
      p.el.dataset.state = state;
      p.el.setAttribute('aria-pressed', String(state === 'playing' || state === 'leaving'));
    }
    if (keep.disabled !== !played) keep.disabled = !played;
  }

  const about = tag(document.createElement('p'), 'text', 'launcher.tip');
  about.className = 'dim';
  const el = div('launcher', div('line launch-tools', quantum.el, stopAll, keep), scenes, rows, about);
  refresh();
  return { el, refresh, tick };
}
