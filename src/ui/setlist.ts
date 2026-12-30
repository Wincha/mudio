import { allSetlists, type ChosenSetlist, chooseSetlist, copySetlist, GAP_MAX, moveSong, newSetlist, type SetSong, type Setlist, type Stage } from '../core/setlist.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { div, keyButton } from './dom.ts';
import { labelled, lcd } from './drag-value.ts';
import { openConfirm, openName } from './forms.ts';
import { onMenu } from './long-press.ts';
import { openMenu } from './popup.ts';
import { findWindow, openWindow } from './window.ts';

export interface SetlistHost {
  stage: Stage;
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** Pregunta por canciones. */
  pick(): Promise<SetSong[]>;
  /** La que hay abierta. */
  current(): Promise<SetSong>;
  /** Pide permiso para leerlas todas, aún dentro del gesto: en pleno concierto no se puede preguntar. */
  allow(songs: readonly SetSong[]): Promise<void>;
  save(list: ChosenSetlist): Promise<void>;
  advance(): Promise<void>;
}

/** Lo que hay que volver a pintar cuando cambia algo. Nada con la ventana cerrada. */
let paint = () => {};
export const refreshSetlist = () => paint();

/** Pone canciones al final, y lo guarda. */
export async function addToSetlist({ stage, save }: Pick<SetlistHost, 'stage' | 'save'>, songs: readonly SetSong[]): Promise<void> {
  stage.list = { ...stage.list, songs: [...stage.list.songs, ...songs] };
  paint();
  await save(stage.list);
}

/** Las canciones de un concierto, en orden: al acabar una se pone la siguiente. */
export function openSetlist(host: SetlistHost): void {
  const opened = findWindow('setlist');
  if (opened) return opened.raise();
  const { stage, hint, report } = host;
  const put = (list: ChosenSetlist) => {
    stage.list = list;
    show();
    report(host.save(stage.list));
  };
  const change = (list: Partial<Setlist>) => put({ ...stage.list, ...list });

  const nameOf = (list: Setlist, i: number) => list.name || t('setlist.name', { n: i + 1 });
  const chosen = document.createElement('button');
  const called = document.createElement('span');
  chosen.append(called);
  chosen.type = 'button';
  chosen.className = 'select-box setlist-chosen';
  chosen.setAttribute('aria-haspopup', 'menu');
  chosen.onclick = () => {
    const { left, bottom } = chosen.getBoundingClientRect();
    const all = allSetlists(stage.list);
    const { at = 0 } = stage.list;
    const name = nameOf(stage.list, at);
    openMenu(left, bottom, t('setlist'), [[
      all.map((l, i) => ({ label: nameOf(l, i), checked: i === at, run: () => put(chooseSetlist(all, i)) })),
      [
        { label: t('setlist.new'), run: () => put(chooseSetlist([...all, newSetlist()], all.length)) },
        { label: t('setlist.copy'), run: () => put(chooseSetlist([...all, copySetlist(stage.list)], all.length)) },
        { label: t('marker.rename'), run: () => openName(name, t('accept'), left, bottom, (next) => { if (next !== name) change({ name: next }); }) },
        { label: t('menu.remove'), disabled: all.length === 1, run: () => openConfirm(t('setlist.remove', { name }), t('remove'), left, bottom, () => put(chooseSetlist(all.filter((_, i) => i !== at), Math.max(at - 1, 0)))) },
      ],
    ]]);
  };

  const now = document.createElement('strong');
  const after = document.createElement('p');
  const status = div('setlist-now', now, after);
  status.setAttribute('role', 'status');
  const list = div('setlist-songs');
  list.setAttribute('role', 'list');
  tag(list, 'label', 'setlist');
  const icon = (label: Key, svg: string, onclick: (e: MouseEvent) => void) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'setlist-icon';
    b.innerHTML = `<svg viewBox="0 0 16 16">${svg}</svg>`;
    tag(tag(b, 'label', label), 'title', label);
    b.onclick = onclick;
    return b;
  };

  function row(song: SetSong, i: number): HTMLElement {
    const { songs } = stage.list;
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'setlist-song';
    pick.textContent = `${i + 1}. ${song.name}`;
    pick.title = t('setlist.open', { name: song.name });
    if (song === stage.now) pick.setAttribute('aria-current', 'true');
    pick.onclick = () => report(host.allow([song]).then(() => stage.go(i)));
    const menu = (x: number, y: number) => openMenu(x, y, song.name, [[[
      { label: t('setlist.up'), disabled: i === 0, run: () => change({ songs: moveSong(songs, i, -1) }) },
      { label: t('setlist.down'), disabled: i === songs.length - 1, run: () => change({ songs: moveSong(songs, i, 1) }) },
      // La que suena dice cuál es la siguiente.
      { label: t('remove'), disabled: song === stage.now, run: () => change({ songs: songs.filter((s) => s !== song) }) },
    ]]]);
    const more = icon('setlist.more', '<path d="M3 8h.01M8 8h.01M13 8h.01"/>', () => {
      const { left, bottom } = more.getBoundingClientRect();
      menu(left, bottom);
    });
    more.setAttribute('aria-haspopup', 'menu');
    const auto = icon('setlist.auto', '<path d="M8 2v9M4.5 7.5L8 11l3.5-3.5M3 14h10"/>', () => {
      if (song.auto) delete song.auto;
      else song.auto = true;
      change({});
    });
    auto.setAttribute('aria-pressed', String(song.auto === true));
    // La primera no viene detrás de ninguna.
    auto.disabled = i === 0;
    const el = div('setlist-row', pick, auto, more);
    el.setAttribute('role', 'listitem');
    onMenu(pick, menu);
    return el;
  }

  const gap = labelled('setlist.gap', lcd({
    label: 'setlist.gap', min: 0, max: GAP_MAX, reset: 3, step: 1, hint, get: () => stage.list.gap, change: (v) => change({ gap: Math.round(v) }),
    format: (v) => `${Math.round(v)} s`, short: (v) => `${Math.round(v)} s`,
  }, 'lcd'));
  const add = keyButton('setlist.add', () => report(host.pick().then((songs) => addToSetlist(host, songs))));
  const addThis = keyButton('setlist.addThis', () => report(host.current().then((song) => addToSetlist(host, [song]))));
  const go = keyButton('setlist.start', () => {
    if (stage.on) return report(host.advance());
    report(host.allow(stage.list.songs).then(() => stage.go(0)));
  }, 'key primary');
  const end = keyButton('setlist.end', () => stage.stop());

  function show(): void {
    const { songs } = stage.list;
    const { next } = stage;
    called.textContent = nameOf(stage.list, stage.list.at ?? 0);
    chosen.setAttribute('aria-label', `${t('setlist')}: ${called.textContent}`);
    // En pleno concierto no se cambia.
    chosen.disabled = stage.on;
    now.textContent = stage.on ? `${stage.at + 1}/${songs.length} · ${stage.now!.name}` : t(songs.length > 0 ? 'setlist.ready' : 'setlist.empty');
    after.textContent = !stage.on ? t('setlist.tip') : next ? t(next.auto ? 'setlist.then' : 'setlist.thenWait', { name: next.name }) : t('setlist.last');
    const at = [...list.querySelectorAll('button')].indexOf(document.activeElement as HTMLButtonElement);
    list.replaceChildren(...songs.map(row));
    list.hidden = songs.length === 0;
    if (at >= 0) [...list.querySelectorAll('button')][at]?.focus();
    if (stage.on) list.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
    gap.refresh();
    end.hidden = !stage.on;
    go.disabled = songs.length === 0 || (stage.on && !stage.waiting && !next);
    tag(go, 'text', !stage.on ? 'setlist.start' : stage.waiting ? 'play' : 'setlist.next');
  }
  const el = div('tab-setlist', chosen, status, list, div('line', gap.el, add, addThis), div('melody-foot', end, go));
  openWindow({
    id: 'setlist', title: () => t('setlist'),
    tabs: [{ id: 'setlist', label: () => t('setlist'), icon: '', createGui: () => el }],
    onClose: () => { paint = () => {}; },
  });
  paint = show;
  show();
}
