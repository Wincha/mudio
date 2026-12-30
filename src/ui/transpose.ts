import { chordLabel, noteName, rootNames } from '../core/note-name.ts';
import { soundOfChannel } from '../core/channel-file.ts';
import type { ProjectState } from '../core/project-state.ts';
import { fitVoice, guessMelody, RangeFinder, singable, songMelody, TYPICAL, VOICE_MAX, VOICE_MIN, type VoiceRange } from '../core/voice-range.ts';
import { movable, TRANSPOSE_MAX, transposeProject, tuneful } from '../core/transpose.ts';
import { t, tag } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { listenPitch, MIC_ICON } from './mic.ts';
import { createSelect } from './select.ts';
import { soundLabel } from './sound-label.ts';
import { createTrial } from './trial.ts';
import { findWindow, openWindow } from './window.ts';

export interface TransposeHost {
  hint(text: string): void;
  report(work: Promise<void>): void;
  hold(on: boolean): void;
  capture(): ProjectState;
  /** Deja la canción así. Acaba cuando ya suena. */
  change(state: ProjectState): Promise<void>;
  play(): void;
  /** Lo que alcanza la voz de quien canta, si lo ha dicho. */
  voice(): VoiceRange | undefined;
  setVoice(voice: VoiceRange): void;
  /** El micro elegido. */
  device(): string;
  /** Lo que se cierra si se abre otra canción. */
  of: object;
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n).replace('-', '−'));

/** Subir o bajar la canción mientras suena, hasta dar con el tono de quien la canta. */
export function openTranspose(host: TransposeHost): void {
  const opened = findWindow('transpose');
  if (opened) return opened.raise();
  const { hint } = host;
  let before = host.capture();
  const chosen = new Set(tuneful(before));
  let by = 0;
  /** Lo que hay puesto ahora, y cómo quedó: si no es lo que hay, es que se ha tocado algo más mientras tanto. */
  let put: { by: number; channels: number[]; is: string } = { by: 0, channels: [], is: JSON.stringify(before) };
  let working: Promise<void> | undefined;

  /** La canción sin transportar, con lo que se haya cambiado desde que se abrió la ventana. */
  function base(): ProjectState {
    const now = host.capture();
    if (JSON.stringify(now) !== put.is) before = transposeProject(now, -put.by, put.channels);
    return before;
  }
  const same = (channels: readonly number[]) => put.by === by && (by === 0 || String(put.channels) === String(channels));
  /** Arrastrando llegan muchos cambios seguidos: solo cuenta el último. */
  function sync(): Promise<void> {
    return working ??= (async () => {
      for (let channels = [...chosen]; !same(channels); channels = [...chosen]) {
        const to = by;
        await host.change(transposeProject(base(), to, channels));
        put = { by: to, channels, is: JSON.stringify(host.capture()) };
      }
    })().finally(() => { working = undefined; });
  }
  const trial = createTrial('transpose', host.hold, () => {
    by = 0;
    host.report(sync());
  });

  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    return c.el;
  };
  const value = document.createElement('strong');
  const about = document.createElement('p');
  about.setAttribute('role', 'status');
  /** De qué a qué: la tonalidad, o el primer acorde si no se ha elegido ninguna. */
  function where(): string {
    const after = transposeProject(before, by, []);
    const chord = (s: ProjectState) => s.markers?.find((m) => m.kind === 'chord')?.name;
    const names = [before, after].map((s) => (s.key ? `${rootNames()[s.key.root]} ${t(`scale.${s.key.scale}`).toLowerCase()}` : chordLabel(chord(s) ?? '')));
    return !names[0] || by === 0 ? names[0] : names.join(' → ');
  }
  function show(): void {
    for (const c of controls) c.refresh();
    value.textContent = t('unit.semitones', { n: signed(by) });
    about.textContent = where();
    about.hidden = about.textContent === '';
  }
  const set = (to: number) => {
    by = Math.min(TRANSPOSE_MAX, Math.max(-TRANSPOSE_MAX, Math.round(to)));
    show();
    host.report(sync());
  };
  const step = (d: number) => {
    const b = keyButton('midi.transpose', () => set(by + d));
    b.removeAttribute('data-t');
    b.textContent = signed(d);
    b.setAttribute('aria-label', `${t('midi.transpose')} ${signed(d)}`);
    return b;
  };
  const rows = movable(before).map((c) => {
    const { el, refresh } = checkButton('transpose.channels', () => chosen.has(c.id), (on) => {
      if (on) chosen.add(c.id);
      else chosen.delete(c.id);
      set(by);
    });
    const name = document.createElement('span');
    name.textContent = c.name;
    const kind = document.createElement('small');
    kind.textContent = soundLabel(soundOfChannel(c)) ?? '';
    el.querySelector('span')!.replaceWith(name, kind);
    return use({ el, refresh });
  });
  const list = div('bring-list', ...rows);
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', t('transpose.channels'));
  const singer = forVoice(host, () => before, set);
  controls.push(singer);
  const what = document.createElement('p');
  what.textContent = t('transpose.what');

  const el = div('tab-practice tab-transpose bring', div('line', use(labelled('midi.transpose', knob({
    label: 'midi.transpose', min: -TRANSPOSE_MAX, max: TRANSPOSE_MAX, reset: 0, step: 1, hint, get: () => by, change: set, format: (n) => t('unit.semitones', { n: signed(Math.round(n)) }),
  }))), div('practice-now', value, div('practice-quick', ...[-1, 1].map(step), keyButton('play', host.play)))),
    about, singer.el, list, what, div('melody-foot', ...trial.buttons()));
  openWindow({
    id: 'transpose', of: host.of, title: () => t('transpose'),
    tabs: [{ id: 'transpose', label: () => t('transpose'), icon: '', createGui: () => el }],
    onClose(gone) {
      singer.close();
      trial.end(gone);
    },
  });
  show();
}

/** A qué tono le va bien la melodía a quien la canta: dice hasta dónde llega su voz, a mano o cantando, y mudio propone. */
function forVoice(host: TransposeHost, song: () => ProjectState, put: (by: number) => void): Control & { close(): void } {
  const { hint } = host;
  let melody = guessMelody(song());
  let voice = host.voice() ?? TYPICAL;
  const save = (next: VoiceRange) => {
    voice = next;
    host.setVoice(voice);
    refresh();
  };
  const channel = createSelect<number>('visual.param.melody', () => singable(song()).map((c) => ({ value: c.id, label: 'visual.param.melody', name: c.name })), () => melody ?? NaN, (id) => {
    melody = id;
    refresh();
  });
  const edge = (which: 'low' | 'high') => labelled(`transpose.${which}`, lcd({
    label: `transpose.${which}`, min: which === 'low' ? VOICE_MIN : VOICE_MIN + 1, max: which === 'low' ? VOICE_MAX - 1 : VOICE_MAX, reset: TYPICAL[which], step: 1, hint,
    get: () => voice[which], format: (n) => noteName(Math.round(n)), short: (n) => noteName(Math.round(n)),
    // La otra se aparta: siempre queda una por debajo de la otra.
    change(v) {
      const n = Math.round(v);
      save(which === 'low' ? { low: n, high: Math.max(voice.high, n + 1) } : { low: Math.min(voice.low, n - 1), high: n });
    },
  }, 'lcd'));
  const [low, high] = [edge('low'), edge('high')];

  const mic = document.createElement('button');
  mic.type = 'button';
  mic.className = 'tuner-mic';
  mic.innerHTML = MIC_ICON;
  mic.append(tag(document.createElement('span'), 'text', 'transpose.sing'));
  mic.setAttribute('aria-pressed', 'false');
  const says = document.createElement('p');
  says.setAttribute('role', 'status');
  let asked = 0;
  let release = () => {};
  const quiet = () => {
    asked++;
    release();
    release = () => {};
    mic.setAttribute('aria-pressed', 'false');
  };
  mic.onclick = async () => {
    if (mic.getAttribute('aria-pressed') === 'true') {
      quiet();
      return refresh();
    }
    quiet();
    const mine = asked;
    mic.setAttribute('aria-pressed', 'true');
    says.textContent = t('transpose.singing');
    const finder = new RangeFinder();
    let found = '';
    try {
      const leave = await listenPitch((hz) => {
        finder.hear(hz, performance.now() / 1000);
        const { range } = finder;
        if (!range || range.low === range.high || found === `${range.low} ${range.high}`) return;
        found = `${range.low} ${range.high}`;
        save(range);
      }, host.device());
      if (mine !== asked) leave();
      else release = leave;
    } catch {
      if (mine !== asked) return;
      quiet();
      says.textContent = t('tuner.denied');
    }
  };

  let by = 0;
  const go = keyButton('transpose.put', () => put(by));
  function refresh(): void {
    for (const c of [channel, low, high]) c.refresh();
    const notes = melody === undefined ? [] : songMelody(song(), melody);
    const fit = fitVoice(notes, voice);
    by = fit?.by ?? 0;
    tag(go, 'text', 'transpose.put', { n: signed(by) });
    if (mic.getAttribute('aria-pressed') === 'true') return;
    if (!fit) return;
    const all = notes.map((n) => n.note);
    const range = { low: noteName(Math.min(...all)), high: noteName(Math.max(...all)) };
    says.textContent = [t('transpose.goes', range), t(fit.by === 0 ? 'transpose.fits' : 'transpose.better', { n: signed(fit.by) }),
      ...(fit.octave !== 0 ? [t(fit.octave < 0 ? 'transpose.lower' : 'transpose.higher')] : []),
      ...(fit.outside > 0 ? [t('transpose.outside', { n: Math.max(1, Math.round(fit.outside * 100)) })] : [])].join(' ');
  }
  const body = div('transpose-voice', div('line', channel.el, low.el, high.el), div('practice-quick', mic, go), says);
  const open = keyButton('transpose.voice', () => {
    body.hidden = !body.hidden;
    open.setAttribute('aria-expanded', String(!body.hidden));
    if (body.hidden) quiet();
    else refresh();
  });
  body.hidden = host.voice() === undefined;
  open.setAttribute('aria-expanded', String(!body.hidden));
  const el = div('transpose-singer', open, body);
  el.hidden = melody === undefined;
  return { el, refresh: () => { if (!body.hidden) refresh(); }, close: quiet };
}
