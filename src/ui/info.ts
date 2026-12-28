import type { Environment } from '../core/environment.ts';
import { shell } from '../core/shell.ts';
import { isAndroid } from '../core/shell-files.ts';
import type { AudioSystem } from '../engines/audio-system.ts';
import { t, type Key } from '../i18n/index.ts';
import { repository } from './agreement.ts';
import type { Control } from './drag-value.ts';
import { showDone } from './hint.ts';
import { forgets, install, installable, onInstallable } from './install.ts';
import { button, make, text } from './settings.ts';
import { openWindow } from './window.ts';

/** Quién lo hace. */
const AUTHOR = 'Dj’Wincha';
/** Cada cuánto se mide la memoria, en ms: el navegador tarda en contarla. */
const MEMORY = 10_000;

const notice = (file: string) => () => fetch(`/${file}-notice.txt`).then((r) => {
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return r.text();
});
/** Las licencias, cada una con su texto, que solo se trae al leerla. */
const LICENSES: { name: string; key?: Key; read(): Promise<string> }[] = [
  { name: 'mudio · AGPL-3.0', read: () => import('../../LICENSE?raw').then((m) => m.default) },
  { name: '', key: 'about.agreement', read: async () => (['agreement.music', 'agreement.samples', 'agreement.warranty', 'agreement.record'] as const).map((k) => t(k)).join('\n\n') },
  { name: '', key: 'about.voices', read: async () => (await Promise.all([notice('voices')(), notice('lighthouse')()])).join('\n\n') },
  { name: 'Outfit, Archivo, Barlow · OFL', read: async () => (await Promise.all([
    import('@fontsource-variable/outfit/LICENSE?raw'), import('@fontsource-variable/archivo/LICENSE?raw'), import('@fontsource/barlow/LICENSE?raw'),
  ])).map((m) => m.default).join('\n\n') },
  { name: '', key: 'about.components', read: notice('components') },
];

const megas = (bytes: number) => `${(bytes / 2 ** 20).toLocaleString(undefined, { maximumFractionDigits: 0 })} MB`;

/** La memoria de la página, con sus hilos y su WebAssembly. Solo la dicen los navegadores basados en Chromium. */
async function memory(): Promise<number | undefined> {
  const from = performance as Performance & { memory?: { usedJSHeapSize: number }; measureUserAgentSpecificMemory?(): Promise<{ bytes: number }> };
  try {
    if (crossOriginIsolated && from.measureUserAgentSpecificMemory) return (await from.measureUserAgentSpecificMemory()).bytes;
  } catch {
    // Con la página a medio cerrar, o sin aislar.
  }
  return from.memory?.usedJSHeapSize;
}

/** Con qué se ha abierto, y su versión. */
function program(): string {
  const found = /(Firefox|Edg|OPR|Chrome|Version)\/(\d+)/.exec(navigator.userAgent.replace(/Chrome\/\d+[\d. ]*(?=.*(?:Edg|OPR)\/)/, ''));
  const name = { Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[found?.[1] ?? ''] ?? found?.[1];
  const browser = name ? `${name} ${found![2]}` : '?';
  return shell ? `${t(isAndroid ? 'about.android' : 'about.desktop')} · ${browser}` : browser;
}

export interface InfoHost {
  version: string;
  system: AudioSystem;
  /** Avisa de lo que tarda en calcularse el audio, sobre el tiempo que tiene. Devuelve cómo dejar de hacerlo. */
  onLoad(listener: (load: number) => void): () => void;
}

/** La última parte de la configuración: qué es esto, cómo va y con qué licencias. */
export function createInfo(env: Environment, { version, system, onLoad }: InfoHost, report: (work: Promise<unknown>) => void): Control & { destroy(): void } {
  const rows = new Map<Key, HTMLElement>();
  const row = (key: Key, value = '') => {
    const cell = make('span', 'info-value');
    cell.textContent = value;
    rows.set(key, cell);
    return make('div', 'audio-row', text(key), cell);
  };
  const put = (key: Key, value: string) => {
    const cell = rows.get(key)!;
    if (cell.textContent !== value) cell.textContent = value;
  };
  let load = 0;
  const forget = onLoad((now) => { load = now; });

  const name = make('strong', 'info-name');
  name.textContent = `mudio ${version}`;
  const installer = make('div', 'line', button('install', install), text('install.tip', 'dim'));
  const offer = () => { installer.hidden = !installable(); };
  onInstallable(offer);
  offer();
  const about = make('section', 'box', make('h3', '', text('about')), name, row('info.author', AUTHOR),
    ...(env.agreement ? [row('about.when', new Date(env.agreement.date).toLocaleString())] : []),
    text('about.tip', 'dim'), installer, ...(forgets() ? [text('install.forgets', 'dim')] : []), repository());
  const licenses = make('section', 'box', make('h3', '', text('about.licenses')), text('about.licenses.tip', 'dim'), make('div', 'line info-licenses', ...LICENSES.map(({ name: label, key, read }) => {
    const b = key ? button(key, open) : make('button', 'key');
    if (!key) {
      b.type = 'button';
      b.textContent = label;
      b.onclick = open;
    }
    function open(): void {
      report(read().then((said) => {
        const page = make('div', 'license-text');
        page.textContent = said;
        page.tabIndex = 0;
        openWindow({ id: 'license', title: () => (key ? t(key) : label), over: 'settings', focus: () => page, tabs: [{ id: 'license', label: () => t('about.licenses'), icon: '', createGui: () => page }] });
      }));
    }
    return b;
  })));
  const state = make('section', 'box', make('h3', '', text('about.state')),
    row('about.program', program()), row('about.cores', String(navigator.hardwareConcurrency)), row('cpu'), row('about.memory'), row('about.stored'), row('about.sound'),
    make('div', 'line', button('about.copy', () => report(navigator.clipboard.writeText([name.textContent, ...[...rows].filter(([key]) => key !== 'info.author' && key !== 'about.when')
      .map(([key, cell]) => `${t(key)}: ${cell.textContent}`), navigator.userAgent].join('\n')).then(() => showDone(t('about.copied')))))), text('about.copy.tip', 'dim'));
  const el = make('div', 'settings-stack', about, licenses, state);

  let asked = -Infinity;
  function measure(): void {
    if (!state.checkVisibility()) return;
    put('cpu', `${Math.round(load * 100)} %`);
    const { ctx } = system;
    put('about.sound', `${ctx.sampleRate / 1000} kHz · ${Math.round((ctx.baseLatency + (ctx.outputLatency || 0)) * 1000)} ms`);
    if (performance.now() - asked < MEMORY) return;
    asked = performance.now();
    const unknown = t('about.unknown');
    if (!rows.get('about.memory')!.textContent) put('about.memory', '…');
    void memory().then((bytes) => put('about.memory', bytes === undefined ? unknown : megas(bytes)));
    void Promise.resolve(navigator.storage?.estimate?.()).catch(() => undefined).then((e) => put('about.stored', e?.usage === undefined ? unknown : megas(e.usage)));
  }
  const timer = setInterval(measure, 1000);
  return {
    el,
    // Al abrirse todavía no está en la página.
    refresh: () => void requestAnimationFrame(measure),
    destroy() {
      clearInterval(timer);
      forget();
    },
  };
}
