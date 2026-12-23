/** Los parámetros del compresor de tres bandas, en el orden de `fx/multiband.rs`: los comunes y, detrás, los de cada una. */
export const MULTIBAND_BANDS = [1, 2, 3] as const;
type Own = 'threshold' | 'ratio' | 'below' | 'lift' | 'attack' | 'release' | 'gain';
const seconds = { unit: 'seconds', exp: true } as const;
const decibels = { unit: 'decibels', step: 0.1 } as const;

const START = [{ attack: 0.03, release: 0.25 }, { attack: 0.015, release: 0.15 }, { attack: 0.005, release: 0.08 }] as const;
export const MULTIBAND_PARAMS = [
  { id: 'crossLow', min: 40, max: 1000, reset: 150, unit: 'hertz', exp: true },
  { id: 'crossHigh', min: 1000, max: 12000, reset: 2500, unit: 'hertz', exp: true },
  { id: 'amount', min: 0, max: 1, reset: 1, unit: 'percent', step: 0.01 },
  { id: 'solo', min: 0, max: 3, reset: 0, step: 1, choices: ['off', 'lowBand', 'midBand', 'highBand'] },
  ...MULTIBAND_BANDS.flatMap((n) => {
    const id = <W extends Own>(what: W) => `${what}${n}` as `${W}${typeof n}`;
    const { attack, release } = START[n - 1];
    return [
      { id: id('threshold'), min: -60, max: 0, reset: -20, ...decibels },
      { id: id('ratio'), min: 1, max: 20, reset: 2.5, unit: 'ratio', exp: true },
      { id: id('below'), min: -80, max: -10, reset: -45, ...decibels },
      { id: id('lift'), min: 1, max: 10, reset: 1, unit: 'ratio', exp: true },
      { id: id('attack'), min: 0.0005, max: 0.2, reset: attack, ...seconds },
      { id: id('release'), min: 0.01, max: 2, reset: release, ...seconds },
      { id: id('gain'), min: -24, max: 24, reset: 0, ...decibels },
    ] as const;
  }),
] as const;
