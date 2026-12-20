/** Para leer lo que puede venir de cualquier sitio. */
export const text = (x: unknown) => String(x).slice(0, 500);
/** Acaba dentro de un estilo: solo se acepta exactamente esto. */
export const color = (x: unknown) => (typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x) ? x : undefined);
