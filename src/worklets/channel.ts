import { FollowPlayer } from '../core/followers.ts';
import { inSeconds } from '../core/envelope.ts';
import { sliceAt } from '../core/slicer.ts';
import { AutomationPlayer } from '../core/automation-player.ts';
import { CLIP_STRIDE } from '../core/audio-clip.ts';
import { OPS } from '../core/automation.ts';
import { LiveClock } from '../core/live-clock.ts';
import { StepSequencer, type Hit } from '../core/step-sequencer.ts';
import { MAX_VOICES, type LiveNote, type LiveParams, type Note, type SampleData } from '../core/types.ts';
import type { Engine } from './dsp.ts';
import { FRAME } from '../core/wave-tables.ts';
import { ZONE_SIZE } from '../core/bank.ts';
import type { ToProcessor } from './protocol.ts';

/** Nota en la que un instrumento suena sin transponer. */
const SYNTH_ROOT = 60;
/** Vuelta que nunca se repite, en pasos. */
const ENDLESS = 1e9;
/** Segundos que se espera al fundido antes de cerrar un canal. */
const CLOSING = 0.05;
/** Muestras de un instrumento que se copian en cada bloque, para no notarse en lo que suena. */
const BANK_CHUNK = 262144;

/** Un canal en el hilo de audio: sus notas y sus pasos. Recibe los mensajes por su propio puerto. */
export class ChannelProcessor {
  private readonly dsp: Engine['dsp'];
  private readonly index: number;
  /** Entrada del mezclador a la que va. */
  track = 0;
  private closeFrame = Infinity;
  private nextFrame = currentFrame;
  private readonly clock = new LiveClock(sampleRate);
  private readonly sequencer = new StepSequencer(sampleRate);
  /** Los clips de audio de la vuelta, y lo que ya había empezado donde se empieza, que suena una vez. */
  private readonly clips = new StepSequencer(sampleRate, undefined, CLIP_STRIDE);
  private readonly resumed = new StepSequencer(sampleRate, undefined, CLIP_STRIDE);
  private stepNote?: LiveNote;
  /** Número del instrumento, si el canal toca uno en vez de su sample. */
  private synth?: number;
  /** Las zonas y los samples de su instrumento, a medio copiar, y dónde van. */
  private bank?: { zones: Float64Array; pcm: Int16Array; to: number; done: number };
  private gains: [number, number] = [1, 1];
  /** La nota base, con el afinado ya restado. */
  private root = SYNTH_ROOT;
  /** Lo que dura un paso. Parado, lo último que se supo. */
  private stepSeconds = 15 / 130;
  private cut = false;
  /** Grupo que corta cada nota, y el que corta a este canal. */
  private cutGroup = 0;
  private cutBy = 0;
  private params?: LiveParams;
  /** Los mandos que se mueven solos, y lo que han dejado que no es un ajuste del motor. */
  private readonly automation = new AutomationPlayer(sampleRate, (op, a, b) => this.order(op, a, b));
  private readonly follows = new FollowPlayer((op, a, b) => this.order(op, a, b));
  /** Ha llegado algo que puede haber movido un mando de los que siguen a un modulador. */
  private touched = false;

  private order(op: number, a: number, b: number): void {
    if (op === OPS.gains) {
      this.gains = [a, b];
      this.dsp.set_gains(a, b);
    } else if (op === OPS.synth) {
      this.dsp.synth_param(a, b);
    } else if (op === OPS.shape) {
      this.dsp.sampler_param(a, b);
    } else if (op === OPS.mute) {
      this.muted = a !== 0;
    } else if (op === OPS.bend && a !== this.bend) {
      this.bend = a;
      this.tune();
    }
  }
  private bend = 0;
  private muted = false;
  /** Sample que está llegando: canal y frame por los que va. `null` mientras espera sitio. */
  private incoming?: { sample: SampleData; at: { channel: number; frame: number } | null };
  private lastCut = -1;
  private readonly hit: Hit = (frame, stepSeconds, events, i) => {
    const length = events[i + 1];
    if (events[i + 7]) return this.dsp.slide(frame / sampleRate, events[i + 2], (length || 1) * stepSeconds);
    if (!this.stepNote || this.muted || !this.sounds(events[i + 2])) return;
    // Solo cortan los pasos del rack, y una vez por golpe: lo que suena a la vez no se corta entre sí.
    if (this.cut && length === 0 && frame !== this.lastCut) {
      this.dsp.cut(frame / sampleRate);
      this.lastCut = frame;
    }
    const key = (length || 1) * stepSeconds;
    this.play(this.stepNote, frame / sampleRate, key, events[i + 2], events[i + 3], events[i + 4], events[i + 6]);
  };

  private readonly hitClip: Hit = (frame, _, events, i) => {
    const when = frame / sampleRate;
    const [skip, seconds] = [events[i + 1], events[i + 2]];
    if (skip < 0) return this.dsp.cut(when);
    const n = this.stepNote;
    if (!n || this.muted || this.synth !== undefined) return;
    // De segundos que se oyen a segundos del sample.
    const rate = 2 ** ((SYNTH_ROOT - n.root + this.bend) / 12);
    const start = n.start + skip * rate;
    const looped = (this.params?.loop.mode ?? 0) > 0;
    const end = looped ? n.end : Math.min(n.end, start + seconds * rate);
    if (start >= end) return;
    const [gain, fadeIn, fadeOut, into, whole] = events.subarray(i + 3, i + 8);
    if (fadeIn > 0 || fadeOut > 0) this.dsp.clip_fade(into, whole, fadeIn, fadeOut);
    this.sound({ ...n, start, end }, when, seconds, SYNTH_ROOT, gain, 0);
  };

  /** `others`: todos los canales con los que puede cortarse, él incluido. */
  constructor(private readonly engine: Engine, private readonly port: MessagePort, private readonly others: () => readonly ChannelProcessor[]) {
    this.dsp = engine.dsp;
    this.index = this.dsp.open_channel(MAX_VOICES);
    port.onmessage = ({ data }: MessageEvent<ToProcessor>) => {
      this.dsp.select_channel(this.index);
      this.receive(data);
    };
  }

  /** Instante, en segundos, en que debe oírse lo pulsado a esa hora. */
  private liveTime(pressedAt: number): number {
    return this.clock.frameAt(pressedAt, this.nextFrame) / sampleRate;
  }

  private play(
    n: Note | LiveNote, when: number, key = 'key' in n ? n.key : Infinity, note = n.note, velocity = n.velocity, pan = 0, say = 0,
  ): void {
    const live = 'id' in n ? n : undefined;
    if (!this.sounds(note)) return;
    if (this.cutGroup > 0) {
      for (const other of this.others()) other.cutFrom(this.cutGroup, when);
      this.dsp.select_channel(this.index);
    }
    if (this.synth !== undefined) return this.dsp.synth_note_on(live?.id ?? -1, when, Math.min(n.duration, key), note, velocity, pan, say);
    // Troceado: la nota dice qué trozo, y suena a su tono.
    const slices = this.params?.slices;
    if (slices?.length) {
      const slice = sliceAt(slices, note, n.end);
      if (!slice) return;
      this.sound({ ...n, ...slice }, when, key, n.root, velocity, pan);
    } else {
      this.sound(n, when, key, note, velocity, pan);
    }
  }

  /** El sample, de `start` a `end`. */
  private sound(n: Note | LiveNote, when: number, key: number, note: number, velocity: number, pan: number): void {
    const live = 'id' in n ? n : undefined;
    const { attack, decay, sustain, release, delay = 0, hold = 0 } = inSeconds<LiveNote['adsr'] | Partial<LiveNote['adsr']> & Note['adsr']>(n.adsr, this.stepSeconds);
    this.dsp.note_on(live?.id ?? -1, when, n.duration, note, n.root - this.bend, velocity, n.start, n.end,
      delay, attack, hold, decay, sustain, release, live?.declick ?? 0, pan, key, Number(live?.gated ?? true),
      live?.declickIn ?? 0, Number(live?.bleed ?? false));
  }

  /** Está dentro de la zona de teclas. Lo de fuera ni suena ni corta. */
  private sounds(note: number): boolean {
    return !this.params || (note >= this.params.keyFrom && note <= this.params.keyTo);
  }

  /** Calla desde ese instante si es de ese grupo. Lo que empiece a la vez, no. */
  private cutFrom(group: number, when: number): void {
    if (this.cutBy !== group || this.over) return;
    this.dsp.select_channel(this.index);
    this.dsp.cut(when);
  }

  /** Pone la nota base, con lo que la desvíen. También cambia lo que está sonando. */
  private tune(): void {
    this.dsp.synth_tune(SYNTH_ROOT - this.root + this.bend);
    if (!this.params) return;
    const { end, gated, envelope } = this.params;
    const e = inSeconds(envelope, this.stepSeconds);
    this.dsp.set_tension(e.attackTension, e.decayTension, e.releaseTension);
    this.dsp.set_params(this.root - this.bend, end, e.delay, e.attack, e.hold, e.decay, e.sustain, e.release, Number(gated));
  }

  private setTempo(stepSeconds: number): void {
    if (stepSeconds === this.stepSeconds) return;
    this.stepSeconds = stepSeconds;
    this.dsp.synth_tempo(stepSeconds);
    if (this.params?.envelope.tempo) this.tune();
  }

  /** Deja lo que no es un ajuste como si nada se moviera solo. Lo demás lo vuelve a mandar la interfaz. */
  private settle(): void {
    this.muted = false;
    if (this.bend === 0) return;
    this.bend = 0;
    this.tune();
  }

  /** Copia un trozo del sample nuevo. Entero y de golpe, uno largo pararía el audio. */
  private feed(): void {
    const { dsp, incoming } = this;
    if (!incoming) return;
    const { channels, sampleRate: rate } = incoming.sample;
    const frames = channels[0].length;
    if (!incoming.at) {
      if (!dsp.begin_sample(frames, channels.length, rate)) return;
      incoming.at = { channel: 0, frame: 0 };
    }
    const { at } = incoming;
    let space = dsp.chunk_size();
    while (space > 0 && at.channel < channels.length) {
      const part = channels[at.channel].subarray(at.frame, at.frame + space);
      new Float32Array(dsp.memory.buffer, dsp.chunk_ptr(), part.length).set(part);
      dsp.push_chunk(part.length);
      space -= part.length;
      at.frame += part.length;
      if (at.frame < frames) continue;
      at.channel++;
      at.frame = 0;
    }
    if (at.channel < channels.length) return;
    dsp.commit_sample();
    this.incoming = undefined;
  }

  /** Copia un trozo de los samples del instrumento. Antes de que empiece a sonar nada, como al exportar, todo. */
  private feedBank(): void {
    const { dsp, bank } = this;
    if (!bank) return;
    const { zones, pcm, to } = bank;
    const part = pcm.subarray(bank.done, currentFrame === 0 ? pcm.length : bank.done + BANK_CHUNK);
    new Int16Array(dsp.memory.buffer, to + bank.done * 2, part.length).set(part);
    bank.done += part.length;
    if (bank.done < pcm.length) return;
    new Float64Array(dsp.memory.buffer, dsp.synth_bank_zones(), zones.length).set(zones);
    dsp.synth_bank_ready();
    this.bank = undefined;
  }

  private receive(msg: ToProcessor): void {
    this.touched = true;
    if (msg.type === 'note') {
      this.play(msg.note, msg.pressedAt === undefined ? msg.note.when : this.liveTime(msg.pressedAt));
    } else if (msg.type === 'gains') {
      this.gains = [msg.left, msg.right];
      this.dsp.set_gains(msg.left, msg.right);
      this.automation.again();
    } else if (msg.type === 'automation') {
      this.settle();
      this.automation.set(msg.sequence);
    } else if (msg.type === 'steps') {
      this.sequencer.sequence = msg.sequence;
      this.stepNote = msg.note;
      this.cut = msg.cut;
    } else if (msg.type === 'clips') {
      const { events, length, offset, resume } = msg.clips;
      this.clips.sequence = { events, length, offset };
      this.resumed.sequence = { events: resume, length: ENDLESS, offset: 0 };
    } else if (msg.type === 'transport') {
      this.automation.follow(msg.segment);
      if (msg.segment) {
        for (const s of [this.sequencer, this.clips, this.resumed]) s.addSegment(msg.segment);
        this.setTempo(msg.segment.stepSeconds);
      } else {
        for (const s of [this.sequencer, this.clips, this.resumed]) s.stop();
        this.dsp.stop_all();
        this.settle();
      }
    } else if (msg.type === 'tempo') {
      this.setTempo(msg.stepSeconds);
    } else if (msg.type === 'params') {
      this.params = msg.params;
      this.root = msg.params.root;
      this.cutGroup = msg.params.cutGroup;
      this.cutBy = msg.params.cutBy;
      this.dsp.set_polyphony(msg.params.polyphony);
      const { mode, start, end, fade } = msg.params.loop;
      this.dsp.set_loop(mode, start, end, fade);
      this.tune();
    } else if (msg.type === 'shape') {
      msg.values.forEach((value, i) => this.dsp.sampler_param(i, value));
      this.automation.again();
    } else if (msg.type === 'synth') {
      const kind = msg.synth?.kind;
      if (kind !== this.synth) {
        this.dsp.stop_all();
        this.bank = undefined;
      }
      if (kind !== undefined && kind !== this.synth) {
        this.dsp.synth_init(kind);
        this.dsp.set_polyphony(this.params?.polyphony ?? 0);
        this.dsp.set_gains(...this.gains);
        this.dsp.synth_tune(SYNTH_ROOT - this.root + this.bend);
        this.dsp.synth_tempo(this.stepSeconds);
      }
      this.synth = kind;
      msg.synth?.params.forEach((value, i) => this.dsp.synth_param(i, value));
      this.automation.again();
    } else if (msg.type === 'table') {
      const { oscillator, table } = msg;
      const ptr = this.dsp.synth_table(oscillator, table.length / FRAME);
      if (ptr) new Float32Array(this.dsp.memory.buffer, ptr, table.length).set(table);
    } else if (msg.type === 'bank') {
      const { zones, pcm } = msg;
      const to = this.dsp.synth_bank(zones.length / ZONE_SIZE, pcm.length);
      this.bank = to ? { zones, pcm, to, done: 0 } : undefined;
      this.feedBank();
    } else if (msg.type === 'follow') {
      this.follows.set(msg.tables);
    } else if (msg.type === 'route') {
      this.track = msg.track;
    } else if (msg.type === 'off') {
      this.dsp.note_off(msg.id, msg.pressedAt === undefined ? 0 : this.liveTime(msg.pressedAt));
    } else if (msg.type === 'sample') {
      const { channels, sampleRate: rate } = msg.sample;
      const frames = channels[0].length;
      const ptr = this.dsp.alloc_sample(frames, channels.length, rate);
      const pcm = new Float32Array(this.dsp.memory.buffer, ptr, frames * channels.length);
      channels.forEach((c, i) => pcm.set(c, i * frames));
    } else if (msg.type === 'swap') {
      this.incoming = { sample: msg.sample, at: null };
      // Uno corto queda puesto ya, antes de la próxima nota.
      this.feed();
    } else if (msg.type === 'stop') {
      this.dsp.stop_all();
    } else if (msg.type === 'close') {
      this.dsp.stop_all();
      this.closeFrame = currentFrame + CLOSING * sampleRate;
    } else {
      this.port.postMessage('pong');
    }
  }

  /** Prepara lo que empieza en el bloque. Tiene que pasar en todos los canales antes de que suene ninguno, porque se cortan entre sí. */
  schedule(frames: number): void {
    this.dsp.select_channel(this.index);
    this.feed();
    this.feedBank();
    this.automation.process(currentFrame, frames);
    this.follows.run(this.engine.controls, this.touched);
    this.touched = false;
    // Antes que las notas: al retomar los clips se calla lo que sonaba, y lo que empieza a la vez no.
    this.resumed.process(currentFrame, frames, this.hitClip);
    this.clips.process(currentFrame, frames, this.hitClip);
    this.sequencer.process(currentFrame, frames, this.hit);
  }

  /** Deja el bloque en la salida del motor. Si todo es silencio, contesta `false`. */
  process(frames: number): boolean {
    this.dsp.select_channel(this.index);
    const sounds = this.dsp.process(currentFrame, frames) !== 0;
    this.nextFrame = currentFrame + frames;
    this.clock.observe(this.nextFrame, Date.now());
    return sounds;
  }

  /** Ya está cerrado: no se puede usar más. */
  over = false;

  /** Lo cierra si se ha pedido y ya ha callado. */
  closed(): boolean {
    if (currentFrame < this.closeFrame) return false;
    this.over = true;
    this.port.onmessage = null;
    this.dsp.close_channel(this.index);
    this.port.postMessage('closed');
    return true;
  }
}
