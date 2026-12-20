/** Los ajustes de algo que tiene mandos, como un efecto o un instrumento, por identificador de parámetro. */
export type Values = Readonly<Record<string, number>>;

export interface UserPreset { name: string; values: Values }
/** Los que ha guardado el usuario, según de qué son: `effect.reverb`. */
export type UserPresets = Readonly<Record<string, readonly UserPreset[]>>;

export const sameValues = (a: Values, b: Values) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

/** Añade un preset o cambia el que ya tuviera ese nombre. Salen ordenados. */
export function withPreset(all: UserPresets, kind: string, preset: UserPreset): UserPresets {
  const others = (all[kind] ?? []).filter((p) => p.name !== preset.name);
  return { ...all, [kind]: [...others, preset].sort((a, b) => a.name.localeCompare(b.name)) };
}

export function withoutPreset(all: UserPresets, kind: string, name: string): UserPresets {
  const { [kind]: own = [], ...rest } = all;
  const left = own.filter((p) => p.name !== name);
  return left.length > 0 ? { ...rest, [kind]: left } : rest;
}

/** Junta dos colecciones. Si un nombre está en las dos, vale el de `next`. */
export function mergePresets(all: UserPresets, next: UserPresets): UserPresets {
  return Object.entries(next).reduce((sum, [kind, own]) => own.reduce((to, p) => withPreset(to, kind, p), sum), all);
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Lee los de un archivo, que puede venir de cualquier sitio. Que los valores quepan es cosa de quien los use. */
export function readPresets(raw: unknown): UserPresets {
  let all: UserPresets = {};
  for (const [kind, own] of Object.entries(isObject(raw) ? raw : {})) {
    for (const p of Array.isArray(own) ? own : []) {
      if (!isObject(p) || typeof p.name !== 'string' || !p.name.trim() || !isObject(p.values)) continue;
      const values = Object.fromEntries(Object.entries(p.values).filter((e): e is [string, number] => Number.isFinite(e[1])));
      all = withPreset(all, kind, { name: p.name.trim().slice(0, 100), values });
    }
  }
  return all;
}
