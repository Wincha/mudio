import type { Values } from './presets.ts';
import { FRAME, MAX_FRAMES } from './wave-tables.ts';

/** Una tabla de ondas del usuario. */
export interface OwnTable {
  name: string;
  /** Sus ondas seguidas, de `FRAME` muestras cada una. */
  data: Float32Array;
}
/** Como se guarda: en enteros de 16 bits, en base 64. */
export interface PackedTable { name: string; data: string }

/** Lo que vale el entero más grande. Las de fábrica llegan a 1,3. */
const PEAK = 1.5;
const tables = new Map<number, OwnTable & { packed?: string }>();

/** Un número que sale del contenido, y que cabe exacto en los ajustes de un instrumento. Nunca es 0. */
function idOf(name: string, pcm: Int16Array): number {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  const add = (x: number) => {
    a = Math.imul(a ^ x, 2654435761);
    b = Math.imul(b ^ x, 1597334677);
  };
  for (const c of name) add(c.codePointAt(0)!);
  for (const x of pcm) add(x);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (b & 0x1fffff) + (a >>> 0) || 1;
}

const bytesOf = (pcm: Int16Array) => new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
const toPcm = (data: Float32Array) => Int16Array.from(data, (x) => Math.max(-32767, Math.min(32767, Math.round((x / PEAK) * 32767))));

function keep(name: string, pcm: Int16Array): number {
  const id = idOf(name, pcm);
  if (!tables.has(id)) tables.set(id, { name, data: Float32Array.from(pcm, (x) => (x / 32767) * PEAK) });
  return id;
}

/** Apunta una tabla y da su número, que es lo que se guarda en los ajustes. No cambia nunca: otra es otro número. */
export const keepTable = (name: string, data: Float32Array): number => keep(name.slice(0, 100), toPcm(data));
export const ownTable = (id: number): OwnTable | undefined => tables.get(id);

/** Los números de las tablas que usan esos ajustes, sin repetir. */
export const idsIn = (all: Iterable<Values>): number[] =>
  [...new Set([...all].flatMap(({ own1 = 0, own2 = 0 }) => [own1, own2]))].filter((id) => id !== 0);

/** Lo que hay que guardar con los ajustes que las usan. */
export function packTables(ids: Iterable<number>): Record<string, PackedTable> {
  return Object.fromEntries([...ids].flatMap((id) => {
    const table = tables.get(id);
    if (!table) return [];
    if (!table.packed) {
      const bytes = bytesOf(toPcm(table.data));
      let text = '';
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      table.packed = btoa(text);
    }
    return [[id, { name: table.name, data: table.packed }]];
  }));
}

/** Apunta las que vienen en un archivo. Las que no son lo que dicen ser se dejan. */
export function keepTables(raw: unknown): void {
  if (typeof raw !== 'object' || raw === null) return;
  for (const [id, table] of Object.entries(raw)) {
    const { name, data } = (table ?? {}) as Record<string, unknown>;
    if (tables.has(Number(id)) || typeof name !== 'string' || name.length > 100 || typeof data !== 'string') continue;
    if (data.length > MAX_FRAMES * FRAME * 2 * 1.4) continue;
    let bytes;
    try {
      bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    } catch { continue; }
    if (bytes.length === 0 || bytes.length % (FRAME * 2) !== 0) continue;
    const pcm = new Int16Array(bytes.buffer);
    if (pcm.length <= MAX_FRAMES * FRAME && idOf(name, pcm) === Number(id)) keep(name, pcm);
  }
}
/** Solo para los tests: como si se acabara de abrir la página. */
keepTables.forget = () => tables.clear();
