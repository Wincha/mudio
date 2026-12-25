/** Lo que la aplicación de escritorio (`desktop/`) deja pedir: sus órdenes están en `desktop/src/main.rs`. */
export interface Shell {
  /** Con bytes en vez de argumentos, van tal cual. */
  invoke<T>(command: string, args?: Record<string, unknown> | Uint8Array, options?: { headers: Record<string, string> }): Promise<T>;
}

/** Lo que manda la aplicación: los archivos que abre el sistema y, como texto, los avisos. */
export type ShellMessage = MessageEvent<{ open?: boolean } | string> & { additionalObjects?: ArrayLike<FileSystemFileHandle> };
interface WebView {
  addEventListener(type: 'message', listener: (e: ShellMessage) => void): void;
  addEventListener(type: 'sharedbufferreceived', listener: (e: Event & { getBuffer(): ArrayBuffer }) => void, options?: { once: boolean }): void;
}

const { __TAURI_INTERNALS__, chrome } = globalThis as { __TAURI_INTERNALS__?: Shell; chrome?: { webview?: WebView } };
/** En un navegador no está. */
export const shell = __TAURI_INTERNALS__;
/** Por donde manda cosas la ventana, en Windows. */
export const webview = shell && chrome?.webview;
