import { t } from '../i18n/index.ts';

/** Lo que la ventana de la aplicación de escritorio (`desktop/`) deja pedir. En un navegador no está. */
interface Shell { invoke(command: 'ready' | 'close'): Promise<unknown> }
/** Por donde WebView2 manda los archivos que abre el sistema. */
type WebView = Omit<EventTarget, 'addEventListener'> & {
  addEventListener(type: 'message', listener: (e: MessageEvent<{ open?: boolean }> & { additionalObjects?: ArrayLike<FileSystemFileHandle> }) => void): void;
};
const { __TAURI_INTERNALS__: shell, chrome } = window as { __TAURI_INTERNALS__?: Shell; chrome?: { webview?: WebView } };

/** Si la página va dentro de la aplicación: ya está instalada, y no hay nada que guardar para usarla sin conexión. */
export const isDesktop = shell !== undefined;

/** `open`, un archivo que abre el sistema con mudio; `saved`, espera a que esté todo guardado. */
export function connectDesktop({ open, saved }: { open(file: FileSystemFileHandle): void; saved(): Promise<void> }): void {
  if (!shell) return;
  chrome?.webview?.addEventListener('message', ({ data, additionalObjects }) => {
    if (data?.open && additionalObjects?.[0]) open(additionalObjects[0]);
  });
  // El menú de un navegador (volver, recargar, imprimir) no pinta nada aquí. En los textos sí: copiar y pegar.
  addEventListener('contextmenu', (e) => {
    if (!(e.target as Element).closest('input, textarea, [contenteditable]')) e.preventDefault();
  });
  let closing = false;
  addEventListener('desktop-close', () => {
    if (closing) return;
    // Lo mismo que se mira al cerrar una pestaña.
    if (!dispatchEvent(new Event('beforeunload', { cancelable: true })) && !confirm(t('desktop.leave'))) return;
    closing = true;
    void saved().catch(console.error).finally(() => shell.invoke('close'));
  });
  void shell.invoke('ready');
}
