import type { PackedTable } from './own-tables.ts';
import type { SampleRef, StoredSample } from './project-file.ts';
import { revive } from './shell-files.ts';
import { connect, done } from './storage.ts';

/** Lo que hay que saber para seguir donde se dejó. */
export interface Session {
  /** Proyecto en JSON. */
  state: string;
  /** Las tablas de ondas propias que usa. Falta en lo guardado antes de que las hubiera. */
  tables?: Record<string, PackedTable>;
  name: string;
  /** Si tiene cambios que no están en ningún archivo. */
  unsaved: boolean;
  pattern: number;
  /** Samples que siguen sin aparecer. */
  missing?: SampleRef[];
  /** Archivo donde se guardó, para seguir guardando encima. Solo en Chromium. */
  handle?: FileSystemFileHandle;
}
interface Stored extends Session {
  /** Los samples que usa, estén o no guardados. Falta en lo guardado antes de que hubiera copias. */
  samples?: SampleRef[];
  /** Cuándo, si es una copia. */
  time?: number;
}

/** Una copia de seguridad de lo que hubo abierto. */
export interface Copy { key: string; name: string; time: number }
const COPY = 'copy:';
const TAB = 'tab:';
const MAX_COPIES = 12;
/** Lo que se espera a que se cierre la página de antes, si es esta misma recargada, o a saber que hay otra. */
const [OWN, OTHER] = [2000, 300];
const lock = (key: string) => `mudio:${key}`;

/** Se queda ese nombre mientras viva la página. Contesta si ha podido, esperando como mucho eso. */
function hold(name: string, wait: number): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks.request(name, { signal: AbortSignal.timeout(wait) }, () => {
      resolve(true);
      return new Promise(() => {});
    }).catch(() => resolve(false));
  });
}

/** Dónde guarda esta pestaña: donde siempre o, si otra lo está usando, en un sitio suyo. */
export async function claimSession(): Promise<string> {
  if (!('locks' in navigator)) return 'current';
  const mine = sessionStorage.getItem('session');
  const claim = async (key: string, wait: number) => {
    if (!await hold(lock(key), wait)) return undefined;
    sessionStorage.setItem('session', key);
    return key;
  };
  // Al duplicar una pestaña se copia también lo que recuerda: entonces lo tiene la otra.
  return (mine && await claim(mine, OWN)) || await claim('current', mine === 'current' ? 0 : OTHER) || await claim(TAB + crypto.randomUUID(), OWN) || 'current';
}

async function withStores<T>(work: (records: IDBObjectStore, samples: IDBObjectStore, end: Promise<void>) => Promise<T>, mode: IDBTransactionMode = 'readwrite'): Promise<T> {
  const db = await connect();
  try {
    const t = db.transaction(['session', 'samples'], mode);
    const end = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error);
    });
    // Si falla antes de que nadie lo espere, ya se verá el fallo de lo que lo causó.
    end.catch(() => {});
    return await work(t.objectStore('session'), t.objectStore('samples'), end);
  } finally {
    db.close();
  }
}

/** Todo lo guardado, por su clave: lo de cada pestaña y las copias. */
async function recordsIn(store: IDBObjectStore): Promise<Map<string, Stored>> {
  const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
  return new Map(keys.flatMap((key, i) => (typeof key === 'string' && (key === 'current' || key.startsWith(TAB) || key.startsWith(COPY)) ? [[key, values[i] as Stored]] : [])));
}

/** Quita los samples que ya no usa nadie. Con algo guardado antes de que se apuntaran, no se sabe: espera. */
const clean = () => withStores(async (store, samples, end) => {
  const records = [...(await recordsIn(store)).values()];
  if (records.some((r) => !r.samples)) return;
  const used = new Set(records.flatMap((r) => r.samples!.map((s) => s.id)));
  for (const key of await done(samples.getAllKeys())) if (!used.has(key as string)) samples.delete(key);
  await end;
});

/** Los que usaba lo último guardado: mientras sean los mismos, no hay nada que limpiar. */
let cleaned = '';

/**
 * Guarda en el navegador, para que recargar la página no pierda nada. Los samples van de uno en uno y aparte: si alguno no
 * cabe, lo demás se guarda igual. Devuelve los que no han cabido.
 */
export async function saveSession(key: string, session: Session, samples: readonly StoredSample[], time?: number): Promise<StoredSample[]> {
  const have = new Set(await withStores((_, store) => done(store.getAllKeys()), 'readonly') as string[]);
  // Un sample no cambia nunca: solo se escriben los nuevos.
  const write = async (all: readonly StoredSample[]) => {
    const lost: StoredSample[] = [];
    for (const s of all) {
      await withStores(async (_, store, end) => {
        store.put(s);
        await end;
      }).catch((e: unknown) => {
        console.error(e);
        lost.push(s);
      });
    }
    return lost;
  };
  let lost = await write(samples.filter((s) => !have.has(s.id)));
  const refs = samples.map(({ id, name, bytes }) => ({ id, name, size: bytes.byteLength }));
  await withStores(async (store, _, end) => {
    store.put({ ...session, samples: refs, ...(time !== undefined && { time }) } satisfies Stored, key);
    await end;
  });
  const now = refs.map((r) => r.id).join();
  if (now !== cleaned || lost.length > 0) {
    await clean();
    cleaned = now;
    // Puede que ahora quepan.
    if (lost.length > 0) lost = await write(lost);
  }
  return lost;
}

export function loadSession(key: string): Promise<{ session: Session; samples: StoredSample[] } | undefined> {
  return withStores(async (store, all) => {
    const stored = await done(store.get(key) as IDBRequest<Stored | undefined>);
    if (!stored) return undefined;
    const { samples: refs, time: _, ...session } = { ...stored, handle: revive(stored.handle) };
    if (!refs) return { session, samples: await done(all.getAll() as IDBRequest<StoredSample[]>) };
    const found = await Promise.all(refs.map((r) => done(all.get(r.id) as IDBRequest<StoredSample | undefined>)));
    // Los que no cupieron faltan, como los de un archivo sin ellos.
    const missing = [...session.missing ?? [], ...refs.filter((_, i) => !found[i])];
    return { session: { ...session, missing }, samples: found.filter((s) => s !== undefined) };
  }, 'readonly');
}

/** Las copias que hay, la última primero. */
export const listCopies = (): Promise<Copy[]> => withStores(async (store) =>
  [...await recordsIn(store)].flatMap(([key, { name, time = 0 }]) => (key.startsWith(COPY) ? [{ key, name, time }] : [])).sort((a, b) => b.time - a.time), 'readonly');

/** Guarda una copia, y olvida las más antiguas si ya hay muchas. */
export async function keepCopy(session: Session, samples: readonly StoredSample[], time = Date.now()): Promise<void> {
  await saveSession(`${COPY}${time}`, { ...session, unsaved: true }, samples, time);
  await prune();
}
const prune = async () => {
  const old = (await listCopies()).slice(MAX_COPIES);
  if (old.length === 0) return;
  await withStores(async (store, _, end) => {
    for (const { key } of old) store.delete(key);
    await end;
  });
  await clean();
};

/** Aparta lo guardado como una copia, tal cual esté: no se puede leer, pero quizá otra versión del programa sí. */
export const setAside = (key: string, time = Date.now()): Promise<void> => withStores(async (store, _, end) => {
  const stored = await done(store.get(key) as IDBRequest<Stored | undefined>);
  if (stored) store.put({ ...stored, time }, `${COPY}${time}`);
  await end;
});

/** Lo que dejaron otras pestañas al cerrarse: con cambios sin guardar, pasa a ser una copia. */
export async function adoptTabs(): Promise<void> {
  if (!('locks' in navigator)) return;
  const alive = new Set((await navigator.locks.query()).held?.map((l) => l.name));
  await withStores(async (store, _, end) => {
    let time = Date.now();
    for (const [key, stored] of await recordsIn(store)) {
      if (!key.startsWith(TAB) || alive.has(lock(key))) continue;
      store.delete(key);
      if (stored.unsaved) store.put({ ...stored, time: ++time }, `${COPY}${time}`);
    }
    await end;
  });
  await prune();
}
