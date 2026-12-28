import type { OutputClock } from '../core/live-clock.ts';
import type { Cores } from '../core/performance.ts';
import type { SoundKeeper } from '../core/sound-keeper.ts';
import type { SampleData } from '../core/types.ts';
import type { Link } from './link.ts';

/** El reloj de la salida, y lo que se usa de ella: lo cumple un `AudioContext`. */
export interface AudioOutput extends OutputClock {
  readonly sampleRate: number;
  readonly state: AudioContextState;
  /** Lo que se calcula de cada vez y lo que tarda después en oírse, en segundos. */
  readonly baseLatency: number;
  readonly outputLatency: number;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  /** Lee un archivo de audio, a su frecuencia. */
  decodeAudioData(file: ArrayBuffer): Promise<AudioBuffer>;
}

/** El motor, con el mezclador: los canales que se creen con él como salida suenan dentro. */
export interface Master {
  readonly link: Link;
  readonly context: Pick<AudioOutput, 'sampleRate'>;
}

/** Lo que está sonando, para dibujarlo. Como un `AnalyserNode` de 2048 muestras. */
export interface Watcher {
  readonly wave: Float32Array<ArrayBuffer>;
  /** En dB, de cero a la mitad de la frecuencia. */
  readonly spectrum: Float32Array<ArrayBuffer>;
  /** Pone en ellos lo último. */
  readWave(): void;
  readSpectrum(): void;
  close(): void;
}

export interface AudioDevice { id: string; name: string }

/** Lo que entra por un micro, hacia las pistas que lo escuchan. */
export interface OpenInput {
  /** Lo que tarda en llegar, en segundos, si se sabe. */
  readonly latency: number;
  close(): void;
}

/** Un micro que se mira desde la página, sin que suene. */
export interface Ear {
  readonly sampleRate: number;
  readonly latency: number;
  /** Las últimas muestras. */
  read(out: Float32Array<ArrayBuffer>): void;
  close(): void;
}

/** Un sonido suelto que está sonando. */
export interface Playing {
  /** Por dónde va, en segundos. */
  readonly position: number;
  /** Lo calla. Ya acabado, no hace nada. */
  stop(): void;
}
export interface PlayOptions {
  /** Desde dónde, en segundos. */
  from?: number;
  gain?: number;
  /** Si llega al final sin que lo callen. */
  ended?(): void;
}

/** El sonido del equipo: el que da el navegador o, en la aplicación de escritorio, el suyo. */
export interface AudioSystem {
  /** El de la aplicación, sin pasar por el navegador. */
  readonly own: boolean;
  readonly ctx: AudioOutput;
  readonly master: Master;
  /** `smoothing`, lo que queda en el espectro de la vez anterior. */
  watch(smoothing: number): Watcher;
  /** Toca un sonido que no es de ningún canal, por la pista Master. */
  play(sample: SampleData, options?: PlayOptions): Promise<Playing>;
  /** Vacío, el del sistema. `lost`, si se va después; sin avisar, vuelve solo. */
  openInput(device: string, lost: () => void): Promise<OpenInput>;
  /** El mismo micro, para mirarlo desde la página: `size` muestras de cada vez. */
  listen(device: string, size: number): Promise<Ear>;
  devices(input: boolean): Promise<AudioDevice[]>;
  /** Solo donde se puede elegir. */
  setOutput?(device: AudioDevice | undefined): Promise<void>;
  /** Si a cada bloque ayudan otros núcleos. En una página, el hilo de audio está solo. */
  setCores?(cores: Cores): void;
  /** Cierra la salida y la vuelve a abrir. Contesta si suena. */
  reopen(): Promise<boolean>;
  /** Quien hace que vuelva el sonido si se va la tarjeta. El de la aplicación lo hace solo. */
  readonly keeper?: SoundKeeper;
}

/** El micro tal cual llega: sin quitar eco ni ruido ni igualar el volumen, que es para tocar y cantar y no para una llamada. */
export const micOf = (device: string): MediaTrackConstraints => ({
  ...(device && { deviceId: { exact: device } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false,
});
/** Lo que dice el navegador que tarda. */
export const latencyOf = (stream: MediaStream): number =>
  Math.min(0.5, (stream.getAudioTracks()[0].getSettings() as MediaTrackSettings & { latency?: number }).latency || 0);
const mics = new Set<MediaStream>();
/**
 * Un iPhone calla con su interruptor de silencio lo que suena en una página, salvo que diga que es música; y con un micro
 * abierto tiene que decir que también graba. En los demás equipos no hace falta decir nada.
 */
export function tellSession(recording = mics.size > 0): void {
  const { audioSession } = navigator as Navigator & { audioSession?: { type: 'playback' | 'play-and-record' } };
  if (audioSession) audioSession.type = recording ? 'play-and-record' : 'playback';
}
export async function openMic(audio: MediaTrackConstraints | true): Promise<MediaStream> {
  tellSession(true);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio });
    mics.add(stream);
    return stream;
  } finally {
    tellSession();
  }
}
export function stopMic(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
  mics.delete(stream);
  tellSession();
}
export async function earOf(ctx: AudioContext, stream: MediaStream, size: number): Promise<Ear> {
  let source: MediaStreamAudioSourceNode;
  try {
    await ctx.resume();
    source = ctx.createMediaStreamSource(stream);
  } catch (e) {
    // Hay navegadores que no juntan un micro con un contexto de otra frecuencia: que no se quede abierto.
    stopMic(stream);
    throw e;
  }
  const analyser = ctx.createAnalyser();
  analyser.fftSize = size;
  source.connect(analyser);
  return {
    sampleRate: ctx.sampleRate, latency: latencyOf(stream),
    read: (out) => analyser.getFloatTimeDomainData(out),
    close() {
      source.disconnect();
      stopMic(stream);
    },
  };
}
/** Un sonido guardado en un archivo, a la frecuencia de la salida. */
export const decodeAt = (sampleRate: number, file: ArrayBuffer) => new OfflineAudioContext(1, 1, sampleRate).decodeAudioData(file);
