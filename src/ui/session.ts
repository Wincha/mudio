import type { Channel } from '../core/channel.ts';
import { NOTE_NAMES, PROGRESSIONS, type ChordSpan, type ProgressionId } from '../core/chords.ts';
import type { PatternNote } from '../core/notes.ts';
import { guessRole, playSession, ROLES, SESSION_DEFAULTS, SESSION_STYLES, styleChords, STYLE_IDS, styleOptions, type Role, type SessionOptions, type StyleId } from '../core/session.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { createSelect, type Choice } from './select.ts';
import { findWindow, openWindow } from './window.ts';

/** Lo último que se eligió, hasta que se recarga la página. */
let options: SessionOptions = { ...SESSION_DEFAULTS };

/** Los nombres propios no se traducen. */
const STYLE_NAMES: Partial<Record<StyleId, string>> = {
  house: 'House', techno: 'Techno', trance: 'Trance', dnb: 'Drum & bass', trap: 'Trap', lofi: 'Lo-fi', pop: 'Pop', rock: 'Rock', synthwave: 'Synthwave', reggaeton: 'Reggaeton',
};

export interface SessionHost {
  hint(text: string): void;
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

function div(className: string, ...content: Node[]): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...content);
  return el;
}

function keyButton(label: Key, onclick: () => void, className = 'key'): HTMLButtonElement {
  const b = tag(document.createElement('button'), 'text', label);
  b.type = 'button';
  b.className = className;
  b.onclick = onclick;
  return b;
}

/**
 * Músicos de sesión en el patrón elegido: quién toca, en qué estilo y con qué ganas. Lo que se cambia se oye y se ve al
 * momento; «Aceptar» o cerrar lo deja, como un solo paso del historial, y «Cancelar» devuelve las notas y quita los canales nuevos.
 */
export function openSession(host: SessionHost): void {
  findWindow('session')?.close();
  const before = new Map(host.channels().map((c) => [c, c.notes.map((n) => ({ ...n }))]));
  /** Quién toca qué. */
  const band = new Map<Role, Channel>();
  /** Los que ha puesto esta ventana, y para qué. */
  const hired = new Map<Channel, Role>();
  let open = true;
  let cancelled = false;
  for (const channel of host.channels()) {
    const role = ROLES.find((r) => t(`session.${r}`) === channel.name) ?? guessRole(channel.name, channel.synth?.id);
    if (role && !band.has(role)) band.set(role, channel);
  }

  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    c.refresh();
    return c.el;
  };
  const steps = () => host.length() ?? options.bars * 16;
  const songChords = () => host.chords(steps());
  function apply(): void {
    const here = new Set(host.channels());
    for (const [role, channel] of band) if (!here.has(channel)) band.delete(role);
    const spans = songChords();
    const parts = playSession(options, [...band.keys()], spans.length > 0 ? spans : styleChords(options, steps()), steps());
    for (const [role, channel] of band) channel.setNotes(parts[role]!);
    for (const c of controls) c.refresh();
  }
  const set = (change: Partial<SessionOptions>) => {
    const { style } = options;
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
    if (cancelled) return host.remove(channel);
    if (!open) return;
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
    const fills = document.createElement('button');
    fills.type = 'button';
    fills.className = 'check';
    const led = document.createElement('i');
    led.className = 'option';
    fills.append(led, tag(document.createElement('span'), 'text', 'session.fills'));
    fills.onclick = () => set({ fills: !options.fills });
    use({ el: fills, refresh: () => { for (const x of [fills, led]) x.setAttribute('aria-pressed', String(options.fills)); } });

    const own = () => songChords().length === 0;
    const about = document.createElement('p');
    about.className = 'dim';
    use({ el: about, refresh() {
      const chords = songChords();
      const { bpm } = SESSION_STYLES[options.style];
      about.textContent = [
        t('session.tempo', { bpm }), chords.length > 0 ? t('session.following', { chords: chords.map((c) => c.name).join(' ') }) : t('session.tip'),
      ].join(' ');
    } });
    return div('tab-melody tab-session',
      div('line melody-line',
        use(labelled('session.style', createSelect('session.style', STYLE_IDS.map((value) => ({ value, label: 'session.ballad' as const, name: STYLE_NAMES[value] })),
          () => options.style, (style) => set(styleOptions(style))))),
        amount('complexity', 'session.complexity'), amount('human', 'session.human'), amount('swing', 'misc.swing'),
        use(only(count('bars', 'melody.bars', 16), () => host.length() === undefined)), use(count('seed', 'melody.seed', 9999)), fills),
      div('line melody-line',
        use(only(labelled('session.progression', createSelect('session.progression',
          (Object.keys(PROGRESSIONS) as ProgressionId[]).map((value) => ({ value, label: `chords.${value}` as const })),
          () => options.progression, (progression) => set({ progression }))), own)),
        use(only(labelled('melody.root', createSelect('melody.root', NOTE_NAMES.map((name, value) => ({ value, label: 'melody.name' as const, args: { name } })),
          () => options.root, (root) => set({ root }))), own))),
      div('box session-band', ...ROLES.map(player)),
      about,
      div('melody-foot',
        keyButton('session.all', () => host.report(hireAll())),
        keyButton('cancel', () => {
          cancelled = true;
          for (const channel of hired.keys()) if (host.channels().includes(channel)) host.remove(channel);
          for (const channel of host.channels()) if (before.has(channel)) channel.setNotes(copyOf(channel));
          findWindow('session')?.close();
        }),
        keyButton('accept', () => findWindow('session')?.close(), 'key primary')));
  }

  host.hold(true);
  openWindow({
    id: 'session', title: () => t('session'),
    tabs: [{ id: 'session', label: () => t('session'), icon: '', createGui }],
    onClose() {
      open = false;
      host.hold(false);
    },
  });
  apply();
}
