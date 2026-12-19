import type { Note, SampleData } from '../core/types.ts';
import { createEngine } from '../engines/index.ts';
import type { EngineId } from '../engines/engine.ts';
import type { FromProbe, ToProbe } from '../worklets/protocol.ts';
import probeUrl from '../worklets/probe.worklet.ts?worker&url';

const SR = 48000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function note(n: Partial<Note> = {}): Note {
  return {
    when: 0, duration: 0.5, note: 60, root: 60, velocity: 1, start: 0, end: Infinity,
    adsr: { attack: 0, decay: 0, sustain: 1, release: 0 }, ...n,
  };
}

export function synthSample(f: (i: number) => number, seconds: number, channels = 1): SampleData {
  const pcm = () => Float32Array.from({ length: seconds * SR }, (_, i) => f(i));
  return { sampleRate: SR, channels: Array.from({ length: channels }, pcm) };
}

export async function renderOffline(id: EngineId, sample: SampleData, notes: Note[], seconds: number) {
  const ctx = new OfflineAudioContext(2, Math.round(seconds * SR), SR);
  const engine = await createEngine(id, ctx, sample);
  for (const n of notes) engine.noteOn(n);
  await engine.flush();
  const t0 = performance.now();
  const buffer = await ctx.startRendering();
  return { buffer, ms: performance.now() - t0 };
}

/** Coste de CPU: cuántas veces más rápido que el tiempo real se renderizan `voices` voces. */
export async function measureCpu(id: EngineId, voices: number) {
  const seconds = 4;
  const sample = synthSample((i) => Math.sin(i * 0.05) * 0.5, seconds * 2.5, 2);
  const notes = Array.from({ length: voices }, (_, i) =>
    note({ note: 55 + (i % 12) + 0.5, velocity: 1 / voices, duration: seconds }));
  const runs: number[] = [];
  for (let i = 0; i < 3; i++) runs.push((await renderOffline(id, sample, notes, seconds)).ms);
  const ms = median(runs);
  return { voices, ms, load: ms / (seconds * 1000) };
}

/** Algunos dispositivos (p. ej. el audio de WSL) aceptan el contexto pero no llegan a arrancar. */
async function waitForClock(ctx: AudioContext): Promise<void> {
  const limit = performance.now() + 3000;
  while (ctx.currentTime < 0.2) {
    if (performance.now() > limit) throw new Error('El dispositivo de audio no arranca: el reloj no avanza');
    await sleep(20);
  }
}

async function withProbe<T>(
  id: EngineId, sample: SampleData,
  run: (x: { ctx: AudioContext; engine: Awaited<ReturnType<typeof createEngine>>; ask: (m: ToProbe) => Promise<FromProbe>; send: (m: ToProbe) => void }) => Promise<T>,
): Promise<T> {
  const ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: SR });
  try {
    await ctx.resume();
    await ctx.audioWorklet.addModule(probeUrl);
    const probe = new AudioWorkletNode(ctx, 'probe', {
      outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
    });
    // En silencio: los pulsos de la medida de latencia se oirían como clics.
    probe.connect(new GainNode(ctx, { gain: 0 })).connect(ctx.destination);
    const engine = await createEngine(id, ctx, sample, probe);
    const send = (m: ToProbe) => probe.port.postMessage(m);
    const ask = (m: ToProbe) => new Promise<FromProbe>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`La sonda no responde a "${m.type}"`)), 5000);
      probe.port.onmessage = ({ data }) => { clearTimeout(timer); resolve(data); };
      send(m);
    });
    await waitForClock(ctx);
    return await run({ ctx, engine, ask, send });
  } finally {
    await ctx.close();
  }
}

/** Latencia desde la llamada a noteOn hasta que el sonido entra en el grafo y hasta la salida estimada. */
export async function measureLatency(id: EngineId, triggers = 40) {
  return withProbe(id, synthSample(() => 0.1, 0.02), async ({ ctx, engine, ask }) => {
    const graph: number[] = [];
    const output: number[] = [];
    for (let i = 0; i < triggers; i++) {
      const onset = ask({ type: 'arm' });
      await sleep(5);
      const now = ctx.currentTime;
      const pressed = performance.now();
      engine.noteOn(note({ duration: 0.02 }));
      const msg = await onset;
      if (msg.type !== 'onset') throw new Error('Respuesta inesperada de la sonda');
      const stamp = ctx.getOutputTimestamp();
      graph.push((msg.time - now) * 1000);
      output.push(stamp.performanceTime! + (msg.time - stamp.contextTime!) * 1000 - pressed);
      await sleep(30 + Math.random() * 20);
    }
    return {
      graphMs: summary(graph),
      outputMs: summary(output),
      baseLatencyMs: ctx.baseLatency * 1000,
      outputLatencyMs: ctx.outputLatency * 1000,
    };
  });
}

/**
 * Sostiene `voices` voces de señal constante: cualquier salto es un corte dentro del grafo.
 * El retraso del reloj de audio frente al del sistema delata los cortes en la salida.
 */
export async function measureGlitches(id: EngineId, voices: number, seconds = 3, blockMain = true) {
  return withProbe(id, synthSample(() => 1, (seconds + 2) * 2), async ({ ctx, engine, ask, send }) => {
    const stats = () => (ctx as { playbackStats?: { underrunEvents?: number; underrunDuration?: number } }).playbackStats;
    for (let i = 0; i < voices; i++) {
      engine.noteOn(note({ note: 60 + (i % 12), velocity: 0.1 / voices, duration: seconds + 2 }));
    }
    await engine.flush();
    await sleep(500);
    send({ type: 'reset' });
    const underruns = stats()?.underrunEvents;
    const audio0 = ctx.currentTime;
    const wall0 = performance.now();
    if (blockMain) {
      while (performance.now() - wall0 < 500);
    }
    await sleep(seconds * 1000 - (performance.now() - wall0));
    const audio = ctx.currentTime - audio0;
    const wall = (performance.now() - wall0) / 1000;
    const result = await ask({ type: 'read' });
    if (result.type !== 'stats') throw new Error('Respuesta inesperada de la sonda');
    const after = stats()?.underrunEvents;
    return {
      voices,
      peak: result.peak,
      maxStep: result.maxStep,
      clockLagMs: (wall - audio) * 1000,
      underruns: after === undefined || underruns === undefined ? null : after - underruns,
    };
  });
}

function median(xs: number[]): number {
  return [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
}

function summary(xs: number[]) {
  const s = [...xs].sort((a, b) => a - b);
  return { median: median(s), p95: s[Math.floor(s.length * 0.95)], max: s[s.length - 1] };
}
