import type { Channel } from '../core/channel.ts';
import type { Song } from '../core/song.ts';
import { t, tag } from '../i18n/index.ts';
import { openName } from './forms.ts';
import { nextFrame } from './frames.ts';
import { openMenu } from './popup.ts';

/** Lo que enseña el rack: todo, los que solo tienen clips de audio, los que no están en ninguno o un grupo. */
type Shown = 'all' | 'audio' | 'none' | { group: string };

export interface RackGroups {
  /** El botón que elige lo que se ve. Sin nada que elegir, no se ve. */
  el: HTMLButtonElement;
  /** El grupo que se está viendo: lo nuevo entra en él. */
  readonly current: string | undefined;
  /** Lo vuelve a mirar todo en el próximo fotograma. */
  refresh(): void;
  /** Vuelve a enseñarlos todos: es otra canción. */
  reset(): void;
  /** En qué grupo van unos canales. */
  choose(channels: readonly Channel[], x: number, y: number): void;
}

interface Host {
  rows(): readonly { channel: Channel; row: { el: HTMLElement } }[];
  selected(): Channel | undefined;
  song: Song;
}

/** Los grupos del rack, que solo sirven para ver menos canales a la vez: no cambian cómo suena nada. */
export function createRackGroups({ rows, selected, song }: Host): RackGroups {
  let shown: Shown = 'all';
  const names = () => [...new Set(rows().flatMap(({ channel }) => channel.group ?? []))].sort((a, b) => a.localeCompare(b));
  /** Los que están en el playlist como audio y no tienen ni una nota: en el rack no hay nada que hacerles. */
  const onlyAudio = () => {
    const placed = new Set<unknown>(song.clips.flatMap((c) => c.audio ?? []));
    return new Set(rows().map((r) => r.channel).filter((c) => placed.has(c) && !song.patterns.some((p) => (p.notes.get(c)?.length ?? 0) > 0)));
  };

  const el = document.createElement('button');
  el.type = 'button';
  el.id = 'rack-filter';
  el.className = 'key';
  el.setAttribute('aria-haspopup', 'menu');
  tag(el, 'title', 'groups.tip');
  const nameOf = (s: Shown) => (typeof s === 'object' ? s.group : t(`groups.${s}`));
  const same = (a: Shown, b: Shown) => (typeof a === 'object' && typeof b === 'object' ? a.group === b.group : a === b);

  let frame = 0;
  function paint(): void {
    frame = 0;
    const all = names();
    const audio = onlyAudio();
    // Se ha ido el último de lo que se veía.
    if ((typeof shown === 'object' && !all.includes(shown.group)) || (shown === 'audio' && audio.size === 0) || (shown === 'none' && all.length === 0)) shown = 'all';
    el.hidden = all.length === 0 && audio.size === 0;
    el.textContent = nameOf(shown);
    el.classList.toggle('on', shown !== 'all');
    for (const { channel, row } of rows()) {
      const { group } = channel;
      const fits = shown === 'all' || (shown === 'audio' ? audio.has(channel) : shown === 'none' ? !group : shown.group === group);
      // El elegido se ve siempre: si no, no se sabría qué se está tocando.
      row.el.hidden = !fits && channel !== selected();
    }
  }
  const refresh = () => { frame ||= nextFrame(paint); };

  el.onclick = () => {
    const { left, bottom } = el.getBoundingClientRect();
    const item = (s: Shown) => ({ label: nameOf(s), checked: same(s, shown), run() { shown = s; paint(); } });
    const all = names();
    openMenu(left, bottom + 4, t('groups'), [[
      [item('all'), ...(onlyAudio().size > 0 ? [item('audio')] : []), ...(all.length > 0 ? [item('none')] : [])],
      ...(all.length > 0 ? [all.map((group) => item({ group }))] : []),
    ]], true);
  };

  return {
    el, refresh,
    get current() { return typeof shown === 'object' ? shown.group : undefined; },
    reset() {
      shown = 'all';
      refresh();
    },
    choose(channels, x, y) {
      const now = channels.every((c) => c.group === channels[0].group) ? { group: channels[0].group } : undefined;
      const put = (group: string | undefined) => { for (const c of channels) c.group = group; };
      openMenu(x, y, t('menu.group'), [[
        [{ label: t('groups.none'), checked: now !== undefined && now.group === undefined, run: () => put(undefined) }],
        names().map((name) => ({ label: name, checked: now?.group === name, run: () => put(name) })),
        [{ label: t('groups.new'), run: () => openName('', t('accept'), x, y, (name) => put(name || undefined)) }],
      ]], true);
    },
  };
}
