import type { PackedTable } from './own-tables.ts';
import type { SampleRef, StoredSample } from './project-file.ts';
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
