/** Lo que hace falta de un mando para entender lo que se escribe: su recorrido y cómo se lee cada posición. */
export interface Typed {
  min: number;
  max: number;
  format(value: number): string;
}

/** Cuánto vale cada unidad que se lee de dos maneras según lo grande que sea. */
const SCALES: Record<string, number> = { ms: 0.001, s: 1, hz: 1, khz: 1000, k: 1000 };
const plain = (text: string) => text.toLowerCase().replace(/[−–]/g, '-').replace(/\s/g, '');

/** El número de un texto y lo que lleve al lado, si empieza por él. */
function read(text: string): { number: number; rest: string; scale?: number } | undefined {
  const found = /^([+-]?\d*[.,]?\d+)(?:\/(\d+))?(.*)$/.exec(plain(text));
  if (!found) return undefined;
  const rest = found[3];
  return { number: Number(found[1].replace(',', '.')) / Number(found[2] ?? 1), rest, scale: Object.hasOwn(SCALES, rest) ? SCALES[rest] : undefined };
}

/**
 * La posición del mando que se lee como lo escrito, o la que más se le parezca. Vale con o sin la unidad: sin ella es la que
 * se ve ahora y, si en esa no cabe, la otra. No hay ninguna si no se entiende.
 */
export function typedValue(text: string, { min, max, format }: Typed, now: number): number | undefined {
  const wanted = plain(text);
  if (!wanted) return undefined;
  if (plain(format(now)) === wanted) return now;
  const all = Array.from({ length: max - min + 1 }, (_, i) => ({ at: min + i, text: plain(format(min + i)) }));
  const same = all.find((x) => x.text === wanted);
  if (same) return same.at;
  // Una nota: «C2», en un mando que la enseña detrás de los Hz.
  const note = all.find((x) => x.text.split('·')[1] === wanted);
  if (note) return note.at;
  const typed = read(wanted);
  if (!typed) return undefined;
  const clamp = (value: number) => Math.min(max, Math.max(min, Math.round(value)));
  let shown = all.flatMap((x) => {
    const own = read(x.text.split('·')[0]);
    return own ? [{ ...x, value: own.number * (own.scale ?? 1), scale: own.scale ?? 1 }] : [];
  });
  // El lado: «30 izq».
  if (typed.rest && typed.scale === undefined) {
    const letters = typed.rest.replace(/[%.]/g, '');
    const sided = shown.filter((x) => letters && x.text.includes(letters));
    if (sided.length > 0) shown = sided;
  }
  // Lo que se lee sin número, o sin el signo que se ha escrito, va por su posición.
  if (shown.length === 0 || (typed.number < 0 && min < 0 && shown.every((x) => x.value >= 0))) return clamp(typed.number);
  const low = Math.min(...shown.map((x) => x.value));
  const high = Math.max(...shown.map((x) => x.value));
  const scales = typed.scale !== undefined ? [typed.scale] : [shown.find((x) => x.at === now)?.scale ?? 1, ...new Set(shown.map((x) => x.scale))];
  const value = typed.number * (scales.find((s) => typed.number * s >= low && typed.number * s <= high) ?? scales[0]);
  let best = shown[0];
  const off = (x: typeof best) => Math.abs(x.value - value);
  for (const x of shown) if (off(x) < off(best) || (off(x) === off(best) && Math.abs(x.at - now) < Math.abs(best.at - now))) best = x;
  return best.at;
}
