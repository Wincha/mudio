import { detectPitch } from '../core/pitch.ts';

/** Lo que se mira del micro de cada vez, en muestras. */
const WINDOW = 4096;

/**
 * Escucha el micro sin que suene y da, en cada fotograma, la frecuencia de lo que oye, o nada. `late`, los segundos que
 * hace que se cantó. Rechaza si no hay micro o no hay permiso. Devuelve cómo soltarlo.
 */
export async function listenPitch(ctx: AudioContext, heard: (hz: number | undefined, late: number) => void, device = ''): Promise<() => void> {
  // Tal cual llega: sin quitar eco ni ruido ni igualar el volumen, que cambian el tono.
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { ...(device && { deviceId: { exact: device } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const stop = () => stream.getTracks().forEach((track) => track.stop());
  let source: MediaStreamAudioSourceNode;
  try {
    await ctx.resume();
    source = ctx.createMediaStreamSource(stream);
  } catch (e) {
    // Hay navegadores que no juntan un micro con un contexto de otra frecuencia: que no se quede abierto.
    stop();
    throw e;
  }
  const analyser = ctx.createAnalyser();
  analyser.fftSize = WINDOW;
  source.connect(analyser);
  const samples = new Float32Array(WINDOW);
  const { latency = 0 } = stream.getAudioTracks()[0].getSettings() as MediaTrackSettings & { latency?: number };
  // Lo que se mide es el centro de la ventana.
  const late = latency + WINDOW / 2 / ctx.sampleRate;
  let frame = 0;
  const look = () => {
    analyser.getFloatTimeDomainData(samples);
    heard(detectPitch(samples, ctx.sampleRate)?.hz, late);
    frame = requestAnimationFrame(look);
  };
  look();
  return () => {
    cancelAnimationFrame(frame);
    source.disconnect();
    stop();
  };
}

export const MIC_ICON = '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
