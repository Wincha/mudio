import { Channel } from '../core/channel.ts';
import { decodeSample } from '../core/decode.ts';
import { createKit } from '../core/kit.ts';
import { STEPS } from '../core/step-sequencer.ts';
import { Transport } from '../core/transport.ts';
import { createMaster } from '../engines/worklet.ts';
import { createChannelRow, type ChannelRow } from './channel-row.ts';
import { toggleChannelWindow } from './channel-window.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

// Dos filas de teclado: Z = do central, Q = una octava más.
const KEYS = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];

/** Campos donde se escribe texto, también dentro de la interfaz de un plugin. */
function isTyping(e: KeyboardEvent): boolean {
  // Con Shadow DOM, `target` es solo el contenedor; el campo real está en el camino del evento.
  const el = e.composedPath()[0];
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) return !['range', 'checkbox', 'radio', 'button', 'file'].includes(el.type);
  return el.isContentEditable || el.matches('textarea, select');
}

/** Monta el rack. Devuelve cómo pararlo todo, para que el banco mida sin nada de fondo. */
export async function startApp(): Promise<{ suspend(): Promise<void> }> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const transport = new Transport(ctx);
  const hint = (text: string) => { $('hint').textContent = text; };

  const master = await createMaster(ctx);
  const channels = await Promise.all(
    createKit().map(({ name, sample }) => Channel.create(ctx, name, sample, master)));
  // Parado hasta el primer gesto: los navegadores lo exigen y así no gasta CPU.
  await ctx.suspend();
  const wake = () => { if (ctx.state !== 'running') void ctx.resume(); };
  addEventListener('pointerdown', wake, true);

  let selected = 0;
  const rows: ChannelRow[] = channels.map((channel, i) => {
    channel.mixerTrack = i + 1;
    return createChannelRow(channel, {
      select: () => select(i),
      open() {
        select(i);
        toggleChannelWindow(`channel-${i}`, channel, { hint, load: (file) => load(i, file) });
      },
      drop: (file) => void load(i, file).catch((e: Error) => hint(e.message)),
      hint,
    });
  });
  $('channels').append(...rows.map((r) => r.el));

  function select(i: number): void {
    releaseKeys();
    selected = i;
    rows.forEach((row, k) => row.setSelected(k === i));
  }

  async function load(i: number, file: File): Promise<void> {
    try {
      const sample = await decodeSample(ctx, await file.arrayBuffer());
      await channels[i].load(file.name.replace(/\.[^.]+$/, ''), sample);
    } catch (e) {
      console.error(e);
      throw new Error(`No se pudo leer ${file.name}. Prueba con wav, ogg, mp3 o flac.`);
    }
    select(i);
  }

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
    const typing = isTyping(e);
    if (typing && e.target !== bpm) return;
    // Con el sample sonando entero al soltar, hace falta una forma de callarlo.
    if (e.code === 'Escape') channels.forEach((c) => c.silence());
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) void togglePlay();
      return;
    }
    const key = KEYS.indexOf(e.code);
    if (key < 0 || e.repeat || typing) return;
    wake();
    held.add(60 + key);
    channels[selected].noteOn(60 + key, { pressedAt: e.timeStamp });
  });
  addEventListener('keyup', (e) => {
    // Sin esto, soltar el espacio pulsaría además el botón que tenga el foco.
    if (e.code === 'Space' && (!isTyping(e) || e.target === bpm)) e.preventDefault();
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
