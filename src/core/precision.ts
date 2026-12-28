/**
 * Con cuántas muestras alrededor se lee cada una de un sample cuando suena a otro tono o a otra frecuencia. Más, agudos más limpios y
 * más gasto. En el orden de `resample.rs`; se guardan por su nombre: solo se añade.
 */
export const PRECISIONS = ['linear', 'cubic', 'sinc16', 'sinc32', 'sinc64', 'sinc128', 'sinc256'] as const;
export type Precision = (typeof PRECISIONS)[number];
/** Al componer manda que no se corte; al exportar, que suene lo mejor posible. */
export const LIVE_PRECISION: Precision = 'cubic';
export const EXPORT_PRECISION: Precision = 'sinc64';

export const readPrecision = (raw: unknown): Precision | undefined => PRECISIONS.find((p) => p === raw);
