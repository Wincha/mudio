/** Los parches de una batería, o los pads de un teclado, que tocan un canal del rack aunque no sea el elegido. */

/** Una nota que manda un equipo, por uno de sus 16 canales (de 0 a 15). */
export interface Pad { channel: number; note: number }

const same = (a: Pad, b: Pad) => a.channel === b.channel && a.note === b.note;
const whole = (x: unknown, most: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= most;

export const hitBy = (pads: readonly Pad[], pad: Pad) => pads.some((p) => same(p, pad));
export const withoutPad = (pads: readonly Pad[], pad: Pad) => pads.filter((p) => !same(p, pad));

/** Los de cada canal, con ese en el de ese lugar: cada pad es de uno solo. Para que toque varios están las capas. */
export const withPad = (kit: readonly (readonly Pad[])[], at: number, pad: Pad) => kit.map((pads, i) => (i !== at ? withoutPad(pads, pad)
  : hitBy(pads, pad) ? [...pads] : [...pads, pad]));

/** Lee los de un proyecto: lo que no valga se ignora. */
export function readPads(from: unknown): Pad[] {
  const out: Pad[] = [];
  for (const raw of Array.isArray(from) ? from : []) {
    const { channel, note } = (raw ?? {}) as Partial<Pad>;
    if (whole(channel, 15) && whole(note, 127) && !hitBy(out, { channel, note })) out.push({ channel, note });
  }
  return out;
}
