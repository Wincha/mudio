import { SCOPE, spectrum as analyse } from '../core/analyzer.ts';
import type { AudioOptions } from '../core/environment.ts';
import { shell, webview } from '../core/shell.ts';
import { createInstrument, DEFAULTS } from '../core/instrument.ts';
import { decodeAt, earOf, micOf, openMic, stopMic, type AudioOutput, type AudioSystem } from './audio-system.ts';
import { Link } from './link.ts';
import { NativeClock, NativePort, type Moment } from './native-memory.ts';

/** Lo que espera el primer latido del motor, en ms, para saber qué hora es para él. */
const FIRST = 100;
/** Lo que se da a una nota para llegar antes de que toque, en segundos: así se sabe cuándo empieza. */
const SOON = 0.02;
/** El `AnalyserNode` da −14 dB con un seno a toda escala; el nuestro, 0. */
const ANALYSER = -14;

/** El reloj de la salida de la aplicación. No se para nunca: callado, no gasta casi nada. */
export class NativeOutput implements AudioOutput {
  readonly state = 'running';
  /**
   * De las horas del motor a las de la página, en ms. Los dos relojes son el mismo, contado desde otro sitio, y nada se lee antes
   * de escribirse: la diferencia es la menor que se haya visto.
   */
  private shift = Infinity;

  constructor(private readonly clock: Pick<NativeClock, 'read'>, readonly sampleRate: number, private readonly now = () => performance.now()) {}

  look(): Moment {
    const m = this.clock.read();
    if (m.now > 0) this.shift = Math.min(this.shift, this.now() - m.now * 1000);
    return m;
  }
  get currentTime(): number { return this.look().made / this.sampleRate; }
  get baseLatency(): number { return this.look().period / this.sampleRate; }
  get outputLatency(): number {
    const m = this.look();
    return Math.max(0, (m.made - m.heard) / this.sampleRate - (m.now - m.heardAt));
  }
  getOutputTimestamp(): Required<AudioTimestamp> {
    const m = this.look();
    return { contextTime: m.heard / this.sampleRate, performanceTime: m.now > 0 ? m.heardAt * 1000 + this.shift : 0 };
  }
  async resume(): Promise<void> {}
  async suspend(): Promise<void> {}
  decodeAudioData(file: ArrayBuffer): Promise<AudioBuffer> { return decodeAt(this.sampleRate, file); }
}

/**
 * El sonido de la aplicación de escritorio: el mismo motor, compilado para el procesador y hablando directamente con la tarjeta.
 * Rechaza donde no lo hay: entonces suena la página. `failed`, el nombre de la tarjeta elegida, si no está.
 */
export async function openNativeAudio({ output, rate, buffer }: AudioOptions): Promise<{ system: AudioSystem; failed?: string }> {
  if (!shell || !webview) throw new Error('Sin audio propio');
  const { invoke } = shell;
  const received = new Promise<ArrayBuffer>((resolve) => webview!.addEventListener('sharedbufferreceived', (e) => resolve(e.getBuffer()), { once: true }));
  const sampleRate = await invoke<number>('audio_open', { output: output?.name, rate, buffer });
  const memory = await received;
  const [port, clock] = [new NativePort(memory), new NativeClock(memory)];
  webview.addEventListener('message', ({ data }) => { if (data === 'audio') port.receive(); });
  const ctx = new NativeOutput(clock, sampleRate);
  // Cuanto antes se lea lo que acaba de escribir, mejor se sabe la diferencia entre los relojes.
  for (const from = performance.now(), turn = clock.turn; performance.now() - from < FIRST;) {
    if (clock.turn === turn) continue;
    ctx.look();
    break;
  }
  const master = { link: new Link(port), context: ctx };
  port.receive();

  const devices = async (input: boolean) => (await invoke<string[]>('audio_devices', { input })).map((name) => ({ id: name, name }));
  /** Para el navegador, el micro que se llama así. Sin haber abierto ninguno, no dice cómo se llaman. */
  const webMic = async (name: string) => (await navigator.mediaDevices.enumerateDevices()).find((d) => d.kind === 'audioinput' && d.label === name)?.deviceId;
  let chosen = output?.name;
  const system: AudioSystem = {
    own: true, ctx, master, devices,
    watch(smoothing) {
      const [wave, spectrum, both] = [new Float32Array(SCOPE), new Float32Array(SCOPE / 2), new Float32Array(2 * SCOPE)];
      const before = new Float32Array(SCOPE / 2);
      return {
        wave, spectrum,
        readWave() {
          clock.wave(both);
          for (let i = 0; i < SCOPE; i++) wave[i] = (both[i] + both[SCOPE + i]) / 2;
        },
        readSpectrum() {
          clock.wave(both);
          analyse(both, spectrum);
          for (let i = 0; i < spectrum.length; i++) {
            before[i] = smoothing * before[i] + (1 - smoothing) * 10 ** ((spectrum[i] + ANALYSER) / 20);
            spectrum[i] = 20 * Math.log10(before[i]);
          }
        },
        close() {},
      };
    },
    async play(sample, { from = 0, gain = 1, ended } = {}) {
      const voice = await createInstrument(ctx, sample, { start: from }, master);
      voice.setGains(gain, gain);
      const at = ctx.currentTime + SOON;
      voice.noteOn(DEFAULTS.root, { when: at });
      let over = false;
      const stop = () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        voice.dispose();
      };
      const left = sample.channels[0].length / sample.sampleRate - from;
      const timer = setTimeout(() => {
        stop();
        ended?.();
      }, 1000 * (SOON + left + ctx.outputLatency));
      return { get position() { return from + Math.max(0, ctx.currentTime - at); }, stop };
    },
    async openInput(name) {
      await invoke('audio_input', { name });
      return { get latency() { return ctx.look().input; }, close: () => void invoke('audio_input', {}) };
    },
    async listen(name, size) {
      let id = name && await webMic(name);
      if (name && !id) {
        stopMic(await openMic(true));
        id = await webMic(name);
      }
      // Un contexto solo para esto, que se cierra al acabar: lo que suena no pasa por la página.
      const own = new AudioContext();
      try {
        const ear = await earOf(own, await openMic(micOf(id ?? '')), size);
        return {
          ...ear,
          close() {
            ear.close();
            void own.close();
          },
        };
      } catch (e) {
        void own.close();
        throw e;
      }
    },
    async setOutput(device) {
      await invoke('audio_output', { name: device?.name });
      chosen = device?.name;
    },
    async reopen() {
      await invoke('audio_output', { name: chosen });
      return true;
    },
  };
  const failed = output && !(await devices(false)).some((d) => d.name === output.name) ? output.name : undefined;
  return { system, failed };
}
