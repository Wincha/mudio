/** Se guardan por su nombre: solo se añade. */
export const CORES = ['auto', 'all', 'one'] as const;
export type Cores = (typeof CORES)[number];
export const SMOOTHNESS = ['auto', 'full', 'low'] as const;
export type Smoothness = (typeof SMOOTHNESS)[number];

/** Cuánto se reparte el trabajo y cada cuánto se pinta lo que se mueve. Es de este equipo. */
export interface PerformanceOptions { cores: Cores; smooth: Smoothness }

export function readPerformance(raw: unknown): PerformanceOptions {
  const { cores, smooth } = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return { cores: CORES.find((x) => x === cores) ?? 'auto', smooth: SMOOTHNESS.find((x) => x === smooth) ?? 'auto' };
}

/** Lo más que se calcula a la vez: cada cálculo lleva su motor y su memoria. */
const MOST = 8;
/** Cuántos cálculos largos caben a la vez en un equipo de tantos núcleos. En automático deja libre la mitad, que es lo que se está usando. */
export function lanes(cores: Cores, count = globalThis.navigator?.hardwareConcurrency || 1): number {
  if (cores === 'one') return 1;
  return Math.max(1, Math.min(cores === 'all' ? MOST : 4, cores === 'all' ? count - 1 : Math.floor(count / 2)));
}

/** Como `Promise.all(items.map(work))`, con tantos a la vez como `width`. Al fallar uno no empieza ninguno más. */
export async function inLanes<T, R>(width: number, items: readonly T[], work: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const done: R[] = [];
  let next = 0;
  let failed = false;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        done[i] = await work(items[i], i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  }));
  return done;
}
