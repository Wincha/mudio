import { t } from '../i18n/index.ts';
import { isDesktop } from './desktop.ts';
import { showNotice } from './hint.ts';

/** El aviso de Chromium de que se puede instalar, que TypeScript no conoce. */
interface InstallPrompt extends Event { prompt(): Promise<unknown> }
let prompt: InstallPrompt | undefined;
const listeners = new Set<() => void>();
const changed = () => { for (const l of listeners) l(); };

/** Si el navegador ofrece instalarlo como aplicación. Los demás lo tienen en su menú. */
export const installable = () => prompt !== undefined;
export const onInstallable = (listener: () => void) => void listeners.add(listener);
/**
 * Si el navegador borra lo que ha guardado una página cuando se le usa siete días sin abrirla. Lo hace Safari, y en un
 * iPhone, todos, que por dentro son Safari; instalada, no.
 */
export const forgets = () => 'GestureEvent' in window && !isDesktop && !matchMedia('(display-mode: standalone)').matches;
export function install(): void {
  void prompt?.prompt();
  // Solo vale una vez.
  prompt = undefined;
  changed();
}

/**
 * Guarda la aplicación para usarla sin conexión, y avisa cuando hay una versión nueva lista. `ready`, lo que hay que
 * esperar para poder recargar sin perder nada.
 */
export function goOffline(ready: () => Promise<void>): void {
  if (isDesktop) return;
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    prompt = e as InstallPrompt;
    changed();
  });
  addEventListener('appinstalled', () => {
    prompt = undefined;
    changed();
  });
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;
  void serviceWorker.register('/sw.js').then((registration) => {
    const offer = (next: ServiceWorker | null) => {
      // La primera vez no sustituye a nadie: no hay nada que contar.
      if (!next || !serviceWorker.controller) return;
      showNotice(t('update.ready'), t('update.now'), () => {
        serviceWorker.addEventListener('controllerchange', () => void ready().then(() => location.reload()), { once: true });
        next.postMessage('update');
      });
    };
    offer(registration.waiting);
    registration.addEventListener('updatefound', () => {
      const next = registration.installing;
      next?.addEventListener('statechange', () => { if (next.state === 'installed') offer(next); });
    });
  }, (e: unknown) => console.warn(e));
}

/** La pantalla no se apaga mientras suena o se graba: en un móvil, apagarla puede parar el audio. */
export function keepAwake(busy: () => boolean): () => void {
  let lock: WakeLockSentinel | undefined;
  let asking = false;
  return function update(): void {
    if (!('wakeLock' in navigator) || asking) return;
    if (!busy() || document.hidden) {
      void lock?.release();
      lock = undefined;
    } else if (!lock) {
      asking = true;
      navigator.wakeLock.request('screen').then((got) => {
        lock = got;
        // El navegador lo quita al esconder la página.
        got.addEventListener('release', () => { if (lock === got) lock = undefined; });
      }, () => {}).finally(() => {
        asking = false;
        // Ha podido parar mientras se pedía.
        if (lock && !busy()) update();
      });
    }
  };
}
