import type { Channel } from '../core/channel.ts';
import { between, soloOf, type Solo } from '../core/marks.ts';
import { t } from '../i18n/index.ts';
import { say } from './keyboard.ts';
import { isMod } from './keys.ts';

interface Host {
  rows(): readonly { channel: Channel; row: { el: HTMLElement; setMarked(marked: boolean): void } }[];
  selected(): Channel | undefined;
  hint(text: string): void;
}

/** Los canales marcados del rack: lo que se haga en uno de ellos vale para todos. */
export interface RackMarks {
  has(channel: Channel): boolean;
  /** A quién le toca lo que se haga en uno, en el orden del rack: a todos los marcados, si es uno de ellos. */
  together(channel: Channel): Channel[];
  toggle(channel: Channel): void;
  /** Un clic en el nombre o en la luz. Dice si era para marcar; si no lo era, los quita. */
  click(channel: Channel, e: MouseEvent): boolean;
  /** Calla los demás. Repetirlo los deja como estaban. */
  solo(channel: Channel): void;
}

export function createRackMarks({ rows, selected, hint }: Host): RackMarks {
  let marked = new Set<Channel>();
  let kept: Solo<Channel> | undefined;
  // Los que no se ven, por estar en otro grupo, no entran: se haría algo en ellos sin saberlo.
  const seen = () => rows().filter(({ row }) => !row.el.hidden).map((r) => r.channel);
  const together = (channel: Channel) => {
    const all = marked.has(channel) ? seen().filter((c) => marked.has(c)) : [];
    return all.length > 0 ? all : [channel];
  };
  function show(): void {
    const count = seen().filter((c) => marked.has(c)).length;
    for (const { channel, row } of rows()) row.setMarked(marked.has(channel));
    if (marked.size === 0) return;
    const text = t('rack.marked', { count });
    hint(text);
    say(text);
  }
  const mark = (next: Iterable<Channel>) => {
    marked = new Set(next);
    show();
  };
  const toggle = (channel: Channel) => {
    const alive = new Set(seen().filter((c) => marked.has(c)));
    if (!alive.delete(channel)) alive.add(channel);
    mark(alive);
  };
  return {
    together, toggle,
    has: (channel) => marked.has(channel),
    click(channel, e) {
      const from = selected();
      if (e.shiftKey) mark(between(seen(), from ?? channel, channel));
      else if (isMod(e)) {
        // El elegido es el primero del grupo.
        if (marked.size === 0 && from && from !== channel) mark([from]);
        toggle(channel);
      } else {
        if (marked.size > 0) mark([]);
        return false;
      }
      return true;
    },
    solo(channel) {
      const all = new Map(rows().map((r) => [r.channel, r.channel.muted]));
      const next = soloOf(all, together(channel), kept);
      kept = next.kept;
      for (const [c, muted] of next.muted) if (c.muted !== muted) c.muted = muted;
    },
  };
}
