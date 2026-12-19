import type { StoredSample } from './project-file.ts';

/** Lo que hay que saber para seguir donde se dejó. */
export interface Session {
  /** Proyecto en JSON. */
  state: string;
  name: string;
  /** Si tiene cambios que no están en ningún archivo. */
  unsaved: boolean;
  pattern: number;
  /** Archivo donde se guardó, para seguir guardando encima. Solo en Chromium. */
  handle?: FileSystemFileHandle;
}

const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function connect(): Promise<IDBDatabase> {
  const request = indexedDB.open('web-studio', 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('session');
    request.result.createObjectStore('samples', { keyPath: 'id' });
  };
  return done(request);
}

/** Copia de seguridad en el navegador, para que recargar la página no pierda nada. */
export async function saveSession(session: Session, samples: StoredSample[]): Promise<void> {
  const db = await connect();
  try {
    const t = db.transaction(['session', 'samples'], 'readwrite');
    const finished = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error);
    });
    const store = t.objectStore('samples');
    const keys = new Set(await done(store.getAllKeys()) as string[]);
    // Un sample no cambia nunca: solo se escriben los nuevos.
    for (const s of samples) if (!keys.delete(s.id)) store.put(s);
    for (const unused of keys) store.delete(unused);
    t.objectStore('session').put(session, 'current');
    await finished;
  } finally {
    db.close();
  }
}

export async function loadSession(): Promise<{ session: Session; samples: StoredSample[] } | undefined> {
  const db = await connect();
  try {
    const t = db.transaction(['session', 'samples']);
    const [session, samples] = await Promise.all([
      done(t.objectStore('session').get('current') as IDBRequest<Session | undefined>),
      done(t.objectStore('samples').getAll() as IDBRequest<StoredSample[]>),
    ]);
    return session && { session, samples };
  } finally {
    db.close();
  }
}
