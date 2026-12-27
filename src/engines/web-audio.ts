import type { AudioOptions } from '../core/environment.ts';
import { avoidHang } from '../core/live-clock.ts';
import { toAudioBuffer } from '../core/decode.ts';
import { SoundKeeper, type Sink } from '../core/sound-keeper.ts';
import { earOf, micOf, latencyOf, openMic, stopMic, tellSession, type AudioSystem } from './audio-system.ts';
import { createMaster } from './worklet.ts';

/** Elegir la tarjeta solo se puede en Chromium, y TypeScript todavía no lo conoce. */
type Context = AudioContext & Pick<Sink, 'setSinkId'>;

/** Un móvil baja la velocidad de su procesador cuando puede, y con el búfer más corto se oyen cortes. En segundos. */
const MOBILE_LATENCY = 0.04;
const isMobile = () => /Android|iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** El sonido del navegador. Siempre devuelve uno que suena; `failed`, el nombre de la tarjeta elegida, si no se ha podido usar. */
export async function openWebAudio({ output, rate, buffer }: AudioOptions): Promise<{ system: AudioSystem; failed?: string }> {
  tellSession();
  const latencyHint = buffer !== undefined ? buffer / 1000 : isMobile() ? MOBILE_LATENCY : 'interactive';
  let ctx: Context;
  try {
    ctx = new AudioContext({ latencyHint, sampleRate: rate });
  } catch (e) {
    // Esa frecuencia no la admite este equipo.
    console.error(e);
    ctx = new AudioContext({ latencyHint });
  }
  avoidHang(ctx);
  let failed: string | undefined;
  if (output && ctx.setSinkId) {
    try {
      await ctx.setSinkId(output.id);
    } catch (e) {
      console.error(e);
      failed = output.name;
    }
  }
  const master = await createMaster(ctx);
  const chosen = (ctx.setSinkId && output?.id) ?? '';
  const keeper = new SoundKeeper(ctx, chosen, failed ? '' : chosen, async () =>
    (await navigator.mediaDevices?.enumerateDevices() ?? []).filter((d) => d.kind === 'audiooutput').length);
  for (const type of ['statechange', 'error']) ctx.addEventListener(type, () => void keeper.look());
  navigator.mediaDevices?.addEventListener('devicechange', () => keeper.changed());
  const system: AudioSystem = {
    own: false, ctx, master,
    watch(smoothing) {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = smoothing;
      master.connect(analyser);
      const [wave, spectrum] = [new Float32Array(analyser.fftSize), new Float32Array(analyser.frequencyBinCount)];
      return {
        wave, spectrum,
        readWave: () => analyser.getFloatTimeDomainData(wave),
        readSpectrum: () => analyser.getFloatFrequencyData(spectrum),
        close: () => master.disconnect(analyser),
      };
    },
    async play(sample, { from = 0, gain = 1, ended } = {}) {
      await ctx.resume();
      const node = new AudioBufferSourceNode(ctx, { buffer: toAudioBuffer(sample) });
      const level = new GainNode(ctx, { gain });
      node.connect(level).connect(master);
      const at = ctx.currentTime;
      let over = false;
      const finish = () => {
        over = true;
        level.disconnect();
      };
      node.onended = () => {
        if (over) return;
        finish();
        ended?.();
      };
      node.start(at, from);
      return {
        get position() { return from + Math.max(0, ctx.currentTime - at); },
        stop() {
          if (over) return;
          node.stop();
          finish();
        },
      };
    },
    async openInput(device, lost) {
      const stream = await openMic({ ...micOf(device), channelCount: { ideal: 2 } });
      try {
        const source = ctx.createMediaStreamSource(stream);
        source.connect(master, 0, 1);
        // Cerrarla no cuenta: solo si se va.
        stream.getAudioTracks()[0].onended = lost;
        return {
          latency: latencyOf(stream),
          close() {
            source.disconnect();
            stopMic(stream);
          },
        };
      } catch (e) {
        stopMic(stream);
        throw e;
      }
    },
    listen: async (device, size) => earOf(ctx, await openMic(micOf(device)), size),
    devices: async (input) => (await navigator.mediaDevices?.enumerateDevices() ?? [])
      // La «default» es la del sistema, que ya está en la lista; en Windows, «communications» es la de las llamadas.
      .filter((d) => d.kind === (input ? 'audioinput' : 'audiooutput') && d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
      .map((d) => ({ id: d.deviceId, name: d.label })),
    ...(ctx.setSinkId && { setOutput: (device) => keeper.choose(device?.id ?? '') }),
    keeper, reopen: () => keeper.reopen(),
  };
  return { system, failed };
}
