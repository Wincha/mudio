/** Lo que se usa del motor desde aquí. Una instancia lleva todos los canales, el mezclador y la salida. */
export interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number): void;
  out_ptr(side: number): number;

  /** Crea un canal y dice su número. */
  open_part(maxVoices: number): number;
  /** Dónde escribir un mensaje de esos números, y dárselo a un canal o, con -1, a todo. Ver `mail.ts`. */
  mail_ptr(length: number): number;
  command(part: number, kind: number): void;
  /** Toca un bloque de todos los canales, cada uno en su pista. Contesta cuántos se han cerrado. */
  conduct(frame: number, frames: number): number;
  /** Un canal suelto: queda en `out_ptr`. Contesta 1 si se ha cerrado. */
  conduct_alone(part: number, frame: number, frames: number, now: number): number;
  /** La mezcla, con todo ya en sus pistas. `now`, como `Date.now()`. */
  conduct_end(frames: number, now: number): void;
  /** Uno que se ha cerrado, o -1. */
  take_closed(): number;

  /** Elige el canal del que hablan todas las de este grupo. */
  select_channel(index: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  begin_sample(frames: number, channels: number, sampleRate: number): number;
  chunk_ptr(): number;
  chunk_size(): number;
  push_chunk(count: number): void;
  commit_sample(): void;
  /** Dónde escribir la tabla, o 0 si el instrumento no usa. */
  synth_table(oscillator: number, frames: number): number;
  /** Dónde escribir los samples (de 16 bits), o 0 si no usa o no caben. No suena hasta `synth_bank_ready`. */
  synth_bank(zones: number, frames: number): number;
  synth_bank_zones(): number;
  synth_bank_ready(): void;

  set_track(track: number, ll: number, lr: number, rl: number, rr: number): void;
  clear_sends(track: number): void;
  set_send(track: number, to: number, gain: number): void;
  set_effect(track: number, slot: number, kind: number): void;
  set_effect_param(track: number, slot: number, param: number, value: number): void;
  /** Dónde escribir la respuesta al impulso (la izquierda y, detrás, la derecha), o 0 si no usa. */
  effect_impulse(track: number, slot: number, frames: number): number;
  effect_impulse_ready(track: number, slot: number): void;
  set_effect_wet(track: number, slot: number, wet: number): void;
  swap_effects(track: number, a: number, b: number): void;
  /** Mezcla en una pista lo que haya en `out_ptr`. */
  mix_track(track: number, frames: number): void;
  /** Muestras que tarda en salir lo que toca un canal, por los efectos que retrasan. */
  mix_latency(): number;
  take_peak(side: number): number;
  set_main_volume(volume: number): void;
  take_track_peak(track: number, side: number): number;
  /** Lo más que ha bajado la señal el efecto de esa ranura desde que se preguntó, en dB. */
  take_meter(track: number, slot: number): number;
  /** Lo último que ha pasado por el analizador de esa ranura (`SCOPE` muestras de cada lado), o 0 si no hay uno. */
  take_scope(track: number, slot: number): number;
}

/** Lo más largo que puede ser un bloque. Es `MAX_BLOCK` de `lib.rs`. */
const MAX_BLOCK = 4096;

/** El motor, con vistas a su salida que siguen valiendo aunque su memoria crezca. */
export class Engine {
  readonly dsp: Dsp;
  private views: Float32Array[] = [];

  constructor(wasm: ArrayBuffer) {
    this.dsp = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as unknown as Dsp;
    this.dsp.init(sampleRate);
  }

  /** Los dos lados de la salida. Al crecer la memoria, las vistas anteriores quedan con longitud 0. */
  get out(): Float32Array[] {
    if (!this.views[0]?.length) this.views = [0, 1].map((c) => new Float32Array(this.dsp.memory.buffer, this.dsp.out_ptr(c), MAX_BLOCK));
    return this.views;
  }

  /** Copia el bloque a la salida del nodo. */
  copyTo(out: Float32Array[], frames: number): void {
    const { out: from } = this;
    for (let side = 0; side < 2; side++) {
      const [a, b] = [from[side], out[side]];
      for (let i = 0; i < frames; i++) b[i] = a[i];
    }
  }
}
