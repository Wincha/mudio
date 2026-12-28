import type { Precision } from './precision.ts';
import { spectrum, SCOPE } from './analyzer.ts';
import { bands as toBands } from './console.ts';
import { renderProject, type Ending, type VideoPlan } from './export.ts';
import type { ProjectState } from './project-state.ts';
import type { Segment } from './step-sequencer.ts';
import type { SampleData } from './types.ts';
import { mediaAt, type MediaRef } from './media.ts';
import { playingAt, sceneOf } from './visual.ts';
import { DRAWERS } from './visual-draw.ts';
import { muxWebm, type Chunk, type WebmInput } from './webm.ts';

/**
 * Exportar a vídeo: el audio se calcula como siempre (a 48 kHz, la de Opus), y cada fotograma se pinta con los mismos
 * pintores que el visor, con lo que ha sonado justo antes. WebCodecs codifica y `webm.ts` lo junta. Sin librerías.
 */

export const VIDEO_SIZES = { '720p': [1280, 720], '1080p': [1920, 1080] } as const;
export type VideoSize = keyof typeof VIDEO_SIZES;
export const FPS = 30;
const RATE = 48000;
/** Las bandas que ven los pintores, como en el visor. */
const BANDS = 32;
/** El `AnalyserNode` da −14 dB con un seno a toda escala; `spectrum`, 0. */
const ANALYSER = -14;

/** El paso del transporte en ese segundo, con los tramos del tempo. */
export function stepAt(segments: readonly Segment[], seconds: number): number {
  let s = segments[0];
  for (const next of segments) {
    if (next.time > seconds) break;
    s = next;
  }
  return s.step + (seconds - s.time) / s.stepSeconds;
}

/** La cabecera de Opus que va en el contenedor (RFC 7845). */
export function opusHead(channels: number, sampleRate: number, preSkip: number): Uint8Array {
  const head = new Uint8Array(19);
  head.set(new TextEncoder().encode('OpusHead'));
  const view = new DataView(head.buffer);
  head[8] = 1;
  head[9] = channels;
  view.setUint16(10, preSkip, true);
  view.setUint32(12, sampleRate, true);
  return head;
}

const both = new Float32Array(SCOPE * 2);
const db = new Float32Array(SCOPE / 2);

/** Lo que ha sonado justo antes de la muestra `at`: la onda en mono (`SCOPE` muestras) y el espectro en bandas. */
export function frameAudio({ channels, sampleRate }: SampleData, at: number, wave: Float32Array, bands: number[]): void {
  const [left, right = left] = channels;
  for (let i = 0; i < SCOPE; i++) {
    const k = at - SCOPE + i;
    const [l, r] = k >= 0 && k < left.length ? [left[k], right[k]] : [0, 0];
    both[i] = l;
    both[SCOPE + i] = r;
    wave[i] = (l + r) / 2;
  }
  spectrum(both, db);
  for (let i = 0; i < db.length; i++) db[i] += ANALYSER;
  toBands(db, sampleRate, BANDS, bands);
}

export interface VideoOptions {
  pattern?: number;
  ending: Ending;
  precision?: Precision;
  size: VideoSize;
  /** Con el audio, o solo la imagen. */
  audio: boolean;
  /** La imagen de una foto o un vídeo en ese segundo suyo. */
  media?(ref: MediaRef, time: number): Promise<CanvasImageSource | undefined>;
  progress?(done: number): void;
  signal?: AbortSignal;
}

/** Si este navegador puede exportar vídeo: el códec que usará, o nada. */
export async function videoCodec(size: VideoSize = '720p'): Promise<{ codec: string; id: WebmInput['video']['codec'] } | undefined> {
  if (typeof VideoEncoder === 'undefined' || typeof OffscreenCanvas === 'undefined') return undefined;
  const [width, height] = VIDEO_SIZES[size];
  for (const [codec, id] of [['vp09.00.10.08', 'V_VP9'], ['vp8', 'V_VP8']] as const) {
    const { supported } = await VideoEncoder.isConfigSupported({ codec, width, height, bitrate: bitrate(size), framerate: FPS }).catch(() => ({ supported: false }));
    if (supported) return { codec, id };
  }
  return undefined;
}
export const bitrate = (size: VideoSize) => (size === '1080p' ? 8e6 : 4e6);

/** Espera a que el codificador tenga sitio, sin llenar la memoria de fotogramas. */
async function room(encoder: { encodeQueueSize: number }): Promise<void> {
  while (encoder.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
}

/** El vídeo del proyecto, en WebM. Si se cancela, rechaza con `AbortError`. */
export async function renderVideo(state: ProjectState, sampleOf: (id: string) => Promise<SampleData>, options: VideoOptions): Promise<Blob> {
  const { pattern, ending, size, signal, progress } = options;
  const chosen = await videoCodec(size);
  if (!chosen) throw new Error('No video encoder');
  let plan: VideoPlan = { layers: [], seconds: (step) => step / 8, segments: [{ time: 0, step: 0, stepSeconds: 0.125 }], length: 16, start: 0 };
  // El audio, primero: un tercio de la barra.
  const audio = await renderProject(state, sampleOf, {
    pattern, ending, sampleRate: RATE, precision: options.precision, signal, plan: (p) => { plan = p; }, progress: (done) => progress?.(done / 3),
  });
  signal?.throwIfAborted();
  const length = audio.channels[0].length;
  const duration = length / RATE;
  const [width, height] = VIDEO_SIZES[size];

  const failed: unknown[] = [];
  const fail = (e: unknown) => { failed.push(e); };
  const video: Chunk[] = [];
  const copy = (chunk: EncodedVideoChunk | EncodedAudioChunk, to: Chunk[]) => {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    to.push({ timestamp: chunk.timestamp, key: chunk.type === 'key', data });
  };
  const videoEncoder = new VideoEncoder({ output: (chunk) => copy(chunk, video), error: fail });
  videoEncoder.configure({ codec: chosen.codec, width, height, bitrate: bitrate(size), framerate: FPS });

  const sound: Chunk[] = [];
  let description: Uint8Array | undefined;
  let audioEncoder: AudioEncoder | undefined;
  if (options.audio) {
    audioEncoder = new AudioEncoder({
      output(chunk, meta) {
        const given = meta?.decoderConfig?.description;
        if (given && !description) {
          description = ArrayBuffer.isView(given) ? new Uint8Array(given.buffer.slice(given.byteOffset, given.byteOffset + given.byteLength)) : new Uint8Array(given.slice(0));
        }
        copy(chunk, sound);
      },
      error: fail,
    });
    audioEncoder.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: 192000 });
    // De 20 en 20 ms, como los paquetes de Opus.
    const block = RATE / 50;
    for (let at = 0; at < length; at += block) {
      const frames = Math.min(block, length - at);
      const data = new Float32Array(frames * 2);
      data.set(audio.channels[0].subarray(at, at + frames));
      data.set((audio.channels[1] ?? audio.channels[0]).subarray(at, at + frames), frames);
      const chunk = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: frames, numberOfChannels: 2, timestamp: Math.round(at / RATE * 1e6), data });
      audioEncoder.encode(chunk);
      chunk.close();
      await room(audioEncoder);
    }
  }

  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d')!;
  const wave = new Float32Array(SCOPE);
  const bands: number[] = [];
  const smooth: number[] = Array(BANDS).fill(0);
  const count = Math.max(1, Math.ceil(duration * FPS));
  for (let i = 0; i < count; i++) {
    signal?.throwIfAborted();
    if (failed.length) throw failed[0];
    const time = i / FPS;
    frameAudio(audio, Math.round(time * RATE), wave, bands);
    // Como el `AnalyserNode` del visor, las bandas bajan poco a poco.
    for (let b = 0; b < BANDS; b++) smooth[b] = Math.max(bands[b], smooth[b] * 0.6 + bands[b] * 0.4);
    const step = stepAt(plan.segments, plan.start + time);
    // Los vídeos hay que llevarlos antes a su sitio: pintar no puede esperar.
    const shown = await Promise.all(plan.layers.map(async ({ visual: { media }, sequence, clips }) => {
      const moment = media && mediaAt({ clips, notes: sequence, total: media.seconds, seconds: plan.seconds, step });
      const source = moment && await options.media?.(media, moment.time);
      return source ? { source, width: media!.width, height: media!.height, moment } : undefined;
    }));
    g.fillStyle = '#000';
    g.fillRect(0, 0, width, height);
    plan.layers.forEach(({ visual, sequence }, k) => {
      DRAWERS[visual.id](g, {
        width, height, time, ...sceneOf(visual.id, sequence, step), playing: playingAt(sequence, step),
        wave, bands: smooth, info: state.info ?? {}, lyrics: state.lyrics ?? [], media: shown[k],
        songStep: ending === 'loop' ? step % plan.length : step, params: visual.params, over: k > 0,
      });
    });
    const frame = new VideoFrame(canvas, { timestamp: Math.round(time * 1e6), duration: Math.round(1e6 / FPS) });
    videoEncoder.encode(frame, { keyFrame: i % FPS === 0 });
    frame.close();
    await room(videoEncoder);
    progress?.(1 / 3 + (2 / 3) * (i + 1) / count);
  }
  await videoEncoder.flush();
  await audioEncoder?.flush();
  videoEncoder.close();
  audioEncoder?.close();
  if (failed.length) throw failed[0];

  // Lo que descarta el decodificador al principio: lo dice la cabecera del codificador, si la da.
  const preSkip = description && description.length >= 12 ? new DataView(description.buffer, description.byteOffset).getUint16(10, true) : 312;
  const file = muxWebm({
    video: { codec: chosen.id, width, height, chunks: video },
    audio: options.audio ? { codec: 'A_OPUS', sampleRate: RATE, channels: 2, private: description ?? opusHead(2, RATE, preSkip), delay: preSkip / RATE, chunks: sound } : undefined,
    duration,
  });
  return new Blob([file], { type: 'video/webm' });
}
