import type { Channel } from '../core/channel.ts';
import { PROGRESSIONS, type ChordSpan, type ProgressionId } from '../core/chords.ts';
import { chordLabel, rootNames } from '../core/note-name.ts';
import { STEPS, type PatternNote } from '../core/notes.ts';
import { defaultProject } from '../core/project-state.ts';
import { guessRole, guessStyle, playSession, ROLES, SESSION_DEFAULTS, SESSION_STYLES, styleChords, STYLE_IDS, styleOptions, type Role, type SessionOptions, type StyleId } from '../core/session.ts';
import { t, type Key } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect, type Choice } from './select.ts';
import { createTrial } from './trial.ts';
import { findWindow, openWindow } from './window.ts';

/** Lo último que se eligió, hasta que se recarga la página. */
let options: SessionOptions = { ...SESSION_DEFAULTS };
/** Si se ha elegido un estilo. Mientras no, se propone el que más se parece a la canción. */
let chosen = false;
const NEW_BPM = defaultProject().bpm;

/** Los nombres propios no se traducen. */
const STYLE_NAMES: Partial<Record<StyleId, string>> = {
  house: 'House', techno: 'Techno', trance: 'Trance', dnb: 'Drum & bass', trap: 'Trap', lofi: 'Lo-fi', pop: 'Pop', rock: 'Rock', synthwave: 'Synthwave', reggaeton: 'Reggaeton', folk: 'Folk', rumba: 'Rumba', makina: 'Makina',
};

export interface SessionHost {
  /** De quién es lo que se edita: al irse, la ventana se cierra. */
  of: object;
  hint(text: string): void;
  /** El tempo de la canción y el género que dice la información del proyecto, si dice alguno. */
  about(): { bpm: number; genre: string };
  /** Con `true`, lo que cambie es un solo paso del historial hasta que se llame con `false`. */
  hold(on: boolean): void;
  /** Los canales que pueden tocar, en el orden del rack. */
  channels(): readonly Channel[];
  /** Lo que dura el patrón elegido, si está fijado. */
  length(): number | undefined;
  /** Los acordes de la canción en los primeros pasos del patrón elegido. */
  chords(steps: number): readonly ChordSpan[];
  /** Un canal nuevo para ese músico, con su sonido. */
  create(role: Role, style: StyleId): Promise<Channel>;
  /** Le pone el sonido de otro estilo. */
  sound(channel: Channel, role: Role, style: StyleId): void;
  remove(channel: Channel): void;
  report(work: Promise<void>): void;
}

/**
 * Músicos de sesión en el patrón elegido: quién toca, en qué estilo y con qué ganas. Lo que se cambia se oye y se ve al
 * momento; «Aceptar» lo deja, como un solo paso del historial, y cancelar o cerrar devuelve las notas y quita los canales nuevos.
 * Si ya hay algo escrito, no se toca hasta que se cambia algo.
 */
export function openSession(host: SessionHost): void {
  findWindow('session')?.close();
  const before = new Map(host.channels().map((c) => [c, c.notes.map((n) => ({ ...n }))]));
  /** Quién toca qué. */
  const band = new Map<Role, Channel>();
  /** Los que ha puesto esta ventana, y para qué. */
  const hired = new Map<Channel, Role>();
  let open = true;
  for (const channel of host.channels()) {
    const role = ROLES.find((r) => t(`session.${r}`) === channel.name) ?? guessRole(channel.name, channel.synth?.id);
    if (role && !band.has(role)) band.set(role, channel);
  }

  // Lo que ya está escrito no se pisa por abrir la ventana: los compases que tenga, y se queda como está hasta que se pida algo.
  const written = [...band.values()].filter((c) => c.notes.length > 0);
  let untouched = written.length > 0;
  if (untouched) options = { ...options, bars: Math.min(16, Math.max(...written.map((c) => c.length)) / STEPS) };
  const { bpm, genre } = host.about();
  // Con el tempo de un proyecto nuevo no se sabe nada.
  if (!chosen && (genre || bpm !== NEW_BPM)) options = { ...options, ...styleOptions(guessStyle(bpm, genre)) };

  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const steps = () => host.length() ?? options.bars * 16;
  const songChords = () => host.chords(steps());
  function apply(): void {
    untouched = false;
    const here = new Set(host.channels());
    for (const [role, channel] of band) if (!here.has(channel)) band.delete(role);
    const spans = songChords();
    const parts = playSession(options, [...band.keys()], spans.length > 0 ? spans : styleChords(options, steps()), steps());
    for (const [role, channel] of band) channel.setNotes(parts[role]!);
    for (const c of controls) c.refresh();
  }
  const set = (change: Partial<SessionOptions>) => {
    const { style } = options;
    if (change.style) chosen = true;
    options = { ...options, ...change };
    if (options.style !== style) for (const [channel, role] of hired) if (host.channels().includes(channel)) host.sound(channel, role, options.style);
    apply();
  };
  /** El canal deja de ser de la banda y recupera lo que tenía. */
  function free(role: Role): void {
    const channel = band.get(role);
    band.delete(role);
    channel?.setNotes(copyOf(channel));
  }
  const copyOf = (channel: Channel): PatternNote[] => (before.get(channel) ?? []).map((n) => ({ ...n }));
  async function hire(role: Role): Promise<void> {
    const channel = await host.create(role, options.style);
    if (!open) return kept ? undefined : host.remove(channel);
    free(role);
    hired.set(channel, role);
    band.set(role, channel);
  }
  function seat(role: Role, who: Channel | 'new' | undefined): void {
    if (who === 'new') return host.report(hire(role).then(() => { if (open) apply(); }));
    free(role);
    if (who) {
      for (const [other, channel] of band) if (channel === who) band.delete(other);
      band.set(role, who);
    }
    apply();
  }
  /** Los que en este estilo tienen algo que tocar. */
  const hireAll = async () => {
    const parts = playSession(options, ROLES, styleChords(options, steps()), steps());
    for (const role of ROLES) if (open && !band.has(role) && parts[role]!.length > 0) await hire(role);
    if (open) apply();
  };

  const { hint } = host;
  /** Se ve solo cuando importa. */
  const only = (c: Control, shown: () => boolean): Control => ({ el: c.el, refresh() {
    c.refresh();
    c.el.style.display = shown() ? '' : 'none';
  } });
  const amount = (id: 'complexity' | 'human' | 'swing', label: Key) => use(labelled(label, knob({
    label, min: 0, max: 100, reset: Math.round(SESSION_DEFAULTS[id] * 100), hint,
    get: () => Math.round(options[id] * 100), change: (v) => set({ [id]: v / 100 }), format: (v) => `${v} %`,
  })));
  const count = (id: 'bars' | 'seed', label: Key, max: number) => labelled(label, lcd({
    label, min: 1, max, reset: SESSION_DEFAULTS[id], hint, format: String, get: () => options[id], change: (v) => set({ [id]: v }),
  }, 'lcd'));

  function player(role: Role): HTMLElement {
    const label = `session.${role}` as const;
    return use(labelled(label, createSelect<Channel | 'new' | undefined>(label, (): Choice<Channel | 'new' | undefined>[] => [
      { value: undefined, label: 'session.nobody' },
      ...host.channels().map((c) => ({ value: c, label, name: c.name })),
      { value: 'new', label: 'session.new' },
    ], () => band.get(role), (who) => seat(role, who))));
  }

  function createGui(): HTMLElement {
    const own = () => songChords().length === 0;
    const about = document.createElement('p');
    about.className = 'dim';
    use({ el: about, refresh() {
      const chords = songChords();
      const { bpm } = SESSION_STYLES[options.style];
      about.textContent = [
        ...(untouched ? [t('session.untouched')] : []), t('session.tempo', { bpm }), chords.length > 0 ? t('session.following', { chords: chords.map((c) => chordLabel(c.name)).join(' ') }) : t('session.tip'),
      ].join(' ');
    } });
    return div('tab-melody tab-session',
      div('line melody-line',
        use(labelled('session.style', createSelect('session.style', STYLE_IDS.map((value) => ({ value, label: 'session.ballad' as const, name: STYLE_NAMES[value] })),
          () => options.style, (style) => set(styleOptions(style))))),
        amount('complexity', 'session.complexity'), amount('human', 'session.human'), amount('swing', 'misc.swing'),
        use(only(count('bars', 'melody.bars', 16), () => host.length() === undefined)), use(count('seed', 'melody.seed', 9999)), use(checkButton('session.fills', () => options.fills, (on) => set({ fills: on })))),
      div('line melody-line',
        use(only(labelled('session.progression', createSelect('session.progression',
          (Object.keys(PROGRESSIONS) as ProgressionId[]).map((value) => ({ value, label: `chords.${value}` as const })),
          () => options.progression, (progression) => set({ progression }))), own)),
        use(only(labelled('melody.root', createSelect('melody.root', rootNames().map((name, value) => ({ value, label: 'melody.name' as const, args: { name } })),
          () => options.root, (root) => set({ root }))), own))),
      div('box session-band', ...ROLES.map(player)),
      about,
      div('melody-foot',
        keyButton('session.all', () => host.report(hireAll())),
        ...trial.buttons()));
  }

  let kept = true;
  const trial = createTrial('session', host.hold, () => {
    kept = false;
    for (const channel of hired.keys()) if (host.channels().includes(channel)) host.remove(channel);
    for (const channel of host.channels()) if (before.has(channel)) channel.setNotes(copyOf(channel));
  });
  openWindow({
    id: 'session', of: host.of, title: () => t('session'),
    tabs: [{ id: 'session', label: () => t('session'), icon: '', createGui }],
    onClose(gone) {
      open = false;
      trial.end(gone);
    },
  });
  if (untouched) for (const c of controls) c.refresh();
  else apply();
}
