import * as bench from './bench/bench.ts';
import { Channel } from './core/channel.ts';
import { createKit } from './core/kit.ts';
import { decodeSample } from './core/decode.ts';
import { createInstrument } from './core/instrument.ts';
import { Song } from './core/song.ts';
import { Transport } from './core/transport.ts';
import { ENGINE_IDS } from './engines/engine.ts';
import { createEngine } from './engines/index.ts';
import { createMaster } from './engines/worklet.ts';
import { startApp } from './ui/app.ts';
import { showHint } from './ui/hint.ts';
import { t, tag } from './i18n/index.ts';
import { openWindow } from './ui/window.ts';

const api = { ...bench, createInstrument, decodeSample, createEngine, ENGINE_IDS, Channel, Song, Transport, createKit, createMaster, openWindow };
declare global {
  interface Window { studio: typeof api }
}
window.studio = api;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const run = $<HTMLButtonElement>('run');
const log = $('log');
const app = startApp();
app.catch((e: Error) => { showHint(t('audio.failed', { error: e.message })); });

const guard = (f: () => Promise<void>) => () => f().catch((e: Error) => { log.textContent = t('bench.error', { error: e.message }); });

const copy = $<HTMLButtonElement>('copy');
copy.onclick = guard(async () => {
  await navigator.clipboard.writeText(log.textContent ?? '');
  tag(copy, 'text', 'bench.copied');
  setTimeout(() => { tag(copy, 'text', 'bench.copy'); }, 1500);
});

run.onclick = guard(async () => {
  run.disabled = true;
  try {
    await (await app).suspend();
    const results: Record<string, unknown> = { browser: navigator.userAgent };
    for (const id of ENGINE_IDS) {
      log.textContent = t('bench.running', { name: id });
      results[id] = {
        latency: await bench.measureLatency(id),
        glitches: [await bench.measureGlitches(id, 32), await bench.measureGlitches(id, 256)],
        cpu: [await bench.measureCpu(id, 32), await bench.measureCpu(id, 256)],
      };
    }
    log.textContent = JSON.stringify(results, null, 2);
  } finally {
    run.disabled = false;
  }
});
