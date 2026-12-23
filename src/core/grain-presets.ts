const [BACK, ANY] = [1, 2];
const MONO = 1;

/** Los presets de fábrica del granular. Lo que no dicen queda como de fábrica, y suenan con el sample que se cargue. */
export const GRAIN_PRESETS = {
  pads: {
    freeze: { speed: 0, size: 0.18, density: 40, spray: 0.03, jitter: 0.6, spread: 0.8, ampAttack: 0.3, ampRelease: 1 },
    cloud: { speed: 0.1, size: 0.25, density: 30, spray: 0.35, jitter: 1, spread: 1, ampAttack: 0.6, ampRelease: 1.5 },
    shimmer: { speed: 0.05, size: 0.3, density: 28, spray: 0.2, jitter: 0.8, octaves: 0.5, spread: 1, ampAttack: 0.8, ampRelease: 2 },
    slow: { speed: 0.25, size: 0.12, density: 45, spray: 0.02, jitter: 0.3, spread: 0.6, ampAttack: 0.1, ampRelease: 0.8 },
    dark: { speed: 0.08, size: 0.35, density: 24, spray: 0.3, jitter: 1, spread: 0.9, cutoff: 1200, ampAttack: 0.8, ampRelease: 1.8 },
    detuned: { speed: 0.15, size: 0.2, density: 40, spray: 0.1, jitter: 0.7, scatter: 0.18, spread: 1, ampAttack: 0.4, ampRelease: 1 },
  },
  rhythm: {
    stutter: { speed: 0.5, size: 0.06, density: 8.7, spray: 0, jitter: 0, soft: 0.1, spread: 0 },
    machineGun: { speed: 0, size: 0.03, density: 17, spray: 0, jitter: 0, soft: 0.05, spread: 0.2 },
    popcorn: { speed: 0.4, size: 0.035, density: 14, spray: 0.4, jitter: 1, soft: 0.3, spread: 1, scatter: 2 },
    rain: { speed: 0.1, size: 0.02, density: 50, spray: 1.5, jitter: 1, soft: 0.6, spread: 1, octaves: 0.3, ampAttack: 0.2, ampRelease: 0.8 },
  },
  effects: {
    rewind: { speed: -1, size: 0.09, density: 35, direction: BACK },
    mirror: { speed: 0.3, size: 0.2, density: 30, spray: 0.15, direction: ANY, spread: 0.9 },
    swarm: { speed: 0.2, size: 0.05, density: 120, spray: 0.3, jitter: 1, scatter: 3, spread: 1 },
    buzz: { speed: 0.3, size: 0.012, density: 130, spray: 0, jitter: 0, soft: 0.8, spread: 0, mono: MONO },
    broken: { speed: 1, size: 0.07, density: 20, spray: 0.6, jitter: 1, soft: 0.1, direction: ANY, scatter: 5, spread: 1 },
    timeStretch: { speed: 0.5, size: 0.07, density: 45, spray: 0.005, jitter: 0.2, spread: 0 },
  },
} as const satisfies Record<string, Record<string, Readonly<Record<string, number>>>>;
