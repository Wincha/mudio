import { asHandle, installPickers, isAndroid } from '../core/shell-files.ts';
import { installMidi } from '../core/shell-midi.ts';
import { shell, webview } from '../core/shell.ts';
import { t } from '../i18n/index.ts';
import { openChoice } from './forms.ts';
import { leaveFullScreen } from './full-screen.ts';
import { closePopup } from './popup.ts';
import { closeFront } from './window.ts';

/** Si la página va dentro de la aplicación: ya está instalada, y no hay nada que guardar para usarla sin conexión. */
export const isDesktop = shell !== undefined;
installPickers();
installMidi();

/** `open`, un archivo que abre el sistema con mudio; `saved`, espera a que esté todo guardado. */
export function connectDesktop({ open, saved }: { open(file: FileSystemFileHandle): void; saved(): Promise<void> }): void {
  if (!shell) return;
  webview?.addEventListener('message', ({ data, additionalObjects }) => {
    if (typeof data === 'object' && data?.open && additionalObjects?.[0]) open(additionalObjects[0]);
  });
  // Donde la ventana no da archivos del navegador.
  addEventListener('desktop-open', (e) => open(asHandle((e as CustomEvent).detail)));
  // El botón o el gesto de Android. Si no hay nada que cerrar, es suyo.
  addEventListener('desktop-back', (e) => { if (closePopup() || leaveFullScreen() || closeFront()) e.preventDefault(); });
  // Las barras de Android no las quita la ventana.
  if (isAndroid) document.addEventListener('fullscreenchange', () => void shell!.invoke('full_screen', { on: document.fullscreenElement !== null }).catch(console.warn));
  // El menú de un navegador (volver, recargar, imprimir) no pinta nada aquí. En los textos sí: copiar y pegar.
  addEventListener('contextmenu', (e) => {
    if (!(e.target as Element).closest('input, textarea, [contenteditable]')) e.preventDefault();
  });
  let closing = false;
  addEventListener('desktop-close', () => {
    if (closing) return;
    const close = () => {
      closing = true;
      void saved().catch(console.error).finally(() => shell!.invoke('close'));
    };
    // Lo mismo que se mira al cerrar una pestaña. Se pregunta aquí: la ventana de macOS no tiene los avisos de un navegador.
    if (dispatchEvent(new Event('beforeunload', { cancelable: true }))) return close();
    openChoice(t('desktop.leave'), [{ label: t('desktop.close'), run: close }], innerWidth / 2 - 160, innerHeight / 3);
  });
  void shell.invoke('ready');
}
