/** En qué cuerda y en qué traste se toca cada nota de una guitarra o de un bajo. Puro. */

/** La cuerda, contando desde la más aguda, y el traste: 0, al aire. */
export interface Place { string: number; fret: number }

/** Lo que suena cada cuerda al aire, de la más aguda a la más grave. */
const GUITAR = [64, 59, 55, 50, 45, 40];
const BASS = [43, 38, 33, 28];
/** Las afinaciones que se pueden elegir, de guitarra y de bajo. Con la normal, la sexta baja a re si la canción lo pide. */
const TUNED = {
  normal: [GUITAR, BASS], dropD: [[64, 59, 55, 50, 45, 38], [43, 38, 33, 26]], half: [GUITAR.map((n) => n - 1), BASS.map((n) => n - 1)],
  whole: [GUITAR.map((n) => n - 2), BASS.map((n) => n - 2)], dadgad: [[62, 57, 55, 50, 45, 38], BASS], openG: [[62, 59, 55, 50, 43, 38], BASS],
} as const satisfies Record<string, readonly [readonly number[], readonly number[]]>;
export const TUNINGS = Object.keys(TUNED) as (keyof typeof TUNED)[];
/** Hasta dónde se pone la cejilla, que es solo de las guitarras. */
export const CAPO_MAX = 9;
export interface Tablature { tuning: keyof typeof TUNED; capo: number }
export const TABLATURE: Tablature = { tuning: 'normal', capo: 0 };
export const isGuitar = (program: number) => program >= 24 && program <= 31;
/** El último traste. */
const LAST = 20;
/** Lo que abarca la mano, en trastes. */
const REACH = 4;
/** Las maneras de tocar cada acorde que se comparan. */
const SHAPES = 24;

/** La afinación, sin la cejilla, de un sonido General MIDI con esas notas. Nada si no es una guitarra ni un bajo de cuerdas. */
export function tuningFor(program: number, notes: readonly number[], { tuning, capo } = TABLATURE): readonly number[] | undefined {
  const low = Math.min(...notes);
  const [guitar, bass] = TUNED[tuning];
  if (isGuitar(program)) return tuning === 'normal' && (low - capo === 38 || low - capo === 39) ? TUNED.dropD[0] : guitar;
  // Con cinco cuerdas, la de más es la de siempre bajo la cuarta.
  if (program >= 32 && program <= 37) return low < bass[3] ? [...bass, bass[2] - 10] : bass;
  return undefined;
}

interface Shape {
  places: (Place | undefined)[];
  /** Entre qué trastes puede tener el índice. Al aire, donde sea. */
  hand?: [number, number];
  cost: number;
}

/** Las maneras de tocar esas notas a la vez, de la más fácil a la más difícil. */
function shapesOf(notes: readonly number[], tuning: readonly number[]): Shape[] {
  const out: Shape[] = [];
  const places: Place[] = [];
  const used = new Set<number>();
  const walk = (i: number, low: number, high: number) => {
    if (i === notes.length) {
      const pressed = high > 0;
      const fingers = new Set(places.filter((p) => p.fret > low).map((p) => p.string)).size + Number(pressed);
      // Cuantos menos dedos, menos abiertos y más cerca de la cejuela, mejor.
      out.push({ places: [...places], hand: pressed ? [Math.min(low, Math.max(1, high - REACH + 1)), low] : undefined, cost: (pressed ? (high - low) * 0.6 + low * 0.12 : 0) + fingers * 0.3 + Math.max(0, fingers - 4) * 6 });
      return;
    }
    tuning.forEach((open, s) => {
      const fret = notes[i] - open;
      if (used.has(s) || fret < 0 || fret > LAST) return;
      const [down, up] = fret === 0 ? [low, high] : [Math.min(low, fret), Math.max(high, fret)];
      if (up > 0 && up - down > REACH) return;
      used.add(s);
      places.push({ string: s + 1, fret });
      walk(i + 1, down, up);
      places.pop();
      used.delete(s);
    });
  };
  walk(0, Infinity, 0);
  return out.sort((a, b) => a.cost - b.cost).slice(0, SHAPES);
}

/**
 * Dónde se toca cada nota de cada acorde, moviendo la mano lo menos posible. De un acorde que no se puede tocar entero se quitan
 * notas de en medio (sin sitio); lo que no cabe en el mástil, a otra octava. Con cejilla, los trastes se cuentan desde ella.
 */
export function fingerings(chords: readonly (readonly number[])[], open: readonly number[], capo = 0): (Place | undefined)[][] {
  const tuning = open.map((n) => n + capo);
  const [lowest, highest] = [Math.min(...tuning), Math.max(...tuning) + LAST];
  const known = new Map<string, Shape[]>();
  const all = chords.map((chord) => {
    const fit = chord.map((note) => {
      let n = note;
      while (n < lowest) n += 12;
      while (n > highest) n -= 12;
      return n;
    });
    const key = fit.join();
    let shapes = known.get(key);
    if (!shapes) {
      // La más grave y la más aguda son las que más se oyen.
      let keep = [...new Set(fit)].sort((a, b) => a - b);
      while (keep.length > tuning.length) keep.splice(keep.length >> 1, 1);
      let found = shapesOf(keep, tuning);
      while (found.length === 0 && keep.length > 1) {
        const without = keep.map((_, i) => keep.filter((_, k) => k !== i));
        const order = [...without.slice(1, -1), ...(without.length > 1 ? [without[0], without[without.length - 1]] : [])];
        const next = order.find((notes) => shapesOf(notes, tuning).length > 0) ?? order[0];
        keep = next;
        found = shapesOf(keep, tuning);
      }
      shapes = found.map((s) => {
        const left = [...keep];
        const own = [...s.places];
        return { ...s, places: fit.map((n) => {
          const k = left.indexOf(n);
          if (k < 0) return undefined;
          left.splice(k, 1);
          return own.splice(k, 1)[0];
        }) };
      });
      known.set(key, shapes);
    }
    return shapes;
  });

  // El camino más corto por todas: lo que cuesta cada una y lo que se mueve la mano hasta ella.
  interface Way { cost: number; hand?: number; from: number }
  const ways: Way[][] = [];
  all.forEach((shapes, i) => {
    const before = ways[i - 1];
    ways.push(shapes.map((s) => {
      if (!before) return { cost: s.cost, hand: s.hand?.[1], from: -1 };
      let best: Way = { cost: Infinity, from: 0 };
      before.forEach((w, k) => {
        // Se mueve lo justo para llegar; al aire, se queda donde estaba.
        const hand = s.hand ? Math.min(s.hand[1], Math.max(s.hand[0], w.hand ?? s.hand[1])) : w.hand;
        const cost = w.cost + s.cost + Math.abs((hand ?? 0) - (w.hand ?? hand ?? 0)) * 0.6;
        if (cost < best.cost) best = { cost, hand, from: k };
      });
      return best;
    }));
  });
  const out: (Place | undefined)[][] = [];
  let k = ways.at(-1)?.reduce((best, w, i, row) => (w.cost < row[best].cost ? i : best), 0) ?? 0;
  for (let i = all.length - 1; i >= 0; i--) {
    out[i] = all[i][k].places;
    k = ways[i][k].from;
  }
  return out;
}
