/** Lo que exporta el motor. Una instancia lleva todos los canales, el mezclador y la salida. */
export interface Dsp {
  memory: WebAssembly.Memory;
  init(outRate: number): void;
  out_ptr(side: number): number;

  open_channel(maxVoices: number): number;
  /** Elige el canal del que hablan todas las de este grupo. */
  select_channel(index: number): void;
  close_channel(index: number): void;
  alloc_sample(frames: number, channels: number, sampleRate: number): number;
  begin_sample(frames: number, channels: number, sampleRate: number): number;
  chunk_ptr(): number;
  chunk_size(): number;
  push_chunk(count: number): void;
  commit_sample(): void;
  /** La nota que venga después entra y se va así: segundos que llevaba, que dura entera y de cada fundido. */
  clip_fade(into: number, whole: number, fadeIn: number, fadeOut: number): void;
  note_on(...params: number[]): void;
  set_params(...params: number[]): void;
  note_off(id: number, when: number): void;
  cut(when: number): void;
  /** Voces que pueden sonar a la vez. Cero, todas. */
  set_polyphony(voices: number): void;
  set_tension(attack: number, decay: number, release: number): void;
  set_loop(mode: number, start: number, end: number, fade: number): void;
  set_gains(left: number, right: number): void;
  stop_all(): void;
  sampler_param(param: number, value: number): void;
  synth_init(kind: number): void;
  synth_param(param: number, value: number): void;
  synth_tempo(stepSeconds: number): void;
  /** Dónde escribir la tabla, o 0 si el instrumento no usa. */
  synth_table(oscillator: number, frames: number): number;
  /** Dónde escribir los samples (de 16 bits), o 0 si no usa o no caben. No suena hasta `synth_bank_ready`. */
  synth_bank(zones: number, frames: number): number;
  synth_bank_zones(): number;
  synth_bank_ready(): void;
  synth_tune(semitones: number): void;
  synth_note_on(id: number, when: number, key: number, note: number, velocity: number, pan: number, say: number): void;
  /** Lleva a esa nota lo que suene en el canal en ese instante, a lo largo de esos segundos. */
  slide(when: number, note: number, seconds: number): void;
  /** Deja el bloque en `out_ptr`. Contesta 0 si es silencio. */
  process(frame: number, frames: number): number;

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
  /** Dónde va la canción al empezar el bloque, para los efectos que van al compás. Parada, NaN. */
  mix_clock(step: number, stepFrames: number): void;
  mix_end(frames: number): void;
  /** Lo que da el modulador de esa ranura, de 0 a 1, o un valor negativo. Una vez por bloque, después de `mix_end`. */
  mix_control(track: number, slot: number, frames: number): number;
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
  /** Lo último que dio cada modulador del mixer, por su sitio (pista y ranura, seguidas). Lo leen los canales y el mixer. */
  readonly controls = new Map<number, number>();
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
