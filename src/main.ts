import * as bench from './bench/bench.ts';
import { decodeSample } from './core/decode.ts';
import { createInstrument, type Instrument, type ParamChanges } from './core/instrument.ts';
import type { SampleData } from './core/types.ts';
import { ENGINE_IDS } from './engines/engine.ts';
import { createEngine } from './engines/index.ts';

const api = { ...bench, createInstrument, decodeSample, createEngine, ENGINE_IDS };
declare global {
  interface Window { studio: typeof api }
}
window.studio = api;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const file = $<HTMLInputElement>('file');
const run = $<HTMLButtonElement>('run');
const log = $('log');
const params = $<HTMLFormElement>('params');

let ctx: AudioContext | undefined;
let sample: SampleData | undefined;
let instrument: Instrument | undefined;

// Nombres de las notas: la nota MIDI 60 es C5.
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12)}`;

const slider = (name: string) => params.elements.namedItem(name) as HTMLInputElement;

function readParams(): ParamChanges {
  const value = (name: string) => slider(name).valueAsNumber;
  const end = slider('end');
  return {
    root: value('root'), start: value('start'),
    end: end.value === end.max ? Infinity : end.valueAsNumber,
    envelope: {
      delay: value('delay'), attack: value('attack'), hold: value('hold'),
      decay: value('decay'), sustain: value('sustain'), release: value('release'),
    },
  };
}

function showParams(): void {
  for (const input of params.querySelectorAll('input')) {
    const n = input.valueAsNumber;
    input.nextElementSibling!.textContent =
      input.name === 'root' ? noteName(n) : input.name === 'sustain' ? `${Math.round(n * 100)} %` : `${n.toFixed(3)} s`;
  }
}
params.oninput = () => {
  showParams();
  instrument?.setParams(readParams());
};
showParams();

const guard = (f: () => Promise<void>) => () => f().catch((e: Error) => { log.textContent = `Error: ${e.message}`; });

file.onchange = guard(async () => {
  const picked = file.files?.[0];
  if (!picked) return;
  ctx ??= new AudioContext({ latencyHint: 'interactive' });
  sample = await decodeSample(ctx, await picked.arrayBuffer());
  const seconds = sample.channels[0].length / sample.sampleRate;
  for (const name of ['start', 'end']) slider(name).max = String(seconds);
  slider('start').value = '0';
  slider('end').value = slider('end').max;
  showParams();
  instrument?.dispose();
  instrument = undefined;
  instrument = await createInstrument(ctx, sample, readParams());
  log.textContent = `${picked.name}: ${sample.channels.length} canal(es), ${seconds.toFixed(2)} s`;
});

// Dos filas de teclado: Z = do central, Q = una octava más.
const KEYS = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];
addEventListener('keydown', (e) => {
  const key = KEYS.indexOf(e.code);
  if (key < 0 || e.repeat || e.ctrlKey || e.metaKey) return;
  void ctx?.resume();
  instrument?.noteOn(60 + key, { pressedAt: e.timeStamp });
});
addEventListener('keyup', (e) => {
  const key = KEYS.indexOf(e.code);
  if (key >= 0) instrument?.noteOff(60 + key, e.timeStamp);
});
// Al perder el foco no llega el keyup: sin esto, las notas se quedarían sonando.
addEventListener('blur', () => instrument?.stopAll());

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
