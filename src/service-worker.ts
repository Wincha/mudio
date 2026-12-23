/**
 * Lo que deja usar mudio sin conexión: al instalarse guarda todos los archivos de esta versión, y desde entonces la página
 * sale de ahí. Una versión nueva se guarda aparte y espera a que se pida (`ui/install.ts`): cambiar de una a otra a media
 * canción mezclaría sus archivos.
 */
export {};

// Con los tipos del DOM, `self` es una ventana.
interface Waits extends Event { waitUntil(work: Promise<unknown>): void }
interface Asks extends Waits { request: Request; respondWith(answer: Promise<Response>): void }
const worker = self as unknown as {
  addEventListener(type: 'install' | 'activate', run: (e: Waits) => void): void;
  addEventListener(type: 'fetch', run: (e: Asks) => void): void;
  addEventListener(type: 'message', run: (e: MessageEvent) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  location: Location;
};

/** Lo pone la compilación (`vite.config.ts`): la versión y sus archivos. */
declare const __FILES__: { version: string; files: string[] };
const { version, files } = __FILES__;
const PREFIX = 'mudio-';
const CACHE = PREFIX + version;
const ANY = { ignoreVary: true };

worker.addEventListener('install', (e) => {
  // Sin la caché del navegador: puede tener la página de antes.
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(files.map((file) => new Request(file, { cache: 'reload' })))));
});

worker.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // La anterior se queda: otra pestaña puede seguir con ella y pedir todavía algo suyo.
    const old = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key !== CACHE);
    for (const key of old.slice(0, -1)) await caches.delete(key);
    await worker.clients.claim();
  })());
});

worker.addEventListener('message', ({ data }) => { if (data === 'update') void worker.skipWaiting(); });

worker.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== worker.location.origin) return;
  const page = request.mode === 'navigate';
  if (page && url.pathname !== '/' && url.pathname !== '/index.html') return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // Con `match` de todas, también lo de la versión anterior. Unas peticiones dicen de qué página vienen y otras no: el
    // archivo es el mismo.
    return (await (page ? cache.match('/', ANY) : caches.match(request, ANY))) ?? fetch(request);
  })());
});
