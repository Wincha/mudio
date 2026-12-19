export const done = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

/** La base de datos del navegador. Hay que cerrarla al acabar. */
export function connect(): Promise<IDBDatabase> {
  const request = indexedDB.open('web-studio', 2);
  request.onupgradeneeded = ({ oldVersion }) => {
    const db = request.result;
    if (oldVersion < 1) {
      db.createObjectStore('session');
      db.createObjectStore('samples', { keyPath: 'id' });
    }
    db.createObjectStore('environment');
  };
  return done(request);
}
