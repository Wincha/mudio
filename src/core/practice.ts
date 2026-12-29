/** Practicar una canción a otra velocidad, subiéndola poco a poco. Solo es de quien escucha: no va en el proyecto. */

/** En tantos por ciento de su velocidad. */
export const [PACE_MIN, PACE_MAX] = [25, 150];
/** Subir solo: cada cuántas vueltas, cuánto y hasta dónde. */
export interface Climb {
  every: number;
  by: number;
  to: number;
}
export const CLIMB: Climb = { every: 4, by: 5, to: 100 };

/** La velocidad que toca después de esa. Si ya ha llegado, o va por encima, nada. */
export const nextPace = (percent: number, { by, to }: Climb): number | undefined => (percent < to ? Math.min(to, percent + by) : undefined);
