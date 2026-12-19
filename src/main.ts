import * as bench from './bench/bench.ts';
import { decodeSample } from './core/decode.ts';
import type { SampleData } from './core/types.ts';
import { ENGINE_IDS, type Engine, type EngineId } from './engines/engine.ts';
import { createEngine } from './engines/index.ts';

const api = { ...bench, decodeSample, createEngine, ENGINE_IDS };
declare global {
  interface Window { studio: typeof api }
}
window.studio = api;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = $<HTMLSelectElement>('engine');
const file = $<HTMLInputElement>('file');
const run = $<HTMLButtonElement>('run');
const log = $('log');
for (const id of ENGINE_IDS) select.add(new Option(id));

let ctx: AudioContext | undefined;
let sample: SampleData | undefined;
let engine: Engine | undefined;

async function load(): Promise<void> {
  engine?.dispose();
  engine = undefined;
  if (ctx && sample) engine = await createEngine(select.value as EngineId, ctx, sample);
}

const guard = (f: () => Promise<void>) => () => f().catch((e: Error) => { log.textContent = `Error: ${e.message}`; });

file.onchange = guard(async () => {
  const picked = file.files?.[0];
  if (!picked) return;
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  sample = await decodeSample(ctx, await picked.arrayBuffer());
  await load();
  log.textContent = `${picked.name}: ${sample.channels.length} canal(es), ${(sample.channels[0].length / sample.sampleRate).toFixed(2)} s`;
});
select.onchange = guard(load);

// Dos filas de teclado: Z = do central, Q = una octava más.
const KEYS = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];
addEventListener('keydown', (e) => {
  const key = KEYS.indexOf(e.code);
  if (key < 0 || e.repeat || e.ctrlKey || e.metaKey) return;
  void ctx?.resume();
  engine?.noteOn(bench.note({ note: 60 + key, duration: 1, adsr: { attack: 0.001, decay: 0, sustain: 1, release: 0.05 } }));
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
