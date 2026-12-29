import { STILL_SECONDS, type MediaMoment, type MediaRef } from '../core/media.ts';
import type { SampleLibrary } from '../core/sample-library.ts';

/** Lo que se aleja un vídeo de donde debería ir antes de recolocarlo, en segundos: menos no se nota, y saltar sí. */
const DRIFT = 0.12;
const TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm' };

/** Espera a que ocurra algo en el vídeo. Rechaza si no se puede abrir. */
const until = (video: HTMLVideoElement, event: 'loadedmetadata' | 'loadeddata' | 'seeked') => new Promise<void>((resolve, reject) => {
  const settle = (work: () => void) => () => {
    video.removeEventListener(event, fine);
    video.removeEventListener('error', bad);
    work();
  };
  const fine = settle(resolve);
  const bad = settle(() => reject(new Error('media')));
  video.addEventListener(event, fine);
  video.addEventListener('error', bad);
});

/** Un vídeo para pintarlo en un lienzo. Va en la página, transparente: si no está a la vista, la aplicación de Linux no da su imagen. */
function element(url: string): HTMLVideoElement {
  const video = document.createElement('video');
  video.className = 'unseen';
  // Su sonido va por un canal, con el resto de la música.
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  document.body.append(video);
  return video;
}

/** Suelta un vídeo, con lo que ocupa. */
function release(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute('src');
  video.load();
  video.remove();
}

async function seek(video: HTMLVideoElement, time: number): Promise<void> {
  if (Math.abs(video.currentTime - time) < 1e-4 && video.readyState >= 2) return;
  const done = until(video, 'seeked');
  video.currentTime = time;
  await done;
}

/** Lo que se espera a que se vea la imagen de un salto, en ms. */
const APPEAR = 400;

/**
 * Si al saltar se ve la imagen de ese momento. Un vídeo sin índice, como los que graba un navegador, no la tiene en
 * Firefox: dice que ha saltado, pero sigue enseñando la de antes, y no avisa de ninguna nueva. Del primer salto avisa
 * siempre: el que cuenta es el segundo.
 */
async function jumps(video: HTMLVideoElement, seconds: number): Promise<boolean> {
  if (!('requestVideoFrameCallback' in video)) return true;
  for (const at of [0.5, 0.9]) {
    const seen = new Promise<boolean>((done) => {
      video.requestVideoFrameCallback(() => done(true));
      setTimeout(() => done(false), APPEAR);
    });
    await seek(video, seconds * at);
    if (!await seen) return false;
  }
  return true;
}

/** Llega a ese momento reproduciendo: tarda lo que dura, pero la imagen es la suya. */
async function playTo(video: HTMLVideoElement, time: number): Promise<void> {
  if (video.currentTime > time + 0.05) await seek(video, 0);
  if (video.currentTime >= time) return;
  await video.play();
  while (video.currentTime < time && !video.ended) await new Promise((done) => setTimeout(done, 2));
  video.pause();
}

/** Los archivos de foto y vídeo del proyecto, abiertos para pintarlos. */
export class MediaFiles {
  /** Por la clave del archivo. */
  private readonly urls = new Map<string, string>();
  private readonly images = new Map<string, ImageBitmap | undefined>();
  private readonly thumbs = new Map<string, string>();
  /** Un vídeo por canal: el mismo archivo puede ir por dos sitios distintos a la vez. */
  private readonly videos = new Map<number, { id: string; video: HTMLVideoElement }>();
  /** Ha acabado de abrirse algo que se estaba esperando. */
  onReady: () => void = () => {};

  constructor(private readonly library: SampleLibrary) {}

  /** Lo que hay que saber de un archivo. Rechaza si el navegador no sabe abrirlo. */
  static async describe(file: Blob, name: string, kind: MediaRef['kind']): Promise<Omit<MediaRef, 'id'>> {
    if (kind === 'image') {
      const { width, height, close } = await createImageBitmap(file).then((b) => ({ width: b.width, height: b.height, close: () => b.close() }));
      close();
      return { kind, seconds: STILL_SECONDS, width, height };
    }
    const url = URL.createObjectURL(typed(file, name));
    const video = element(url);
    try {
      await until(video, 'loadedmetadata');
      // Lo que graba un navegador no dice cuánto dura hasta que se llega al final.
      if (!Number.isFinite(video.duration)) await seek(video, 1e7);
      const { videoWidth: width, videoHeight: height } = video;
      const seconds = Number.isFinite(video.duration) ? video.duration : video.currentTime;
      if (!width || !height || !seconds) throw new Error('media');
      return { kind, seconds, width, height };
    } finally {
      release(video);
      URL.revokeObjectURL(url);
    }
  }

  /** Lo que hay que pintar ahora de ese canal, si ya está listo. Sin momento, el vídeo se queda quieto. */
  live(channel: number, ref: MediaRef, moment: MediaMoment | undefined, playing: boolean, rate = 1): CanvasImageSource | undefined {
    if (ref.kind === 'image') return moment && this.image(ref.id);
    let own = this.videos.get(channel);
    if (own?.id !== ref.id) {
      if (own) release(own.video);
      this.videos.delete(channel);
      const url = this.url(ref.id);
      if (!url) return undefined;
      own = { id: ref.id, video: element(url) };
      this.videos.set(channel, own);
    }
    const { video } = own;
    if (!moment) {
      if (!video.paused) video.pause();
      return undefined;
    }
    const time = Math.min(moment.time, Math.max(0, ref.seconds - 0.05));
    if (!video.seeking && Math.abs(video.currentTime - time) > (playing ? DRIFT : 0.02)) video.currentTime = time;
    if (video.playbackRate !== rate) video.playbackRate = rate;
    if (playing && video.paused) void video.play().catch(() => {});
    else if (!playing && !video.paused) video.pause();
    return video.readyState >= 2 ? video : undefined;
  }

  /** Suelta los vídeos: el visor se ha cerrado. */
  rest(): void {
    for (const { video } of this.videos.values()) release(video);
    this.videos.clear();
  }

  /** Una miniatura para el playlist, o nada mientras se hace. */
  thumb(ref: MediaRef): string | undefined {
    const known = this.thumbs.get(ref.id);
    if (known !== undefined) return known || undefined;
    this.thumbs.set(ref.id, '');
    const frames = this.frames();
    void frames.at(ref, Math.min(0.5, ref.seconds / 2)).then((source) => {
      if (!source) return;
      const canvas = document.createElement('canvas');
      canvas.height = 48;
      canvas.width = Math.max(1, Math.round(48 * ref.width / ref.height));
      canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
      this.thumbs.set(ref.id, canvas.toDataURL('image/jpeg', 0.7));
      this.onReady();
    }).catch(() => {}).finally(() => frames.close());
    return undefined;
  }

  /** Para exportar: cada momento, exacto, esperando lo que haga falta. Al acabar, `close`. */
  frames(): { at(ref: MediaRef, time: number): Promise<CanvasImageSource | undefined>; close(): void } {
    const open = new Map<string, { video: HTMLVideoElement; go: typeof seek }>();
    return {
      at: async (ref, time) => {
        const url = this.url(ref.id);
        if (!url) return undefined;
        if (ref.kind === 'image') return this.images.get(ref.id) ?? await this.load(ref.id);
        let own = open.get(ref.id);
        if (!own) {
          const video = element(url);
          open.set(ref.id, own = { video, go: seek });
          await until(video, 'loadeddata');
          if (!await jumps(video, ref.seconds)) {
            own.go = playTo;
            await seek(video, 0);
          }
        }
        await own.go(own.video, Math.min(time, Math.max(0, ref.seconds - 0.05)));
        return own.video;
      },
      close() {
        for (const { video } of open.values()) release(video);
        open.clear();
      },
    };
  }

  /** Olvida lo que se sabía de ese archivo: acaba de aparecer. */
  forget(id: string): void {
    for (const all of [this.urls, this.images, this.thumbs]) all.delete(id);
  }

  private url(id: string): string | undefined {
    const known = this.urls.get(id);
    if (known) return known;
    const file = this.library.filesOf([id]).at(0);
    if (!file) return undefined;
    const url = URL.createObjectURL(typed(new Blob([file.bytes]), file.name));
    this.urls.set(id, url);
    return url;
  }
  private image(id: string): ImageBitmap | undefined {
    if (!this.images.has(id)) void this.load(id).then(() => this.onReady(), () => {});
    return this.images.get(id);
  }
  private async load(id: string): Promise<ImageBitmap | undefined> {
    const file = this.library.filesOf([id]).at(0);
    if (!file) return undefined;
    this.images.set(id, undefined);
    const image = await createImageBitmap(new Blob([file.bytes]));
    this.images.set(id, image);
    return image;
  }
}

/** Con su tipo: sin él, Firefox no abre algunos vídeos. */
const typed = (file: Blob, name: string) => new Blob([file], { type: TYPES[name.split('.').at(-1)!.toLowerCase()] ?? file.type });
