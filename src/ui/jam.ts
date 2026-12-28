import { noteName } from '../core/note-name.ts';
import type { Lanes } from '../core/automation.ts';
import type { Channel } from '../core/channel.ts';
import {
  BANK, BANKS, ENTRIES, everyOfPad, firstBank, GROUPS, isPlain, JAM_BARS, JAM_PADS, jamPads, layer, modeOfPad, newJam, placeHit, trackOfPad, unroll,
  type Jam, type JamPad, type Plays,
} from '../core/jam.ts';
import type { Knobs } from '../core/knobs.ts';
import { entry, FIRST_PAD, Launcher, padKey, padsOf, PRESS_MODES, type PressMode } from '../core/launcher.ts';
import { orderTarget, type Order } from '../core/midi/links.ts';
import { DEFAULT_VELOCITY, stepNote, type PatternNote } from '../core/notes.ts';
import type { Pattern } from '../core/song.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { createMover } from './mover.ts';
import { div, keyButton } from './dom.ts';
import { labelled, type Control } from './drag-value.ts';
import { isLight } from './forms.ts';
import { keepButton, REACH, type LauncherHost, type LauncherView, type Performance } from './launcher.ts';
import { patternName } from './names.ts';
import { openMenu } from './popup.ts';
import { createSelect, type Choice } from './select.ts';
import { patternTint } from './theme.ts';

const STEPS = 16;
/** Lo que se perdona llegar tarde, en segundos: entra ya, por donde iría. */
const LATE = 0.12;
/** Lo que dura un golpe de un instrumento que no se mantiene, en pasos: un tiempo. */
const HIT = 4;
/** Las teclas del ordenador, desde el botón 1, abajo a la izquierda. Por su sitio, no por su letra. */
const KEYS = ['Z', 'X', 'C', 'V', 'A', 'S', 'D', 'F', 'Q', 'W', 'E', 'R', '1', '2', '3', '4'];
const CODES = KEYS.map((k) => (/\d/.test(k) ? `Digit${k}` : `Key${k}`));
/** La nota del botón 1 en un equipo MIDI. */
const FIRST_NOTE = 36;

const MODES: Record<PressMode, { label: Key; tip: Key; icon: string }> = {
  toggle: { label: 'jam.toggle', tip: 'jam.toggle.tip', icon: '<path d="M4 6a5 5 0 0 1 8.5-1.5L14 6M14 2v4h-4M12 10a5 5 0 0 1-8.5 1.5L2 10M2 14v-4h4"/>' },
  hold: { label: 'jam.hold', tip: 'jam.hold.tip', icon: '<path d="M8 2v8M4.5 7 8 10.5 11.5 7M3 14h10"/>' },
  once: { label: 'jam.once', tip: 'jam.once.tip', icon: '<path d="M2 8h9M8 4.5 11.5 8 8 11.5M14 3v10"/>' },
  again: { label: 'jam.again', tip: 'jam.again.tip', icon: '<path d="M3 3v10M13 8H6M9 4.5 5.5 8 9 11.5"/>' },
};
const EVERY: Record<number, { label: Key; n: number }> = {
  0: { label: 'jam.now', n: 0 }, 4: { label: 'launcher.beat', n: 1 }, 16: { label: 'pattern.bar', n: 1 }, 32: { label: 'pattern.bars', n: 2 }, 64: { label: 'pattern.bars', n: 4 },
};

/** El último banco que se ha visto, hasta que se recarga la página. */
let lastBank: number | undefined;

export interface JamHost extends LauncherHost {
  channels(): Channel[];
  colorOf(channel: Channel): string;
  knobs: Knobs;
  /** El paso del transporte que se oía a esa hora de la página. */
  heardAt(time: number): number;
  /** Mientras, los cambios del proyecto son un solo paso que deshacer. */
  hold(on: boolean): void;
  /** El metrónomo, para grabar sobre silencio. */
  click(on: boolean): void;
  get(): Jam;
  set(jam: Jam): void;
}

export interface JamView extends LauncherView {
  /** Una nota de un equipo MIDI: pulsar y soltar. Dice si era de un botón. */
  note(note: number, on: boolean, time: number, velocity?: number): boolean;
  /** Empieza a grabar una vuelta, o acaba. */
  record(): void;
  showBank(bank: number): void;
  destroy(): void;
}

/** Lo que se está grabando: un patrón que da vueltas, y lo añadido en cada una. */
interface Take {
  pattern: Pattern;
  from: number;
  length: number;
  /** Hasta dónde se han recogido los patrones que han sonado. */
  seen: number;
  added: { lap: number; channel: Channel; note: PatternNote }[];
  /** Cómo estaban los mandos del patrón antes de cada vuelta en la que se movió alguno. */
  moved: { lap: number; before: Lanes }[];
  /** Lo que aún no se puede poner: sonaría otra vez en esta vuelta. */
  waiting: { at: number; channel: Channel; note: PatternNote }[];
  /** Si no sonaba nada al empezar. */
  alone: boolean;
  /** Si ya está dando vueltas. */
  begun: boolean;
}

export function createJam(host: JamHost): JamView {
  const { song, hint } = host;
  /** Lo que toca cada botón ahora. */
  let plays: (Plays | undefined)[] = [];
  let bank = 0;
  let editing: number | undefined;
  let take: Take | undefined;
  /** Lo último grabado, para poder quitarle vueltas. */
  let last: Take | undefined;
  let done: Performance | undefined;
  /** Lo que se ha lanzado con el transporte parado, mientras arranca. */
  let starting: Launcher | undefined;
  /** Quién pulsa cada botón: un dedo, una tecla, un equipo. */
  const held = new Map<number, Set<string>>();
  /** Los sonidos que suenan, y desde cuándo. */
  const sounding = new Map<number, { channel: Channel; note: number; since: number; velocity: number; timer?: ReturnType<typeof setTimeout> }>();

  const jam = () => host.get();
  const change = (next: Partial<Jam>) => {
    host.set({ ...jam(), ...next });
    refresh();
  };
  const changePad = (i: number, next: Partial<JamPad>) => {
    const pads = { ...jam().pads };
    const pad = Object.fromEntries(Object.entries({ ...pads[i], ...next }).filter(([, v]) => v !== undefined));
    if (Object.keys(pad).length > 0) pads[i] = pad;
    else delete pads[i];
    change({ pads });
  };

  // --- tocar ---

  const live = () => song.live ?? starting;
  const steps = (seconds: number) => seconds / host.stepSeconds();
  /** Hace algo con lo que suena. Parado, arranca con ello desde cero. */
  function launch(what: (launcher: Launcher, now: number) => void): void {
    if (song.live) {
      what(song.live, host.now());
      song.launched();
    } else if (starting) what(starting, 0);
    else {
      starting = new Launcher();
      what(starting, 0);
      const mine = starting;
      host.report(host.play(mine).finally(() => {
        if (starting === mine) starting = undefined;
        song.launched();
      }));
    }
    tick();
  }

  function press(i: number, wall: number, velocity = 1): void {
    const what = plays[i];
    if (!what) return;
    const mode = modeOfPad(jam(), i, what.channel !== undefined);
    const track = trackOfPad(jam(), i);
    if (jam().pads[i]?.group) {
      // Los sonidos de su grupo callan; los patrones, comparten pista.
      for (const other of sounding.keys()) if (other !== i && trackOfPad(jam(), other) === track) hush(other, wall);
      if (what.channel && live()?.busy(host.now())) launch((l, now) => l.stop(track, Math.ceil(now + steps(REACH)), true));
    }
    if (what.channel) {
      const on = sounding.has(i);
      hush(i, wall);
      if (!(on && mode === 'toggle')) sound(i, what.channel, mode, wall, velocity);
      return tick();
    }
    const { pad } = what;
    launch((l, now) => {
      const every = everyOfPad(jam(), i);
      const starts = l === starting;
      const { at, phase } = starts ? { at: 0, phase: 0 } : entry(now, every, steps(REACH), pad.audio ? 0 : steps(LATE));
      l.press(track, pad, now, at, { mode, lap: song.padLength(pad), phase });
    });
  }

  function release(i: number, wall: number): void {
    const what = plays[i];
    if (!what || modeOfPad(jam(), i, what.channel !== undefined) !== 'hold') return;
    if (what.channel) {
      hush(i, wall);
      return tick();
    }
    if (!live()) return;
    launch((l, now) => l.release(trackOfPad(jam(), i), what.pad, now, l === starting ? 1 : Math.ceil(now + steps(REACH))));
  }

  function sound(i: number, channel: Channel, mode: PressMode, wall: number, velocity: number): void {
    const note = jam().pads[i]?.note ?? 60;
    channel.noteOn(note, { velocity, pressedAt: wall });
    const own = { channel, note, since: wall, velocity, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    sounding.set(i, own);
    if (mode !== 'once' && mode !== 'again') return;
    // Un sample, entero; un instrumento, un tiempo, que luego se apaga solo.
    const whole = !channel.synth && !channel.midi && channel.params.loop === 'off';
    own.timer = setTimeout(() => {
      if (sounding.get(i) !== own) return;
      sounding.delete(i);
      channel.noteOff(note);
      tick();
    }, 1000 * (whole ? channel.seconds : HIT * host.stepSeconds()));
    record(channel, note, velocity, wall, whole ? undefined : wall + 1000 * HIT * host.stepSeconds());
  }
  /** Suelta un sonido y, si se estaba manteniendo, lo apunta. */
  function hush(i: number, wall: number): void {
    const s = sounding.get(i);
    if (!s) return;
    sounding.delete(i);
    clearTimeout(s.timer);
    s.channel.noteOff(s.note, wall);
    if (s.timer === undefined) record(s.channel, s.note, s.velocity, s.since, wall);
  }

  /** Pulsar y soltar, venga de donde venga. Dos a la vez en el mismo botón son una sola pulsación. */
  function down(i: number, source: string, wall: number, velocity?: number): void {
    const all = held.get(i) ?? new Set();
    held.set(i, all);
    if (all.has(source)) return;
    all.add(source);
    if (all.size === 1) press(i, wall, velocity);
  }
  function up(i: number, source: string, wall = performance.now()): void {
    const all = held.get(i);
    if (!all?.delete(source) || all.size > 0) return;
    held.delete(i);
    release(i, wall);
  }
  function releaseAll(): void {
    for (const [i, all] of [...held]) for (const source of [...all]) up(i, source);
  }
  function stopAll(): void {
    // Una vez, cuando toca; otra, ya.
    const now = host.now();
    const again = song.live && !leaves(now);
    for (const i of [...sounding.keys()]) hush(i, performance.now());
    if (song.live) launch((l) => (again ? l.stopAll(Math.ceil(now + steps(REACH)), true) : l.stopAll(entry(now, jam().every, steps(REACH), steps(LATE)).at)));
  }
  /** Si queda algo que no esté ya saliendo. */
  const leaves = (now: number) => plays.some((p, i) => p?.pad && ['playing', 'queued'].includes(song.live!.stateOf(trackOfPad(jam(), i), p.pad, now) ?? ''));

  // --- grabar ---

  function record(channel: Channel, note: number, velocity: number, on: number, off?: number): void {
    if (!take) return;
    const began = host.heardAt(on);
    const { at, start, length } = placeHit(began, off === undefined ? undefined : began + (off - on) / 1000 / host.stepSeconds(), take.from, take.length, 1);
    if (at < take.from) return;
    take.waiting.push({ at, channel, note: { ...stepNote(start), length, note, velocity: Math.min(1, velocity * DEFAULT_VELOCITY) } });
  }
  /** Pone en el patrón lo que ya ha pasado de su sitio: así no suena dos veces en la misma vuelta. */
  function collect(all = false): void {
    if (!take) return;
    const now = host.heard();
    const ready = take.waiting.filter((w) => all || now > w.at + 0.6);
    take.waiting = take.waiting.filter((w) => !ready.includes(w));
    // Los patrones que han dejado de sonar, con lo que tocaron.
    const own = padKey({ pattern: take.pattern });
    for (const turn of song.live?.ended(take.seen, now) ?? []) {
      const from = song.patterns.find((p) => padKey({ pattern: p }) === turn.key);
      if (!from || turn.key === own) continue;
      const mine = new Map([...from.notes] as [Channel, PatternNote[]][]);
      const start = Math.max(turn.start, take.from);
      if (turn.end <= start) continue;
      for (const [channel, notes] of unroll(mine, { lap: song.padLength({ pattern: from }), phase: turn.phase, start, end: turn.end }, take.from, take.length)) {
        for (const note of notes) ready.push({ at: turn.end - 1, channel, note });
      }
    }
    take.seen = now;
    if (ready.length === 0) return;
    for (const { at, channel, note } of ready) {
      layer(take.pattern, channel, [note]);
      take.added.push({ lap: Math.floor((at - take.from) / take.length), channel, note });
    }
    show(take.pattern);
  }
  /** Ha cambiado lo de ese patrón: si es el elegido, el rack y el piano roll lo vuelven a leer. */
  function show(pattern: Pattern): void {
    if (song.current === pattern) song.select(pattern);
    else song.edited();
  }
  function toggleRecord(): void {
    if (take) return stopRecord();
    const alone = !(song.live && leaves(host.now()));
    host.hold(true);
    const pattern = song.addPattern();
    pattern.name = t('jam.take', { n: song.patterns.filter((p) => p.name.startsWith(t('jam.take', { n: '' }).trim())).length + 1 });
    song.setLength(pattern, jam().bars * STEPS);
    take = { pattern, from: 0, length: jam().bars * STEPS, seen: 0, added: [], moved: [], waiting: [], alone, begun: false };
    refresh();
    const i = plays.findIndex((p) => p?.pad?.pattern === pattern);
    launch((l, now) => {
      const { at } = l === starting ? { at: 0 } : entry(now, STEPS, steps(REACH), 0);
      Object.assign(take!, { from: at, seen: at, begun: true });
      recordKnobs(take!);
      l.launch(i < 0 ? JAM_PADS + GROUPS : trackOfPad(jam(), i), { pattern }, at);
    });
    if (i >= 0) showBank(Math.floor(i / BANK));
    host.click(alone);
    hint(t('jam.recording', { name: pattern.name }));
    tick();
  }
  /** Los mandos que se muevan, al patrón: dan la vuelta con él. */
  function recordKnobs({ pattern: { lanes }, from, length, moved }: Take): void {
    host.knobs.record(from, {
      lanes, index: (step) => (step - from) % length, length: () => length,
      onWrite(step) {
        const lap = Math.floor((step - from) / length);
        if (moved.at(-1)?.lap !== lap) moved.push({ lap, before: new Map([...lanes].map(([id, points]) => [id, [...points]])) });
      },
    });
  }
  function stopRecord(): void {
    if (!take) return;
    host.knobs.finish();
    for (const i of [...sounding.keys()]) if (sounding.get(i)!.timer === undefined && take) {
      const s = sounding.get(i)!;
      record(s.channel, s.note, s.velocity, s.since, performance.now());
    }
    collect(true);
    last = take;
    take = undefined;
    host.click(false);
    host.hold(false);
    hint(t('jam.recorded', { name: last.pattern.name }));
    tick();
  }
  const recorded = (t: Take | undefined) => t !== undefined && t.added.length + t.moved.length > 0;
  /** Quita lo grabado en la última vuelta en la que se grabó algo. */
  function undoLap(): void {
    const from = take ?? last;
    if (!from || !recorded(from)) return;
    const lap = Math.max(from.moved.at(-1)?.lap ?? 0, ...from.added.map((a) => a.lap));
    if (from.moved.at(-1)?.lap === lap) {
      const { lanes } = from.pattern;
      lanes.clear();
      for (const [id, points] of from.moved.pop()!.before) lanes.set(id, points);
    }
    for (const { channel, note } of from.added.filter((a) => a.lap === lap)) {
      from.pattern.notes.set(channel, (from.pattern.notes.get(channel) ?? []).filter((n) => n !== note));
    }
    from.added = from.added.filter((a) => a.lap !== lap);
    show(from.pattern);
    tick();
  }

  // --- lo que se ve ---

  const modeChoices = (own: boolean): Choice<PressMode | ''>[] => [
    ...(own ? [{ value: '' as const, label: 'jam.general' as const }] : []), ...PRESS_MODES.map((value) => ({ value, label: MODES[value].label }))];
  const everyChoices = (own: boolean): Choice<number>[] => [
    ...(own ? [{ value: -1, label: 'jam.general' as const }] : []), ...ENTRIES.map((value) => ({ value: value as number, label: EVERY[value].label, args: { n: EVERY[value].n } }))];
  const general: Control[] = [
    labelled('jam.patterns', createSelect<PressMode | ''>('jam.patterns', modeChoices(false), () => jam().mode, (mode) => {
      if (mode) { change({ mode }); hint(t(MODES[mode].tip)); }
    })),
    labelled('jam.sounds', createSelect<PressMode | ''>('jam.sounds', modeChoices(false), () => jam().sounds, (mode) => {
      if (mode) { change({ sounds: mode }); hint(t(MODES[mode].tip)); }
    })),
    labelled('launcher.every', createSelect('launcher.every', everyChoices(false), () => jam().every, (every) => change({ every }))),
    labelled('jam.bars', createSelect('jam.bars', JAM_BARS.map((n) => ({ value: n as number, label: n === 1 ? 'pattern.bar' as const : 'pattern.bars' as const, args: { n } })),
      () => jam().bars, (bars) => change({ bars }))),
  ];

  const cells = Array.from({ length: BANK }, (_, place) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'jam-pad';
    const name = document.createElement('span');
    const icon = div('jam-mode');
    const key = document.createElement('kbd');
    key.textContent = KEYS[place];
    const progress = div('jam-progress');
    el.append(name, icon, key, progress);
    const index = () => bank * BANK + place;
    const source = (e: PointerEvent) => `p${e.pointerId}`;
    /** El botón que pulsó cada dedo: puede cambiar de banco sin soltarlo. */
    const from = new Map<string, number>();
    el.onpointerdown = (e) => {
      if (e.button !== 0 || editing !== undefined) return;
      el.setPointerCapture(e.pointerId);
      from.set(source(e), index());
      down(index(), source(e), e.timeStamp);
    };
    const lift = (e: PointerEvent) => {
      const i = from.get(source(e));
      from.delete(source(e));
      if (i !== undefined) up(i, source(e), e.timeStamp);
    };
    el.onpointerup = el.onpointercancel = el.onlostpointercapture = lift;
    el.onclick = (e) => {
      el.blur();
      if (editing !== undefined) return edit(index());
      // Sin puntero (un lector de pantalla, Intro con el foco): pulsa y suelta. Lo que se mantiene, se queda hasta el siguiente.
      if (e.detail > 0) return;
      if (held.get(index())?.has('click')) return up(index(), 'click');
      down(index(), 'click', performance.now());
      const what = plays[index()];
      if (!what || modeOfPad(jam(), index(), what.channel !== undefined) !== 'hold') up(index(), 'click');
    };
    el.oncontextmenu = (e) => {
      e.preventDefault();
      // Con el dedo es una pulsación larga, que aquí es tocar.
      if ((e as PointerEvent).pointerType !== 'touch') edit(index());
    };
    return { el, name, icon, key, progress: createMover(progress, 'scaleX(0)', 'scaleX(1)'), shown: undefined as string | undefined, at: -1 };
  });
  // El 1, abajo a la izquierda, como en los samplers.
  const grid = div('jam-grid', ...[3, 2, 1, 0].flatMap((row) => cells.slice(row * 4, row * 4 + 4).map((c) => c.el)));

  const banks = Array.from({ length: BANKS }, (_, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = 'ABCD'[i];
    b.dataset.target = orderTarget(`bank${i + 1}` as Order);
    b.onclick = () => {
      showBank(i);
      b.blur();
    };
    return b;
  });
  const bankBox = div('capsule jam-banks', ...banks);
  const recordButton = keyButton('record', toggleRecord, 'key jam-record');
  tag(recordButton, 'title', 'jam.record.tip');
  const undo = keyButton('jam.undo', undoLap);
  tag(undo, 'title', 'jam.undo.tip');
  const editButton = keyButton('jam.edit', () => edit(editing === undefined ? bank * BANK : undefined));
  tag(editButton, 'title', 'jam.edit.tip');
  const stop = keyButton('launcher.stopAll', stopAll);
  tag(stop, 'title', 'jam.stop.tip');
  stop.dataset.target = orderTarget('silence');
  recordButton.dataset.target = orderTarget('record');
  const keep = keepButton(host, () => done, () => { done = undefined; });

  // Lo de un botón, al editar.
  const own = () => (editing === undefined ? {} : jam().pads[editing] ?? {});
  const nameOf = (p: Plays | undefined): string => (!p ? t('jam.nothing') : p.channel ? p.channel.name : p.pad.audio ? host.audio(p.pad.audio).name : patternName(p.pad.pattern!));
  const what = document.createElement('button');
  what.type = 'button';
  what.className = 'select-box';
  what.setAttribute('aria-haspopup', 'menu');
  tag(what, 'label', 'jam.plays');
  const whatName = what.appendChild(document.createElement('span'));
  what.onclick = () => {
    const i = editing!;
    const { left, bottom } = what.getBoundingClientRect();
    const now = own().plays;
    const item = (label: string, plays: string | undefined) => ({ label, checked: now === plays, run: () => changePad(i, { plays }) });
    const pads = padsOf(song.arrangements.flatMap((a) => a.clips), song.patterns);
    openMenu(left, bottom, t('jam.plays'), [[
      [item(t('jam.auto'), undefined), item(t('jam.nothing'), '')],
      { title: t('patterns'), items: pads.map((p) => item(nameOf({ pad: p }), padKey(p))) },
    ], [{ title: t('jam.channels'), items: host.channels().filter((c) => !c.visual).map((c) => item(c.name, `c${c.id}`)) }]]);
  };
  const note = document.createElement('input');
  note.type = 'number';
  note.min = '0';
  note.max = '127';
  note.className = 'jam-note';
  tag(note, 'label', 'jam.note');
  note.onchange = () => { if (note.validity.valid && note.value !== '') changePad(editing!, { note: note.valueAsNumber === 60 ? undefined : note.valueAsNumber }); };
  const plain = (el: HTMLElement): Control => ({ el, refresh() {} });
  const noteBox = labelled('jam.note', plain(note));
  const padControls: Control[] = [
    labelled('jam.plays', plain(what)),
    labelled('jam.press', createSelect<PressMode | ''>('jam.press', modeChoices(true), () => own().mode ?? '', (mode) => changePad(editing!, { mode: mode || undefined }))),
    labelled('launcher.every', createSelect('launcher.every', everyChoices(true), () => own().every ?? -1, (every) => changePad(editing!, { every: every < 0 ? undefined : every }))),
    labelled('jam.group', createSelect('jam.group', Array.from({ length: GROUPS + 1 }, (_, n) => (n === 0 ? { value: 0, label: 'jam.noGroup' as const } : { value: n, label: 'jam.group' as const, name: String(n) })),
      () => own().group ?? 0, (group) => changePad(editing!, { group: group || undefined }))),
    noteBox,
  ];
  const listen = keyButton('jam.try', () => {
    const i = editing!;
    down(i, 'try', performance.now());
    setTimeout(() => up(i, 'try'), 400);
  });
  const reset = keyButton('jam.reset', () => {
    change({ ...newJam(), bars: jam().bars });
    hint(t('jam.reset.done'));
  });
  const editTitle = document.createElement('strong');
  const panel = div('box jam-edit', div('line', editTitle, listen, reset), div('line jam-own', ...padControls.map((c) => c.el)));
  const about = tag(document.createElement('p'), 'text', 'jam.tip', { pads: noteName(FIRST_PAD) });
  about.className = 'dim';

  const tools = div('line jam-tools', ...general.map((c) => c.el));
  const el = div('jam', tools, panel, grid, div('line jam-foot', bankBox, recordButton, undo, editButton, stop, keep), about);
  el.dataset.keys = '';

  function showBank(i: number): void {
    lastBank = i;
    if (bank !== i) {
      bank = i;
      if (editing !== undefined) editing = i * BANK + (editing % BANK);
    }
    refresh();
  }
  /** Ajusta ese botón, o deja de ajustar. */
  function edit(i: number | undefined): void {
    editing = i;
    refresh();
  }

  function readPlays(): void {
    plays = jamPads(jam(), padsOf(song.arrangements.flatMap((a) => a.clips), song.patterns), host.channels());
  }
  readPlays();
  bank = lastBank ?? firstBank(plays);

  function refresh(): void {
    readPlays();
    cells.forEach((c, place) => {
      const i = bank * BANK + place;
      const p = plays[i];
      const mode = p && modeOfPad(jam(), i, p.channel !== undefined);
      const color = !p ? '' : p.channel ? host.colorOf(p.channel) : p.pad.audio ? host.audio(p.pad.audio).color : p.pad.pattern!.color ?? patternTint(p.pad.pattern!.id);
      const name = p ? nameOf(p) : '';
      c.el.style.setProperty('--tint', color || 'transparent');
      c.el.classList.toggle('light', color.startsWith('#') && isLight(color));
      c.el.classList.toggle('empty', !p);
      c.el.classList.toggle('sound', p?.channel !== undefined);
      c.el.classList.toggle('own', jam().pads[i]?.mode !== undefined);
      c.el.classList.toggle('chosen', editing === i);
      c.name.textContent = name;
      c.el.setAttribute('aria-label', `${place + 1}: ${p ? name : t('jam.nothing')}${mode ? `, ${t(MODES[mode].label)}` : ''}`);
      c.icon.innerHTML = mode ? `<svg viewBox="0 0 16 16">${MODES[mode].icon}</svg>` : '';
      // El botón de otro banco pudo dejarlo encendido.
      c.shown = undefined;
    });
    banks.forEach((b, i) => b.setAttribute('aria-pressed', String(i === bank)));
    editButton.setAttribute('aria-pressed', String(editing !== undefined));
    panel.hidden = editing === undefined;
    tools.hidden = !panel.hidden;
    about.hidden = !panel.hidden;
    if (editing !== undefined) {
      editTitle.textContent = t('jam.pad', { n: `${'ABCD'[bank]}${(editing % BANK) + 1}` });
      whatName.textContent = own().plays === undefined ? `${nameOf(plays[editing])} (${t('jam.auto')})` : nameOf(plays[editing]);
      noteBox.el.hidden = !plays[editing]?.channel;
      note.value = String(own().note ?? 60);
      reset.disabled = isPlain({ ...jam(), bars: newJam().bars });
    }
    for (const c of [...general, ...padControls]) c.refresh();
    tick();
  }

  function tick(): void {
    const launcher = song.live;
    // Se ha parado todo: lo grabado se queda.
    if (take?.begun && !launcher && !starting) stopRecord();
    const now = launcher ? host.heard() : 0;
    if (take && launcher) {
      collect();
      // El metrónomo, solo hasta que hay algo que seguir.
      if (take.alone && now > take.from + take.length && take.added.length > 0) {
        take.alone = false;
        host.click(false);
      }
    }
    if (launcher?.used) done = { launcher, end: Math.max(now, 1) };
    const busy = new Set<number>();
    plays.forEach((p, i) => {
      const state = !p ? '' : p.channel ? (sounding.has(i) ? 'playing' : '') : launcher?.stateOf(trackOfPad(jam(), i), p.pad, now) ?? '';
      if (state) busy.add(Math.floor(i / BANK));
      if (Math.floor(i / BANK) !== bank) return;
      const c = cells[i % BANK];
      const recording = take !== undefined && p?.pad?.pattern === take.pattern;
      const look = `${state}${recording ? ' rec' : ''}`;
      if (look !== c.shown) {
        c.shown = look;
        c.el.dataset.state = state;
        c.el.classList.toggle('recording', recording);
        c.el.setAttribute('aria-pressed', String(state === 'playing' || state === 'leaving'));
      }
      // De 40 en 40 partes: lo que no se nota no se escribe.
      const at = p?.pad && state && launcher ? Math.floor(launcher.placeOf(trackOfPad(jam(), i), p.pad, now, song.padLength(p.pad)) * 40) / 40 : 0;
      if (at !== c.at) {
        c.at = at;
        if (at > 0) c.progress.to(at);
        else c.progress.rest();
      }
    });
    banks.forEach((b, i) => b.classList.toggle('busy', busy.has(i)));
    recordButton.setAttribute('aria-pressed', String(take !== undefined));
    const none = !recorded(take ?? last);
    if (undo.disabled !== none) undo.disabled = none;
    if (keep.disabled !== !done) keep.disabled = !done;
  }

  // Las teclas, antes que los atajos y el piano: con el JAM abierto son los botones.
  const onKey = (e: KeyboardEvent) => {
    const place = CODES.indexOf(e.code);
    if (place < 0 || e.ctrlKey || e.metaKey || e.altKey || !el.checkVisibility()) return;
    if (e.type === 'keydown' && e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return;
    e.stopImmediatePropagation();
    if (e.type === 'keyup') {
      for (const [i, all] of [...held]) if (all.has(e.code)) up(i, e.code, e.timeStamp);
    } else if (!e.repeat) down(bank * BANK + place, e.code, e.timeStamp);
  };
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', onKey, true);
  addEventListener('blur', releaseAll);

  refresh();
  return {
    el, refresh, tick, record: toggleRecord, showBank, silence: stopAll,
    hit: () => false,
    scene() {},
    note(note, on, time, velocity = 1) {
      const place = note - FIRST_NOTE;
      const source = `m${note}`;
      if (on) {
        if (place < 0 || place >= BANK) return false;
        down(bank * BANK + place, source, time, velocity);
        return true;
      }
      const mine = [...held].find(([, all]) => all.has(source));
      if (mine) up(mine[0], source, time);
      return mine !== undefined;
    },
    destroy() {
      stopRecord();
      releaseAll();
      for (const i of [...sounding.keys()]) hush(i, performance.now());
      removeEventListener('keydown', onKey, true);
      removeEventListener('keyup', onKey, true);
      removeEventListener('blur', releaseAll);
    },
  };
}
