import { revive } from './shell-files.ts';
import { connect, done } from './storage.ts';

/** Un proyecto abierto o guardado hace poco. Solo donde el navegador da el archivo (Chromium): sin él, no se puede volver a abrir. */
export interface Recent {
  /** Del archivo, con su extensión. */
  name: string;
  handle: FileSystemFileHandle;
}

const MAX = 10;
const KEY = 'recent';

export async function loadRecent(): Promise<Recent[]> {
  const db = await connect();
  try {
    const list = (await done(db.transaction('session').objectStore('session').get(KEY) as IDBRequest<Recent[] | undefined>)) ?? [];
    return list.map(({ name, handle }) => ({ name, handle: revive(handle)! }));
  } finally {
    db.close();
  }
}

async function saveRecent(list: Recent[]): Promise<void> {
  const db = await connect();
  try {
    await done(db.transaction('session', 'readwrite').objectStore('session').put(list, KEY));
  } finally {
    db.close();
  }
}

async function without(list: readonly Recent[], handle: FileSystemFileHandle): Promise<Recent[]> {
  // Con uno que ya no está, Safari no contesta: falla.
  const same = await Promise.all(list.map((r) => r.handle === handle || r.handle.isSameEntry(handle).catch(() => false)));
  return list.filter((_, i) => !same[i]);
}

/** Lo pone el primero; si ya estaba, lo sube. Da la lista nueva. */
export async function rememberRecent(list: readonly Recent[], handle: FileSystemFileHandle): Promise<Recent[]> {
  const next = [{ name: handle.name, handle }, ...await without(list, handle)].slice(0, MAX);
  await saveRecent(next);
  return next;
}

/** Lo quita, porque ya no se puede abrir. Da la lista nueva. */
export async function forgetRecent(list: readonly Recent[], handle: FileSystemFileHandle): Promise<Recent[]> {
  const next = await without(list, handle);
  await saveRecent(next);
  return next;
}
