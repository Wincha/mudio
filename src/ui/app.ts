import { Channel } from '../core/channel.ts';
import { decodeSample } from '../core/decode.ts';
import type { ParamChanges } from '../core/instrument.ts';
import { createKit } from '../core/kit.ts';
import { STEPS } from '../core/step-sequencer.ts';
import { Transport } from '../core/transport.ts';
import { createChannelRow, type ChannelRow } from './channel-row.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Nombres de las notas: la nota MIDI 60 es C5.
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (n: number) => `${NAMES[n % 12]}${Math.floor(n / 12)}`;

// Dos filas de teclado: Z = do central, Q = una octava más.
const KEYS = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];

const ENVELOPE = ['delay', 'attack', 'hold', 'decay', 'sustain', 'release'] as const;

/** Monta el rack. Devuelve cómo pararlo todo, para que el banco mida sin nada de fondo. */
export async function startApp(): Promise<{ suspend(): Promise<void> }> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const transport = new Transport(ctx);
  const status = $('status');
  const form = $<HTMLFormElement>('params');
  const slider = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

  const channels = await Promise.all(
    createKit().map(({ name, sample }) => Channel.create(ctx, name, sample, ctx.destination)));
  // Parado hasta el primer gesto: los navegadores lo exigen y así no gasta CPU.
  await ctx.suspend();
  const wake = () => { if (ctx.state !== 'running') void ctx.resume(); };
  addEventListener('pointerdown', wake, true);

  let selected = 0;
  const rows: ChannelRow[] = channels.map((channel, i) => {
    channel.mixerTrack = i + 1;
    return createChannelRow(channel, {
      select: () => select(i),
      drop: (file) => void load(i, file),
      hint: (text) => { $('hint').textContent = text; },
    });
  });
  $('channels').append(...rows.map((r) => r.el));

  function showParams(): void {
    for (const input of form.querySelectorAll('input')) {
      const n = input.valueAsNumber;
      input.nextElementSibling!.textContent =
        input.name === 'root' ? noteName(n) : input.name === 'sustain' ? `${Math.round(n * 100)} %` : `${n.toFixed(3)} s`;
    }
  }

  function readParams(): ParamChanges {
    const value = (name: string) => slider(name).valueAsNumber;
    const end = slider('end');
    return {
      root: value('root'), start: value('start'),
      end: end.value === end.max ? Infinity : end.valueAsNumber,
      envelope: Object.fromEntries(ENVELOPE.map((k) => [k, value(k)])),
    };
  }

  function select(i: number): void {
    releaseKeys();
    selected = i;
    rows.forEach((row, k) => row.setSelected(k === i));
    const { name, sample, params } = channels[i];
    const seconds = sample.channels[0].length / sample.sampleRate;
    $('selected').textContent = name;
    status.textContent = `${sample.channels.length === 1 ? 'mono' : 'estéreo'}, ${seconds.toFixed(2)} s`;
    for (const k of ['start', 'end']) slider(k).max = String(seconds);
    slider('root').valueAsNumber = params.root;
    slider('start').valueAsNumber = params.start;
    slider('end').value = params.end === Infinity ? slider('end').max : String(params.end);
    for (const k of ENVELOPE) slider(k).valueAsNumber = params.envelope[k];
    showParams();
  }

  async function load(i: number, file: File): Promise<void> {
    status.textContent = `Cargando ${file.name}…`;
    try {
      const sample = await decodeSample(ctx, await file.arrayBuffer());
      await channels[i].load(file.name.replace(/\.[^.]+$/, ''), sample);
      rows[i].refreshName();
      select(i);
    } catch (e) {
      console.error(e);
      status.textContent = `No se pudo leer ${file.name}. Prueba con wav, ogg, mp3 o flac.`;
    }
  }

  form.oninput = () => {
    showParams();
    channels[selected].setParams(readParams());
  };
  const file = $<HTMLInputElement>('file');
  file.onchange = () => {
    const picked = file.files?.[0];
    if (picked) void load(selected, picked);
  };

  const play = $<HTMLButtonElement>('play');
  transport.onSegment = (segment) => channels.forEach((c) => c.follow(segment));
  async function togglePlay(): Promise<void> {
    if (transport.playing) {
      transport.stop();
    } else {
      await ctx.resume();
      transport.play();
      requestAnimationFrame(showPosition);
    }
    play.setAttribute('aria-pressed', String(transport.playing));
  }
  function showPosition(): void {
    // Lo que se oye ahora salió del grafo hace `outputLatency`.
    const position = transport.positionAt(ctx.currentTime - (ctx.outputLatency || 0));
    const step = transport.playing && position >= 0 ? Math.floor(position) % STEPS : -1;
    for (const row of rows) row.setNow(step);
    if (transport.playing) requestAnimationFrame(showPosition);
  }
  play.onclick = () => void togglePlay();

  const bpm = $<HTMLInputElement>('bpm');
  const bpmValid = () => bpm.value !== '' && bpm.validity.valid;
  bpm.oninput = () => { if (bpmValid()) transport.bpm = bpm.valueAsNumber; };
  bpm.onchange = () => { if (!bpmValid()) bpm.value = String(transport.bpm); };

  const held = new Set<number>();
  function releaseKeys(): void {
    for (const note of held) channels[selected].noteOff(note);
    held.clear();
  }
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) void togglePlay();
      return;
    }
    const key = KEYS.indexOf(e.code);
    if (key < 0 || e.repeat || e.target === bpm) return;
    wake();
    held.add(60 + key);
    channels[selected].noteOn(60 + key, { pressedAt: e.timeStamp });
  });
  addEventListener('keyup', (e) => {
    // Sin esto, soltar el espacio pulsaría además el botón que tenga el foco.
    if (e.code === 'Space') e.preventDefault();
    const note = 60 + KEYS.indexOf(e.code);
    if (held.delete(note)) channels[selected].noteOff(note, e.timeStamp);
  });
  // Al perder el foco no llega el keyup: sin esto, las notas se quedarían sonando.
  addEventListener('blur', releaseKeys);

  select(0);
  return {
    async suspend() {
      if (transport.playing) await togglePlay();
      await ctx.suspend();
    },
  };
}
