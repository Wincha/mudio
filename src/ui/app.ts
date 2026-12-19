import { Channel } from '../core/channel.ts';
import { decodeSample } from '../core/decode.ts';
import { createKit } from '../core/kit.ts';
import { patternLength, STEPS } from '../core/step-sequencer.ts';
import { Transport } from '../core/transport.ts';
import type { SampleData } from '../core/types.ts';
import { createMaster } from '../engines/worklet.ts';
import { openChannelMenu, pickSample } from './channel-menu.ts';
import { createChannelRow, type ChannelRow } from './channel-row.ts';
import { toggleChannelWindow } from './channel-window.ts';
import { makeMovable } from './movable.ts';
import { createStepScroll } from './step-scroll.ts';
import { findWindow } from './window.ts';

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

interface Entry {
  /** También identifica su ventana. */
  id: string;
  channel: Channel;
  row: ChannelRow;
}

/** Monta el rack. Devuelve cómo pararlo todo, para que el banco mida sin nada de fondo. */
export async function startApp(): Promise<{ suspend(): Promise<void> }> {
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  const transport = new Transport(ctx);
  const hint = (text: string) => { $('hint').textContent = text; };

  const master = await createMaster(ctx);
  const kit = await Promise.all(
    createKit().map(({ name, sample }) => Channel.create(ctx, name, sample, master)));
  // Parado hasta el primer gesto: los navegadores lo exigen y así no gasta CPU.
  await ctx.suspend();
  const wake = () => { if (ctx.state !== 'running') void ctx.resume(); };
  addEventListener('pointerdown', wake, true);

  const entries: Entry[] = [];
  let selected: Entry | undefined;
  let created = 0;

  /** Primer paso a la vista. */
  let first = 0;
  let length = STEPS;
  /** El patrón dura lo mismo para todos los canales. */
  function updateLength(): void {
    length = patternLength(entries.map((e) => e.channel.steps));
    for (const { channel } of entries) channel.length = length;
  }

  /** Pone el canal en el rack, en esa posición. */
  function add(channel: Channel, at = entries.length): void {
    const entry: Entry = {
      id: `channel-${++created}`,
      channel,
      row: createChannelRow(channel, {
        select: () => select(entry),
        open() {
          select(entry);
          toggleChannelWindow(entry.id, channel, { hint, load: (file) => load(entry, file) });
        },
        menu(x, y) {
          select(entry);
          openChannelMenu(channel, x, y, {
            load: (file) => report(load(entry, file)),
            insert: (file) => report(insert(file, entry)),
            clone: () => report(channel.clone().then((copy) => add(copy, entries.indexOf(entry) + 1))),
            remove: () => remove(entry),
          });
        },
        drop: (file) => report(load(entry, file)),
        hint,
      }),
    };
    $('channels').insertBefore(entry.row.el, entries[at]?.row.el ?? null);
    entries.splice(at, 0, entry);
    entry.row.scrollTo(first);
    channel.onChange(updateLength);
    updateLength();
    // Si ya está sonando, entra en el compás.
    if (transport.segment) channel.follow(transport.segment);
    select(entry);
  }

  function remove(entry: Entry): void {
    const at = entries.indexOf(entry);
    if (at < 0) return;
    if (selected === entry) select(entries[at + 1] ?? entries[at - 1]);
    findWindow(entry.id)?.close();
    entries.splice(at, 1);
    entry.row.el.remove();
    entry.channel.dispose();
    updateLength();
  }

  function select(entry: Entry | undefined): void {
    releaseKeys();
    selected = entry;
    for (const e of entries) e.row.setSelected(e === entry);
  }

  const report = (work: Promise<void>) => void work.catch((e: Error) => hint(e.message));
  const title = (file: File) => file.name.replace(/\.[^.]+$/, '');

  async function decode(file: File): Promise<SampleData> {
    try {
      return await decodeSample(ctx, await file.arrayBuffer());
    } catch (e) {
      console.error(e);
      throw new Error(`No se pudo leer ${file.name}. Prueba con wav, ogg, mp3 o flac.`);
    }
  }

  async function load(entry: Entry, file: File): Promise<void> {
    await entry.channel.load(title(file), await decode(file));
    if (entries.includes(entry)) select(entry);
  }

  /** Canal nuevo con ese archivo, antes de `before` o al final. */
  async function insert(file: File, before?: Entry): Promise<void> {
    const channel = await Channel.create(ctx, title(file), await decode(file), master);
    const at = before ? entries.indexOf(before) : -1;
    add(channel, at < 0 ? entries.length : at);
  }
  $('add').onclick = () => pickSample((file) => report(insert(file)));

  $('foot').append(createStepScroll((to) => {
    first = to;
    for (const { row } of entries) row.scrollTo(to);
  }, hint));

  const rack = makeMovable($('rack'), $('rack-title'));
  const area = $('workspace').getBoundingClientRect();
  rack.place(area.left + scrollX + 24, area.top + scrollY + 16);
  // Si el navegador encoge, el rack no tiene otra forma de volver a la vista.
  addEventListener('resize', () => rack.place(rack.left, rack.top));

  const play = $<HTMLButtonElement>('play');
  /** Último paso ya mostrado, contado desde que se pulsó play. */
  let shown = -1;
  transport.onSegment = (segment) => entries.forEach(({ channel }) => channel.follow(segment));
  async function togglePlay(): Promise<void> {
    if (transport.playing) {
      transport.stop();
    } else {
      await ctx.resume();
      transport.play();
      shown = -1;
      requestAnimationFrame(showPosition);
    }
    play.setAttribute('aria-pressed', String(transport.playing));
  }
  function showPosition(): void {
    // Lo que se oye ahora salió del grafo hace `outputLatency`.
    const position = transport.positionAt(ctx.currentTime - (ctx.outputLatency || 0));
    const last = transport.playing ? Math.floor(position) : -1;
    const step = last >= 0 ? last % length : -1;
    for (const { channel, row } of entries) {
      row.setNow(step);
      if (channel.muted) continue;
      // Entre dos fotogramas pueden caber varios pasos.
      for (let k = Math.max(shown + 1, last - length + 1, 0); k <= last; k++) {
        if (!channel.steps[k % length]) continue;
        row.flash();
        break;
      }
    }
    shown = Math.max(shown, last);
    if (transport.playing) requestAnimationFrame(showPosition);
  }
  play.onclick = () => void togglePlay();

  const bpm = $<HTMLInputElement>('bpm');
  const bpmValid = () => bpm.value !== '' && bpm.validity.valid;
  bpm.oninput = () => { if (bpmValid()) transport.bpm = bpm.valueAsNumber; };
  bpm.onchange = () => { if (!bpmValid()) bpm.value = String(transport.bpm); };

  const held = new Set<number>();
  function releaseKeys(): void {
    for (const note of held) selected?.channel.noteOff(note);
    held.clear();
  }
  addEventListener('keydown', (e) => {
    const turn = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (turn && e.ctrlKey && e.shiftKey && !isTyping(e)) {
      e.preventDefault();
      selected?.channel.rotate(turn);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const typing = isTyping(e);
    if (typing && e.target !== bpm) return;
    // Con el sample sonando entero al soltar, hace falta una forma de callarlo.
    if (e.code === 'Escape') entries.forEach(({ channel }) => channel.silence());
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) void togglePlay();
      return;
    }
    const key = KEYS.indexOf(e.code);
    if (key < 0 || e.repeat || typing || !selected) return;
    wake();
    held.add(60 + key);
    selected.channel.noteOn(60 + key, { pressedAt: e.timeStamp });
  });
  addEventListener('keyup', (e) => {
    // Sin esto, soltar el espacio pulsaría además el botón que tenga el foco.
    if (e.code === 'Space' && (!isTyping(e) || e.target === bpm)) e.preventDefault();
    const note = 60 + KEYS.indexOf(e.code);
    if (held.delete(note)) selected?.channel.noteOff(note, e.timeStamp);
  });
  // Al perder el foco no llega el keyup: sin esto, las notas se quedarían sonando.
  addEventListener('blur', releaseKeys);

  kit.forEach((channel, i) => {
    channel.mixerTrack = i + 1;
    add(channel);
  });
  select(entries[0]);
  return {
    async suspend() {
      if (transport.playing) await togglePlay();
      await ctx.suspend();
    },
  };
}
