import { chordLabel, rootNames } from '../core/note-name.ts';
import { soundOfChannel } from '../core/channel-file.ts';
import type { ProjectState } from '../core/project-state.ts';
import { movable, TRANSPOSE_MAX, transposeProject, tuneful } from '../core/transpose.ts';
import { t } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, type Control } from './drag-value.ts';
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
  const what = document.createElement('p');
  what.textContent = t('transpose.what');

  const el = div('tab-practice tab-transpose bring', div('line', use(labelled('midi.transpose', knob({
    label: 'midi.transpose', min: -TRANSPOSE_MAX, max: TRANSPOSE_MAX, reset: 0, step: 1, hint, get: () => by, change: set, format: (n) => t('unit.semitones', { n: signed(Math.round(n)) }),
  }))), div('practice-now', value, div('practice-quick', ...[-1, 1].map(step), keyButton('play', host.play)))),
    about, list, what, div('melody-foot', ...trial.buttons()));
  openWindow({
    id: 'transpose', of: host.of, title: () => t('transpose'),
    tabs: [{ id: 'transpose', label: () => t('transpose'), icon: '', createGui: () => el }],
    onClose: trial.end,
  });
  show();
}
