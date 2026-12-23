/** Los parámetros del ecualizador dinámico, en el orden de `fx/dynamic_eq.rs`: cuatro bandas y, detrás, los tiempos de todas. */
export const DYNAMIC_BANDS = [1, 2, 3, 4] as const;
type Own = 'freq' | 'q' | 'threshold' | 'range';
const START = [90, 350, 3000, 8000] as const;
export const DYNAMIC_EQ_PARAMS = [
  ...DYNAMIC_BANDS.flatMap((n) => {
    const id = <W extends Own>(what: W) => `${what}${n}` as `${W}${typeof n}`;
    return [
      { id: id('freq'), min: 20, max: 18000, reset: START[n - 1], unit: 'hertz', exp: true },
      { id: id('q'), min: 0.3, max: 10, reset: 1.2, unit: 'count', exp: true },
      { id: id('threshold'), min: -60, max: 0, reset: -30, unit: 'decibels', step: 0.1 },
      { id: id('range'), min: -18, max: 18, reset: 0, unit: 'decibels', step: 0.1 },
    ] as const;
  }),
  { id: 'attack', min: 0.0005, max: 0.2, reset: 0.01, unit: 'seconds', exp: true },
  { id: 'release', min: 0.01, max: 2, reset: 0.12, unit: 'seconds', exp: true },
] as const;
