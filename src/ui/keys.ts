/** Si se está pulsando la tecla de los atajos: Ctrl o, en un Mac, también Cmd. */
export const isMod = (e: { ctrlKey: boolean; metaKey: boolean }): boolean => e.ctrlKey || e.metaKey;

/** La letra de un atajo, en minúscula: la que está escrita en la tecla. Con otro alfabeto, la de su sitio en un teclado inglés. */
export const letterOf = (e: { key: string; code: string }): string => {
  const key = e.key.toLowerCase();
  return /^[a-z]$/.test(key) ? key : /^Key([A-Z])$/.exec(e.code)?.[1].toLowerCase() ?? '';
};
