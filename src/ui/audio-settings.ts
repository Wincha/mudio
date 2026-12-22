import { BUFFERS, SAMPLE_RATES, type AudioOptions, type Environment } from '../core/environment.ts';
import { t, tag, type Args, type Key } from '../i18n/index.ts';
import type { Control } from './drag-value.ts';
import { createSelect, type Choice } from './select.ts';
import { button, make, text } from './settings.ts';

/** Elegir la tarjeta solo se puede en Chromium, y TypeScript todavía no lo conoce. */
type Context = AudioContext & { setSinkId?(id: string): Promise<void> };

export interface AudioOutput {
  ctx: Context;
  /** Con qué arrancó: cambiar la frecuencia o el búfer exige empezar de nuevo. */
  started: AudioOptions;
  /** Recarga la página sin perder nada. */
  restart(): Promise<void>;
}

/** Un móvil baja la velocidad de su procesador cuando puede, y con el búfer más corto se oyen cortes. En segundos. */
const MOBILE_LATENCY = 0.04;
const isMobile = () => /Android|iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Abre la salida de audio como diga el entorno. Siempre devuelve una que suena. */
export async function openAudio({ output, rate, buffer }: AudioOptions) {
  const latencyHint = buffer !== undefined ? buffer / 1000 : isMobile() ? MOBILE_LATENCY : 'interactive';
  let ctx: Context;
  try {
    ctx = new AudioContext({ latencyHint, sampleRate: rate });
  } catch (e) {
    // Esa frecuencia no la admite este equipo.
    console.error(e);
    ctx = new AudioContext({ latencyHint });
  }
  /** Nombre de la tarjeta elegida, si no se ha podido usar. */
  let failed: string | undefined;
  if (output && ctx.setSinkId) {
    try {
      await ctx.setSinkId(output.id);
    } catch (e) {
      console.error(e);
      failed = output.name;
    }
  }
  return { ctx, failed, started: { rate, buffer } satisfies AudioOptions };
}

const cards = async (kind: MediaDeviceKind) => (await navigator.mediaDevices?.enumerateDevices() ?? [])
  // La «default» es la del sistema, que ya está en la lista; en Windows, «communications» es la de las llamadas.
  .filter((d) => d.kind === kind && d.label && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');

/** Tarjeta de sonido, frecuencia y búfer. */
export function createAudioSettings(
  env: Environment, { ctx, started, restart }: AudioOutput, changed: () => void, report: (work: Promise<unknown>) => void,
): Control {
  const outputs: Choice<string>[] = [];
  const output = createSelect('audio.output', outputs, () => env.audio.output?.id ?? '', (id) => report((async () => {
    const name = outputs.find((o) => o.value === id)?.name ?? '';
    try {
      await ctx.setSinkId!(id);
    } catch (e) {
      console.error(e);
      throw new Error(t('audio.output.failed', { name }));
    }
    const { output: _, ...rest } = env.audio;
    env.audio = id ? { ...rest, output: { id, name } } : rest;
    changed();
  })()));
  const inputs: Choice<string>[] = [];
  const input = createSelect('audio.input', inputs, () => env.audio.input?.id ?? '', (id) => {
    const { input: _, ...rest } = env.audio;
    const name = inputs.find((o) => o.value === id)?.name ?? '';
    env.audio = id ? { ...rest, input: { id, name } } : rest;
    changed();
  });
  const find = button('audio.output.find', () => report((async () => {
    // Sin este permiso, el navegador no dice ni cuántas tarjetas hay.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    refresh();
  })()));
  const findTip = text('audio.output.tip', 'dim');

  const number = (key: 'rate' | 'buffer', label: Key, values: number[], name: (v: number) => string) => {
    const choices: Choice<number | undefined>[] = [
      { value: undefined, label: 'audio.auto' }, ...values.map((value) => ({ value, label, name: name(value) }))];
    return createSelect(label, choices, () => env.audio[key], (value) => {
      env.audio = { ...env.audio, [key]: value };
      changed();
    });
  };
  const rate = number('rate', 'audio.rate', SAMPLE_RATES, (v) => `${v / 1000} kHz`);
  const buffer = number('buffer', 'audio.buffer', BUFFERS, (v) => `${v} ms`);
  const now = make('span', 'dim');
  const again = make('div', 'line', button('audio.restart', () => report(restart())), text('audio.restart.tip', 'dim'));

  function measure(): void {
    const ms = (seconds: number) => String(Math.round(seconds * 1000));
    const values: Args = { rate: String(ctx.sampleRate / 1000), buffer: ms(ctx.baseLatency), latency: ms(ctx.outputLatency || 0) };
    tag(now, 'text', 'audio.now', values);
  }
  // Lo que tarda en salir solo se sabe cuando ya está sonando, y cambia con la tarjeta.
  const timer = setInterval(() => (now.isConnected ? measure() : clearInterval(timer)), 1000);

  let turn = 0;
  function refresh(): void {
    rate.refresh();
    buffer.refresh();
    again.hidden = env.audio.rate === started.rate && env.audio.buffer === started.buffer;
    measure();
    const mine = ++turn;
    void cards('audioinput').then((found) => {
      if (mine !== turn) return;
      const chosen = env.audio.input;
      inputs.splice(0, Infinity, { value: '', label: 'audio.output.system' },
        ...found.map((d): Choice<string> => ({ value: d.deviceId, label: 'audio.input', name: d.label })),
        ...(chosen && !found.some((d) => d.deviceId === chosen.id) ? [{ value: chosen.id, label: 'audio.input' as const, name: chosen.name }] : []));
      input.refresh();
    });
    if (!ctx.setSinkId) return;
    void cards('audiooutput').then((found) => {
      if (mine !== turn) return;
      const chosen = env.audio.output;
      outputs.splice(0, Infinity, { value: '', label: 'audio.output.system' },
        ...found.map((d): Choice<string> => ({ value: d.deviceId, label: 'audio.output', name: d.label })),
        // Desenchufada, sigue siendo la elegida.
        ...(chosen && !found.some((d) => d.deviceId === chosen.id) ? [{ value: chosen.id, label: 'audio.output' as const, name: chosen.name }] : []));
      output.refresh();
      find.hidden = findTip.hidden = found.length > 0;
    });
  }

  const row = (label: Key, ...controls: HTMLElement[]) => make('div', 'audio-row', text(label), ...controls);
  return {
    el: make('section', 'box audio', make('h3', '', text('audio')),
      ...(ctx.setSinkId ? [row('audio.output', make('div', 'line', output.el, find)), findTip]
        : [row('audio.output', text('audio.output.fixed', 'dim'))]),
      row('audio.input', input.el), text('audio.input.tip', 'dim'),
      row('audio.rate', rate.el), row('audio.buffer', buffer.el), again, now, text('audio.tip', 'dim')),
    refresh,
  };
}
