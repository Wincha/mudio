/**
 * La entrada de audio (el micro o la entrada de la tarjeta), abierta solo mientras alguna pista del mixer la escucha.
 * Va a la segunda entrada del mezclador, que la reparte por esas pistas (ver `master.worklet.ts`).
 */
export class AudioInput {
  /** El equipo abierto o que se está abriendo ('' el del sistema); sin nada, cerrada. */
  private device: string | undefined;
  private turn = 0;
  /** Lo que tarda en llegar lo que entra, en segundos, si el navegador lo dice. */
  latency = 0;
  private release = () => {};

  constructor(private readonly ctx: AudioContext, private readonly into: AudioNode, private readonly failed: (e: unknown) => void) {}

  /** Abre la entrada de ese equipo, o la cierra con `undefined`. Si ya está así, no hace nada. */
  set(device: string | undefined): void {
    if (device === this.device) return;
    this.device = device;
    this.release();
    this.release = () => {};
    const mine = ++this.turn;
    if (device !== undefined) void this.open(device, mine);
  }

  private async open(device: string, mine: number): Promise<void> {
    let stream: MediaStream;
    try {
      // Sin quitar eco ni ruido ni igualar el volumen: es para tocar y cantar, no para una llamada.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          ...(device && { deviceId: { exact: device } }),
          echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 },
        },
      });
    } catch (e) {
      if (mine === this.turn) this.failed(e);
      return;
    }
    const stop = () => stream.getTracks().forEach((track) => track.stop());
    if (mine !== this.turn) return stop();
    try {
      const source = this.ctx.createMediaStreamSource(stream);
      source.connect(this.into, 0, 1);
      const { latency } = stream.getAudioTracks()[0].getSettings() as MediaTrackSettings & { latency?: number };
      this.latency = Math.min(0.5, latency || 0);
      this.release = () => {
        source.disconnect();
        stop();
      };
    } catch (e) {
      stop();
      this.failed(e);
    }
  }
}
