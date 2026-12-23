import type { SampleData } from './types.ts';

const SR = 48000;

function render(seconds: number, f: (t: number, noise: number) => number): SampleData {
  // Ruido con semilla fija: los sonidos son siempre iguales.
  let seed = 1;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 2 ** 31;
  };
  const fade = (t: number) => Math.min(1, (seconds - t) / 0.01);
  return {
    sampleRate: SR,
    channels: [Float32Array.from({ length: seconds * SR }, (_, i) => f(i / SR, noise()) * fade(i / SR))],
  };
}

/** Los sonidos de fábrica, sintetizados aquí. Los cuatro primeros son los canales con los que arranca el programa. Se guardan por nombre. */
export function createKit(): { name: string; sample: SampleData }[] {
  let last = 0;
  // Diferencia entre muestras de ruido: deja solo los agudos.
  const bright = (n: number) => {
    const d = (n - last) / 2;
    last = n;
    return d;
  };
  const tau = 2 * Math.PI;
  return [
    // Tono que cae de 190 a 45 Hz; la fase es la integral de esa caída.
    { name: 'Kick', sample: render(0.45, (t) =>
      0.9 * Math.sin(tau * (45 * t + (145 / 28) * (1 - Math.exp(-28 * t)))) * Math.exp(-7 * t)) },
    { name: 'Clap', sample: render(0.3, (t, n) =>
      0.8 * bright(n) * (t < 0.03 ? Math.exp(-250 * (t % 0.01)) : Math.exp(-22 * (t - 0.03)))) },
    { name: 'Hat', sample: render(0.12, (t, n) => 0.6 * bright(n) * Math.exp(-45 * t)) },
    { name: 'Snare', sample: render(0.3, (t, n) =>
      0.4 * Math.sin(tau * 185 * t) * Math.exp(-22 * t) + 0.4 * n * Math.exp(-18 * t)) },
    // Al final: el ruido de los de arriba no cambia.
    { name: 'Open Hat', sample: render(0.45, (t, n) => 0.5 * bright(n) * Math.exp(-9 * t)) },
    // Entra poco a poco, como los granos al moverse.
    { name: 'Shaker', sample: render(0.14, (t, n) => 0.45 * bright(n) * Math.min(1, t / 0.025) * Math.exp(-32 * Math.max(0, t - 0.025))) },
  ];
}
