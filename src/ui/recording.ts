import type { AudioOutput } from '../engines/audio-system.ts';
import type { Channel } from '../core/channel.ts';
import { BACKS, RECORD_BARS, RECORD_SNAPS, RECORD_WHAT, type RecordOptions } from '../core/environment.ts';
import type { TakeLoop } from '../core/audio-take.ts';
import type { Knobs } from '../core/knobs.ts';
import type { HeardClock } from '../core/live-clock.ts';
import type { Metronome } from '../core/metronome.ts';
import { DEFAULT_VELOCITY, MAX_STEPS, STEPS } from '../core/notes.ts';
import { NoteRecorder } from '../core/recorder.ts';
import { ScoreLog, type PlayedTake } from '../core/score-log.ts';
import type { Pattern, Player, Song } from '../core/song.ts';
import type { Transport } from '../core/transport.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { patternName } from './names.ts';
import { openMenu, openPopup } from './popup.ts';
import { createSelect } from './select.ts';

export interface RecordingHost {
  ctx: AudioOutput;
  heard: HeardClock;
  transport: Transport;
  song: Song;
  metronome: Metronome;
  knobs: Knobs;
  /** Cómo se graba. Se cambia el objeto y se avisa con `saved`. */
  options: RecordOptions;
  saved(): void;
  selected(): Channel | undefined;
  /** Si ese canal sigue en el rack. */
  has(channel: Channel): boolean;
  /** Empieza a reproducir, tras esos segundos. */
  play(delay: number, from?: number): void;
  /** Para. */
  halt(): void;
  patternMode(): void;
  songMode(): void;
  /** Empieza a guardar la entrada de audio. Sin ninguna pista que la escuche, nada. */
  capture(): AudioCapture | undefined;
  /** Grabar a un archivo lo que sale. */
  tape: { readonly on: boolean; toggle(): void };
  /** Enseña los movimientos grabados. */
  openEvents(): void;
  /** Todo lo que cambie mientras tanto se deshace de una vez. */
  hold(on: boolean): void;
  hint(text: string): void;
  /** Se ha pedido grabar mientras se lanza en directo, que ya queda apuntado. */
  live(): void;
}

/** Una grabación de la entrada en marcha. */
export interface AudioCapture {
  /**
   * Termina, y pone lo grabado desde ese instante del contexto en ese paso de la canción. En bucle, cada vuelta es una toma.
   * `over`, el patrón que daba vueltas debajo: el paso es suyo, y queda también en la canción.
   */
  finish(time: number, step: number, loop?: TakeLoop, over?: Pattern, redo?: RedoneTake): void;
  /** Si ese canal suena por las pistas que se graban: es lo que se sustituye al volver a grabar un tramo. */
  replaces(channel: Player): boolean;
}
/** El tramo que se vuelve a grabar: dónde empieza, los pasos y los segundos que dura, y los que se han grabado antes. */
export interface RedoneTake { start: number; length: number; seconds: number; skip: number }

/** Pasos que se oyen antes del tramo que se vuelve a grabar, para entrar cantando. */
const LEAD = 2 * STEPS;
/** Segundos que se sigue grabando después: lo que entra llega tarde, y así se puede estirar el clip. */
const TAIL = 0.5;

/** Pasos que se deja seguir a la canción mientras se graba audio: que no dé la vuelta. */
const NEVER_ENDS = 1e5;

export type Recording = ReturnType<typeof createRecording>;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function make<K extends keyof HTMLElementTagNameMap>(name: K, className: string, ...children: Node[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(name);
  el.className = className;
  el.append(...children);
  return el;
}

/** Botones seguidos de los que siempre hay uno elegido. */
function choices<T>(label: Key, all: readonly T[], name: (value: T) => string, get: () => T, set: (value: T) => void): HTMLElement {
  const row = make('div', 'capsule');
  row.setAttribute('role', 'group');
  tag(row, 'label', label);
  const refresh = () => [...row.children].forEach((b, i) => b.setAttribute('aria-pressed', String(all[i] === get())));
  for (const value of all) {
    const b = row.appendChild(document.createElement('button'));
    b.type = 'button';
    b.textContent = name(value);
    b.onclick = () => {
      set(value);
      refresh();
    };
  }
  refresh();
  return make('div', 'record-row', tag(document.createElement('span'), 'text', label), row);
}

/** Grabar lo que se toca y los mandos que se mueven, con el botón de la consola o desde el piano roll, y el metrónomo. */
export function createRecording(host: RecordingHost) {
  const { ctx, heard, transport, song, metronome, knobs, options } = host;
  const button = $<HTMLButtonElement>('record');
  const click = $<HTMLButtonElement>('metronome');
  let active = false;
  /** Nada si solo se graban los mandos. */
  let notes: NoteRecorder<Channel> | undefined;
  /** La entrada de audio que se graba, y dónde empieza. */
  let audio: { capture: AudioCapture; time: number; step: number; loop?: TakeLoop; over?: Pattern; redo?: RedoneTake; until?: number } | undefined;
  /** Desde el piano roll: solo el canal elegido, y con el fondo que se haya dicho. */
  let solo = false;
  /** Lo que se toca sin estar grabando. */
  const log = new ScoreLog<Channel>();
  const rollButtons = new Set<HTMLButtonElement>();

  const now = (wall = performance.now()) => transport.positionAt(heard.at(wall));

  function refresh(): void {
    const on = active;
    button.setAttribute('aria-pressed', String(on));
    document.documentElement.toggleAttribute('data-recording', on);
    for (const b of rollButtons) {
      if (!b.isConnected) rollButtons.delete(b);
      b.setAttribute('aria-pressed', String(on && solo));
    }
    click.setAttribute('aria-pressed', String(options.metronome));
    metronome.beside = options.beside;
    metronome.on = on && solo ? options.back !== 'loop' : options.metronome;
    song.alone = on && solo && options.back === 'click' ? host.selected() : undefined;
  }

  /** Con `redo`, solo ese tramo de la canción, desde un poco antes. */
  async function start(inRoll: boolean, redo?: readonly [number, number]): Promise<void> {
    if (song.live) return host.live();
    const channel = host.selected();
    const withAudio = redo !== undefined || (!inRoll && options.what === 'audio');
    const withNotes = !withAudio && (inRoll || options.what !== 'knobs');
    if (active || (withNotes && !channel)) return;
    await ctx.resume();
    if (active) return;
    const capture = withAudio ? host.capture() : undefined;
    if (withAudio && !capture) return host.hint(t('record.noInput'));
    // Con una base en el patrón y nada en la canción, encima de lo que se está oyendo. Si no, con la canción.
    const over = withAudio && !redo && song.mode === 'pattern' && song.clips.length === 0 && [...song.current.notes.values()].some((n) => n.length > 0)
      ? song.current : undefined;
    if (withAudio && !over) host.songMode();
    if (inRoll) host.patternMode();
    solo = inRoll;
    host.hold(true);
    if (redo) {
      if (transport.playing) host.halt();
      song.redo = { range: redo, mine: capture!.replaces };
    }
    const playing = transport.playing;
    const bars = withAudio && !redo ? options.bars * STEPS : 0;
    // Los compases elegidos, desde el principio del que toque. Si ya hay un bucle, ese.
    if (bars > 0 && !over && !song.takeLoop(0)) {
      const at = playing ? song.indexAt(Math.ceil(now())) : song.playFrom(song.start);
      const first = Math.floor(at / STEPS) * STEPS;
      song.takeLap = [first, first + bars];
    }
    // Una canción sin nada duraría un compás: se deja sitio para tocar.
    const empty = song.mode === 'song' && song.clips.length === 0;
    song.least = over ? 0 : withAudio ? (song.takeLoop(0) ? 0 : NEVER_ENDS) : options.bars * STEPS || (empty ? MAX_STEPS : 0);
    if (!playing) {
      const stepSeconds = 15 / transport.pace;
      const early = redo && Math.max(0, redo[0] - LEAD);
      // Con compases de antes, ya se sabe cuándo entrar.
      const count = options.countIn && (!redo || redo[0] < STEPS) ? STEPS * stepSeconds : 0;
      host.play(count, early);
      if (count > 0) metronome.count(transport.segment!.time, stepSeconds);
    }
    const from = playing ? now() : transport.segment!.step;
    // Después de arrancar, que termina lo que se estuviera grabando.
    active = true;
    if (capture) {
      // En un paso entero, como cualquier clip.
      const step = Math.ceil(from);
      const index = song.indexAt(step);
      audio = { capture, step: index, time: transport.timeAt(step), loop: over ? bars > 0 ? lapsOver(over, index, bars) : undefined : song.takeLoop(index), over };
      if (redo) {
        const [begins, ends] = redo.map((at) => transport.timeAt(step + at - index));
        audio.redo = { start: redo[0], length: redo[1] - redo[0], seconds: ends - begins, skip: begins - audio.time };
        audio.until = transport.positionAt(ends + TAIL);
      }
    }
    if (!inRoll && !withAudio && options.what !== 'notes') knobs.record(from);
    if (withNotes) recordNotes(from);
    refresh();
    host.hint(redo ? t('record.now.redo') : withAudio ? t('record.now.audio') : withNotes ? t('record.now', { channel: channel!.name }) : t('record.now.knobs'));
  }

  /** Las vueltas sobre un patrón que se repite: enteras, para que la base caiga siempre igual. Los pasos, de la canción. */
  function lapsOver(pattern: Pattern, from: number, bars: number): TakeLoop {
    const turn = song.patternLength(pattern);
    const steps = Math.ceil(bars / turn) * turn;
    const seconds = 15 / transport.pace;
    return { start: song.start, end: song.start + steps, first: (steps - from) * seconds, lap: steps * seconds };
  }

  function recordNotes(from: number): void {
    const inSong = song.mode === 'song' ? song.recordClips() : undefined;
    notes = new NoteRecorder<Channel>({
      from, snap: options.snap,
      index: (step) => song.indexAt(step), length: () => song.length,
      add(to, note) {
        if (inSong) return inSong(to, note);
        to.notes.push(note);
        to.edited();
      },
    });
  }

  /** Deja de grabar, sin parar la música. Hay que llamarlo antes de parar el transporte. */
  function stop(): void {
    if (!active) return;
    active = false;
    notes?.finish(now());
    notes = undefined;
    knobs.finish();
    solo = false;
    metronome.silence();
    song.least = 0;
    song.takeLap = undefined;
    song.redo = undefined;
    refresh();
    host.hold(false);
    audio?.capture.finish(audio.time, audio.step, audio.loop, audio.over, audio.redo);
    audio = undefined;
  }

  const takes = () => log.takes(performance.now(), host.has);
  /**
   * Pone como notas lo que se tocó sin grabar. En el patrón elegido, si ahí no pisa nada ni lo alarga; si no, en uno nuevo.
   */
  function recover(take: PlayedTake<Channel>): void {
    const played = take.notes(15000 / transport.pace, options.snap);
    const { current } = song;
    const own = [...current.notes.values()];
    const empty = !current.curve && current.lanes.size === 0 && own.every((n) => n.length === 0);
    // Encima de lo demás del patrón, en el compás en que se tocó.
    const lap = !empty && song.mode === 'pattern' ? take.lap : 0;
    const end = lap + Math.max(...[...played.values()].flat().map((n) => n.start + (n.length || 1 / 24)));
    const room = current.length ?? (empty ? MAX_STEPS : song.patternLength(current));
    const fits = !current.curve && end <= room && [...played.keys()].every((c) => c.notes.length === 0);
    host.hold(true);
    if (!fits) song.select(song.addPattern());
    for (const [channel, notes] of played) channel.setNotes(notes.map((n) => ({ ...n, start: n.start + (fits ? lap : 0) })));
    host.hold(false);
    host.hint(t('record.recovered', { n: [...played.values()].flat().length, pattern: patternName(song.current) }));
  }
  /** Con más de una toma, pregunta cuál. */
  function openTakes(x: number, y: number): void {
    const all = takes();
    if (all.length === 0) return host.hint(t('record.nothingPlayed'));
    if (all.length === 1) return recover(all[0]);
    const ago = (s: number) => (s < 60 ? t('record.agoSeconds', { n: Math.round(s) }) : t('record.agoMinutes', { n: Math.round(s / 60) }));
    openMenu(x, y, t('record.recover'), [[all.map((take) => ({ label: t('record.played', { n: take.count, ago: ago(take.ago) }), run: () => recover(take) }))]]);
  }

  const toggle = (inRoll = false) => (active ? stop() : void start(inRoll));

  function check(label: Key, key: 'metronome' | 'beside' | 'countIn'): HTMLElement {
    const input = make('input', '');
    input.type = 'checkbox';
    input.checked = options[key];
    input.onchange = () => {
      options[key] = input.checked;
      host.saved();
      refresh();
    };
    return make('label', 'check', input, tag(document.createElement('span'), 'text', label));
  }

  /** Cómo grabar, y empezar. */
  function openPanel(): void {
    const begin = make('button', 'key primary');
    begin.type = 'button';
    tag(begin, 'text', 'record.start');
    const events = make('button', 'key');
    events.type = 'button';
    tag(events, 'text', 'events.open');
    const back = make('button', 'key');
    back.type = 'button';
    back.dataset.keys = 'Alt+Shift+R';
    back.disabled = takes().length === 0;
    tag(tag(back, 'text', 'record.recover'), 'title', 'record.recover.tip');
    const tape = make('button', 'key');
    tape.type = 'button';
    tag(tag(tape, 'text', host.tape.on ? 'record.tape.stop' : 'record.tape'), 'title', 'record.tape.tip');
    const set = <K extends 'what' | 'snap' | 'bars'>(key: K) => (value: RecordOptions[K]) => {
      options[key] = value;
      host.saved();
    };
    const fraction = (v: number) => (v === 0 ? t('snap.free') : { 0.25: '¼', 0.5: '½' }[v] ?? String(v));
    // Con audio, las notas no pintan nada, y cada vuelta es una toma.
    const snap = choices('record.snap', RECORD_SNAPS, fraction, () => options.snap, set('snap'));
    const bars = make('div', '');
    const fit = () => {
      const sound = options.what === 'audio';
      snap.hidden = sound;
      bars.replaceChildren(choices(sound ? 'record.takeBars' : 'record.bars', RECORD_BARS,
        (v) => (v === 0 ? t(sound ? 'record.takeBars.off' : 'record.bars.auto') : String(v)), () => options.bars, set('bars')));
    };
    const panel = make('div', 'record-panel', tag(document.createElement('strong'), 'text', 'record'),
      choices('record.what', RECORD_WHAT, (v) => t(`record.what.${v}`), () => options.what, (v) => {
        set('what')(v);
        fit();
      }), begin,
      check('metronome', 'metronome'), check('record.beside', 'beside'), check('record.countIn', 'countIn'),
      snap, bars, back, events, tape);
    fit();
    panel.setAttribute('role', 'dialog');
    tag(panel, 'label', 'record');
    const { left, bottom } = button.getBoundingClientRect();
    const close = openPopup(panel, left, bottom + 4);
    events.onclick = () => {
      close();
      host.openEvents();
    };
    back.onclick = () => {
      close();
      openTakes(left, bottom + 4);
    };
    tape.onclick = () => {
      close();
      host.tape.toggle();
    };
    begin.onclick = () => {
      close();
      void start(false);
    };
    begin.focus({ preventScroll: true });
  }

  button.onclick = () => {
    if (active) stop();
    else openPanel();
    button.blur();
  };
  function toggleMetronome(): void {
    options.metronome = !options.metronome;
    host.saved();
    refresh();
  }
  click.onclick = () => {
    toggleMetronome();
    click.blur();
  };
  metronome.syncTo(song);
  refresh();

  return {
    get on() { return active; },
    /** Si se está grabando audio: hasta parar, solo está en memoria. */
    get capturing() { return audio !== undefined; },
    toggle, stop, refresh, toggleMetronome,
    /** Vuelve a grabar la entrada de audio en ese tramo de la canción. */
    redo: (range: readonly [number, number]) => void start(false, range),
    /** Lo que se toca en un canal. La fuerza, como en `Channel.noteOn`. */
    play(channel: Channel, note: number, velocity: number, at: number) {
      if (notes) return notes.on(channel, note, velocity * DEFAULT_VELOCITY, now(at));
      const step = transport.playing ? now(at) : undefined;
      log.on(channel, note, velocity * DEFAULT_VELOCITY, at, step === undefined ? undefined : { step, index: song.indexAt(step) });
    },
    /** Un golpe en un pad: no se suelta. */
    hit(channel: Channel, note: number, velocity: number, at: number) {
      if (notes) return notes.hit(channel, note, velocity * DEFAULT_VELOCITY, now(at));
      const step = transport.playing ? now(at) : undefined;
      log.hit(channel, note, velocity * DEFAULT_VELOCITY, at, step === undefined ? undefined : { step, index: song.indexAt(step) });
    },
    release(channel: Channel, note: number, at: number) {
      notes?.off(channel, note, now(at));
      log.off(channel, note, at);
    },
    /** Recupera lo tocado sin grabar. */
    recover() {
      const { left, bottom } = button.getBoundingClientRect();
      openTakes(left, bottom + 4);
    },
    /** Una vez por fotograma mientras suena. */
    tick() {
      // Se para fuera del fotograma, que todavía tiene que pintar lo suyo.
      if (audio?.until !== undefined && now() >= audio.until) {
        audio.until = undefined;
        setTimeout(host.halt);
      }
      notes?.tick(transport.positionAt(ctx.currentTime));
      knobs.tick();
    },
    /** La rueda de tono de un teclado, de -1 a 1, en un canal. Se graba como su mando de tono. */
    wheel(channel: Channel, turned: number) {
      if (!knobs.recording) return;
      const id = channel.target('pitch');
      knobs.move(id, Math.min(1, Math.max(0, (channel.pitch + turned + 1) / 2)), () => {});
      if (turned === 0) knobs.release(id);
    },
    /** Los botones del piano roll. */
    rollTools(): HTMLElement {
      const record = make('button', 'tool record-tool');
      record.type = 'button';
      record.onclick = () => {
        toggle(true);
        record.blur();
      };
      tag(tag(record, 'label', 'record.roll'), 'title', 'record.roll');
      rollButtons.add(record);
      const back = createSelect('record.back', BACKS.map((value) => ({ value, label: `record.back.${value}` as const })), () => options.back, (value) => {
        options.back = value;
        host.saved();
        refresh();
      });
      record.setAttribute('aria-pressed', String(active && solo));
      return make('div', 'record-tools', record, tag(document.createElement('span'), 'text', 'record.back'), back.el);
    },
  };
}
