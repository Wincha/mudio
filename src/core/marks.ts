// Cuentas de los canales marcados del rack, para hacerles algo a todos a la vez. No se guardan con la canción.

/** De uno a otro, los dos incluidos, en el orden de la lista. */
export function between<T>(list: readonly T[], from: T, to: T): T[] {
  const [a, b] = [list.indexOf(from), list.indexOf(to)];
  return a < 0 || b < 0 ? [to] : list.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** La lista con los de `which` un puesto antes o después entre los que se ven. Ninguno adelanta a otro de ellos. */
export function blockMove<T>(list: readonly T[], which: ReadonlySet<T>, by: number, seen: (item: T) => boolean): T[] {
  const next = [...list];
  const order = list.filter((x) => which.has(x));
  if (by > 0) order.reverse();
  for (const item of order) {
    const from = next.indexOf(item);
    let at = from + by;
    while (at >= 0 && at < next.length && !seen(next[at])) at += by;
    if (at < 0 || at >= next.length || which.has(next[at])) continue;
    next.splice(from, 1);
    next.splice(at, 0, item);
  }
  return next;
}

/**
 * Los volúmenes al llevar uno a `value`: los demás cambian en la misma proporción. `before` es lo que tenía cada uno al empezar,
 * para que llegar a un tope y volver no los descuadre.
 */
export function shiftAll<T>(before: ReadonlyMap<T, number>, one: T, value: number, max: number): Map<T, number> {
  const from = before.get(one) ?? 0;
  return new Map([...before].map(([x, own]) => [x, x === one ? value : from === 0 ? own : Math.min(max, own * (value / from))]));
}

/** Lo que se está escuchando solo, y cómo estaba cada uno antes. */
export interface Solo<T> { alone: ReadonlySet<T>; before: ReadonlyMap<T, boolean> }

/** Quién calla al escuchar solo esos. Repetirlo con los mismos los deja como estaban. */
export function soloOf<T>(muted: ReadonlyMap<T, boolean>, which: readonly T[], last?: Solo<T>): { muted: Map<T, boolean>; kept?: Solo<T> } {
  // Se han encendido o apagado a mano: lo de antes ya no vale.
  const kept = last && [...muted].every(([x, off]) => off !== last.alone.has(x)) ? last : undefined;
  const before = kept?.before ?? muted;
  const alone = new Set(which);
  const same = kept?.alone.size === alone.size && [...alone].every((x) => kept.alone.has(x));
  if (same) return { muted: new Map([...muted].map(([x, off]) => [x, before.get(x) ?? off])) };
  return { muted: new Map([...muted.keys()].map((x) => [x, !alone.has(x)])), kept: { alone, before: new Map(before) } };
}
