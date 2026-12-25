import type { Page } from '@playwright/test';
import { MAIL } from '../../src/engines/mail.ts';

/** Un mensaje al motor. Los números, como los escribe `engines/mail.ts`. */
export interface Sent { type: keyof typeof MAIL; mail: number[] }

/** Desde ahora se apunta lo que se le mande al motor. Se lee con `sent`. */
export const spyMail = (page: Page) => page.evaluate((names) => {
  const log: { type: string; mail: number[] }[] = [];
  Object.assign(window, { sent: log });
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (this: MessagePort, message: { kind?: number; mail?: Float64Array }, options?: StructuredSerializeOptions | Transferable[]) {
    if (message.mail) log.push({ type: names[message.kind!], mail: [...message.mail] });
    post.call(this, message, options as StructuredSerializeOptions);
  };
}, Object.fromEntries(Object.entries(MAIL).map(([name, kind]) => [kind, name])));

/** Lo apuntado de esas clases, y se olvida todo. */
export const sent = async (page: Page, ...types: Sent['type'][]) =>
  (await page.evaluate(() => (window as unknown as { sent: Sent[] }).sent.splice(0))).filter((m) => types.includes(m.type));
