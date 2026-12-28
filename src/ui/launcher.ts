import { boundary, Launcher, launchTracks, padKey, QUANTA, sceneAt, toPlaylist, type LaunchTrack, type Pad } from '../core/launcher.ts';
import type { LauncherOptions } from '../core/environment.ts';
import { orderTarget, type Order } from '../core/midi/links.ts';
import type { Player, Song } from '../core/song.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { labelled } from './drag-value.ts';
import { isLight } from './forms.ts';
import { patternName } from './names.ts';
import { noteName } from '../core/note-name.ts';
import { preview, wave, type AudioLook } from './playlist.ts';
import { createSelect } from './select.ts';
import { patternTint } from './theme.ts';
import { frontWindow } from './window.ts';

/** Las pistas del playlist. */
const TRACKS = 100;
/** Lo que tarda en llegar al audio lo que se lanza, en segundos: más cerca, entra en el siguiente. */
export const REACH = 0.06;
const QUANTUM_NAMES: Record<(typeof QUANTA)[number], { label: Key; n: number }> = {
  4: { label: 'launcher.beat', n: 1 }, 16: { label: 'pattern.bar', n: 1 }, 32: { label: 'pattern.bars', n: 2 }, 64: { label: 'pattern.bars', n: 4 },
};

/** La nota del primer botón: donde empiezan los pads de los equipos. */
const FIRST_PAD = 36;
/** Las teclas del ordenador, por orden, de arriba abajo. Por su sitio, no por su letra. */
const KEYS = [...'1234567890QWERTYUIOPASDFGHJKLZXCVBNM'];
const CODES = KEYS.map((k) => (/\d/.test(k) ? `Digit${k}` : `Key${k}`));
/** Las escenas que se lanzan sin ratón: con Mayús y su número, o enlazadas a un equipo (`scene1`…). */
const SCENES = 8;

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
  songMode(): void;
  options: { get(): LauncherOptions; set(change: Partial<LauncherOptions>): void };
  /** Cómo se ve un canal con sus clips de audio. */
  audio(player: Player): AudioLook;
}

export interface LauncherView {
  el: HTMLElement;
  /** Tras cambiar los patrones o el playlist. */
  refresh(): void;
  /** Una vez por fotograma mientras suena. */
  tick(): void;
  /** Calla todo lo que suena, a compás. */
  silence(): void;
  /** Ha llegado esa nota de un equipo MIDI. Devuelve si era de un botón. */
  hit(note: number): boolean;
  /** Lanza una escena, por su lugar. */
  scene(place: number): void;
  destroy(): void;
}

export interface Performance { launcher: Launcher; end: number }
/** El botón que pasa lo último tocado al playlist, en modo canción, para oírlo con el botón de reproducir. */
export function keepButton({ song, hint, halt, songMode }: LauncherHost, get: () => Performance | undefined, kept: () => void): HTMLButtonElement {
  return tag(keyButton('launcher.keep', () => {
    if (song.live) halt();
    const done = get();
    if (!done) return;
    kept();
    const made = toPlaylist(song, done.launcher, done.end);
    song.nameArrangement(made, t('launcher.performance'));
    songMode();
    hint(t('launcher.kept', { name: made.name }));
  }), 'title', 'launcher.keep.tip');
}

/** Los patrones y los clips de audio como botones, uno por pista a la vez, que entran y salen a compás. */
export function createLauncher(host: LauncherHost): LauncherView {
  const { song, options } = host;
  /** Lo último que se tocó, para llevarlo al playlist, y hasta dónde. */
  let done: Performance | undefined;
  const pads: { track: number; pad: Pad; el: HTMLElement; press(): void; shown?: string }[] = [];
  const rows = div('launch-rows');
  const scenes = div('launch-scenes');
  const keep = keepButton(host, () => done, () => { done = undefined; });
  const quantum = labelled('launcher.every', createSelect('launcher.every', QUANTA.map((value) => (
    { value, label: QUANTUM_NAMES[value].label, args: { n: QUANTUM_NAMES[value].n } })), () => options.get().every, (every) => options.set({ every })));
  quantum.refresh();
  const silence = () => change((l, at) => l.stopAll(at));
  const stopAll = keyButton('launcher.stopAll', silence);
  stopAll.dataset.target = orderTarget('silence');

  /** Hace algo con lo que suena, en el siguiente compás. Parado, arranca y entra ya. */
  function change(what: (launcher: Launcher, at: number, now: number) => void, starts = false): void {
    if (song.live) {
      const now = host.now();
      what(song.live, boundary(now, options.get().every, REACH / host.stepSeconds()), now);
      song.edited();
      tick();
    } else if (starts) {
      const launcher = new Launcher();
      what(launcher, 0, 0);
      host.report(host.play(launcher));
    }
  }

  const devices = checkButton('launcher.pads', () => options.get().pads, (pads) => {
    options.set({ pads });
    devices.refresh();
    el.toggleAttribute('data-notes', pads);
  });
  tag(devices.el, 'title', 'launcher.pads.tip', { from: noteName(FIRST_PAD) });
  devices.refresh();

  function button(track: number, pad: Pad): HTMLElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pad';
    const look = pad.audio && host.audio(pad.audio);
    const color = look ? look.color : pad.pattern!.color ?? patternTint(pad.pattern!.id);
    el.style.setProperty('--tint', color);
    el.classList.toggle('light', color.startsWith('#') && isLight(color));
    const name = document.createElement('span');
    name.textContent = look ? look.name : patternName(pad.pattern!);
    const note = document.createElement('i');
    note.textContent = FIRST_PAD + pads.length <= 127 ? noteName(FIRST_PAD + pads.length) : '';
    const key = document.createElement('kbd');
    key.textContent = KEYS[pads.length] ?? '';
    if (look) el.append(name, wave(look, song.shareOf(pad), 90), note, key);
    else {
      const busiest = [...pad.pattern!.notes.values()].reduce((a, b) => (b.length > a.length ? b : a), []);
      el.append(name, preview([busiest], [{ at: 0, from: 0, length: song.patternLength(pad.pattern!) }], song.patternLength(pad.pattern!)), note, key);
    }
    const press = () => change((l, at, now) => l.press(track, pad, now, at), true);
    el.onclick = () => {
      press();
      el.blur();
    };
    pads.push({ track, pad, el, press });
    return el;
  }

  function row({ track, pads }: LaunchTrack): HTMLElement {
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
    return div('launch-row', stop, title, div('launch-pads', ...pads.map((p) => button(track, p))));
  }

  /** De lo que depende el dibujo de un botón. */
  function looks({ audio, pattern: p }: Pad): unknown[] {
    if (!audio) return [p!.name, p!.color, song.patternLength(p!), [...p!.notes.values()].map((n) => n.length)];
    const { name, color, from, to } = host.audio(audio);
    return [name, color, from, to, audio.clipSeconds];
  }
  /** Lo que se ve ahora: se rehace solo si cambia, que se avisa con cada nota que se toca en el patrón. */
  let shown = '';
  function refresh(): void {
    const tracks = launchTracks(song.clips, song.patterns, TRACKS);
    const now = JSON.stringify([tracks.map(({ track, pads }) => [track, song.tracks.get(track)?.name, pads.map((p) => [padKey(p), ...looks(p)])]), song.markers]);
    if (now === shown) return tick();
    shown = now;
    pads.length = 0;
    rows.replaceChildren(...tracks.map(row));
    // Una escena por marcador de sitio: todo lo que suena ahí en el playlist, de una vez.
    const places = song.markers.filter((m) => m.kind === 'jump' || m.kind === 'loop');
    scenes.hidden = places.length === 0;
    scenes.replaceChildren(...places.map((m, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'key';
      b.textContent = m.name || t(m.kind === 'loop' ? 'marker.loop' : 'marker.jump');
      if (i < SCENES) {
        b.dataset.target = orderTarget(`scene${i + 1}` as Order);
        const key = document.createElement('kbd');
        key.append(tag(document.createElement('span'), 'text', 'key.shift'), `+${i + 1}`);
        b.append(key);
        b.setAttribute('aria-keyshortcuts', `Shift+${i + 1}`);
      }
      b.onclick = () => change((l, at, now) => {
        const scene = sceneAt(song.clips, m.step, (c) => song.clipLength(c));
        for (const { track } of tracks) {
          const pad = scene.get(track);
          if (!pad) l.stop(track, at);
          else if (l.stateOf(track, pad, now) !== 'playing') l.launch(track, pad, at);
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
    if (live?.used) done = { launcher: live, end: Math.max(now, 1) };
    for (const p of pads) {
      const state = live?.stateOf(p.track, p.pad, now) ?? '';
      if (state === p.shown) continue;
      p.shown = state;
      p.el.dataset.state = state;
      p.el.setAttribute('aria-pressed', String(state === 'playing' || state === 'leaving'));
    }
    if (keep.disabled !== !done) keep.disabled = !done;
  }

  const sceneButton = (place: number) => {
    const b = scenes.children[place] as HTMLElement | undefined;
    return b && (() => b.click());
  };
  const onKey = (e: KeyboardEvent) => {
    const place = CODES.indexOf(e.code);
    const press = e.shiftKey ? place < SCENES && sceneButton(place) : pads[place]?.press;
    // Con el playlist delante, las letras son sus herramientas.
    if (!press || e.ctrlKey || e.metaKey || e.altKey || frontWindow() === 'playlist' || !el.checkVisibility()) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
    e.stopImmediatePropagation();
    if (!e.repeat) press();
  };
  addEventListener('keydown', onKey, true);

  const about = tag(document.createElement('p'), 'text', 'launcher.tip');
  about.className = 'dim';
  const el = div('launcher', div('line launch-tools', quantum.el, stopAll, keep, devices.el), scenes, rows, about);
  el.toggleAttribute('data-notes', options.get().pads);
  refresh();
  return {
    el, refresh, tick, silence,
    destroy: () => removeEventListener('keydown', onKey, true),
    hit(note) {
      const pad = options.get().pads ? pads[note - FIRST_PAD] : undefined;
      pad?.press();
      return pad !== undefined;
    },
    scene: (place) => sceneButton(place)?.(),
  };
}
