import './api.ts';
import '../ui/theme.ts';
import * as bench from './bench.ts';
import { ENGINE_IDS } from '../engines/engine.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const run = $<HTMLButtonElement>('run');
const log = $('log');

const guard = (f: () => Promise<void>) => () => f().catch((e: Error) => { log.textContent = `Error: ${e.message}`; });

const copy = $<HTMLButtonElement>('copy');
copy.onclick = guard(async () => {
  await navigator.clipboard.writeText(log.textContent ?? '');
  copy.textContent = 'Copiado';
  setTimeout(() => { copy.textContent = 'Copiar resultado'; }, 1500);
});

run.onclick = guard(async () => {
  run.disabled = true;
  try {
    const results: Record<string, unknown> = { browser: navigator.userAgent };
    for (const id of ENGINE_IDS) {
      log.textContent = `Midiendo ${id}…`;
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
