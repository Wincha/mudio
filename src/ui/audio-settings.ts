import { BUFFERS, SAMPLE_RATES, type AudioOptions, type Environment } from '../core/environment.ts';
import { EXPORT_PRECISION, LIVE_PRECISION, PRECISIONS, type Precision } from '../core/precision.ts';
import { openMic, stopMic, type AudioSystem } from '../engines/audio-system.ts';
import { hasAlsa, openNativeAudio } from '../engines/native-audio.ts';
import { openWebAudio } from '../engines/web-audio.ts';
import { t, tag, type Args, type Key } from '../i18n/index.ts';
import { isDesktop } from './desktop.ts';
import type { Control } from './drag-value.ts';
import { showDone } from './hint.ts';
import { createSelect, type Choice } from './select.ts';
import { button, make, text } from './settings.ts';

export interface AudioState {
  system: AudioSystem;
  /** Con qué arrancó: cambiar la frecuencia o el búfer exige empezar de nuevo. */
  started: AudioOptions;
  /** Recarga la página sin perder nada. */
  restart(): Promise<void>;
}

/** Abre el sonido como diga el entorno: el de la aplicación, si lo hay, o el del navegador. `failed`, la tarjeta que no se ha podido usar. */
export async function openAudio(options: AudioOptions): Promise<{ system: AudioSystem; failed?: string; started: AudioOptions }> {
  const { rate, buffer, alsa } = options;
  const open = isDesktop && (alsa || !hasAlsa) ? openNativeAudio(options).catch((e) => {
    console.warn(e);
    return openWebAudio(options);
  }) : openWebAudio(options);
  return { ...await open, started: { rate, buffer, alsa } };
}

/** Con qué precisión se leen los samples. */
export const precisionSelect = (label: Key, get: () => Precision, set: (precision: Precision) => void) => createSelect<Precision>(label,
  () => PRECISIONS.map((value): Choice<Precision> => (value === 'linear' || value === 'cubic' ? { value, label: `precision.${value}` }
    : { value, label: 'precision.sinc', name: t('precision.sinc', { n: value.slice(4) }) })), get, set);

/** Tarjeta de sonido, frecuencia, búfer y precisión. */
export function createAudioSettings(
  env: Environment, { system, started, restart }: AudioState, changed: () => void, report: (work: Promise<unknown>) => void,
): Control {
  const { ctx, setOutput } = system;
  const outputs: Choice<string>[] = [];
  const output = createSelect('audio.output', outputs, () => env.audio.output?.id ?? '', (id) => report((async () => {
    const name = outputs.find((o) => o.value === id)?.name ?? '';
    try {
      await setOutput!(id ? { id, name } : undefined);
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
    stopMic(await openMic(true));
    refresh();
  })()));
  const findTip = text('audio.output.tip', 'dim');
  const reopen = button('audio.reopen', () => report((async () => {
    if (!await system.reopen()) throw new Error(t('audio.lost'));
    refresh();
    showDone(t('audio.back'));
  })()));
  // Lo que se enchufa o se quita con la ventana abierta.
  navigator.mediaDevices?.addEventListener('devicechange', () => { if (now.isConnected) refresh(); });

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
  const way = createSelect<boolean>('audio.way', [{ value: false, label: 'audio.way.page' }, { value: true, label: 'audio.way.alsa' }], () => env.audio.alsa === true, (on) => {
    const { alsa: _, ...rest } = env.audio;
    // Las tarjetas no se llaman igual en los dos.
    const { output: __, input: ___, ...plain } = rest;
    env.audio = on ? { ...plain, alsa: true } : plain;
    changed();
  });
  const live = precisionSelect('precision.live', () => env.audio.precision ?? LIVE_PRECISION, (precision) => {
    env.audio = { ...env.audio, precision };
    changed();
  });
  const exported = precisionSelect('precision.export', () => env.audio.exportPrecision ?? EXPORT_PRECISION, (exportPrecision) => {
    env.audio = { ...env.audio, exportPrecision };
    changed();
  });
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
    live.refresh();
    exported.refresh();
    way.refresh();
    again.hidden = env.audio.rate === started.rate && env.audio.buffer === started.buffer && env.audio.alsa === started.alsa;
    measure();
    const mine = ++turn;
    void system.devices(true).then((found) => {
      if (mine !== turn) return;
      const chosen = env.audio.input;
      inputs.splice(0, Infinity, { value: '', label: 'audio.output.system' },
        ...found.map((d): Choice<string> => ({ value: d.id, label: 'audio.input', name: d.name })),
        ...(chosen && !found.some((d) => d.id === chosen.id) ? [{ value: chosen.id, label: 'audio.input' as const, name: chosen.name }] : []));
      input.refresh();
    });
    if (!setOutput) return;
    void system.devices(false).then((found) => {
      if (mine !== turn) return;
      const chosen = env.audio.output;
      outputs.splice(0, Infinity, { value: '', label: 'audio.output.system' },
        ...found.map((d): Choice<string> => ({ value: d.id, label: 'audio.output', name: d.name })),
        // Desenchufada, sigue siendo la elegida.
        ...(chosen && !found.some((d) => d.id === chosen.id) ? [{ value: chosen.id, label: 'audio.output' as const, name: chosen.name }] : []));
      output.refresh();
      find.hidden = findTip.hidden = found.length > 0;
    });
  }

  const row = (label: Key, ...controls: HTMLElement[]) => make('div', 'audio-row', text(label), ...controls);
  return {
    el: make('section', 'box audio', make('h3', '', text('audio')),
      ...(hasAlsa ? [row('audio.way', way.el), text('audio.way.tip', 'dim')] : []),
      ...(setOutput ? [row('audio.output', make('div', 'line', output.el, find)), findTip]
        : [row('audio.output', text('audio.output.fixed', 'dim'))]),
      row('audio.reopen.row', make('div', 'line', reopen)), text('audio.reopen.tip', 'dim'),
      row('audio.input', input.el), text('audio.input.tip', 'dim'),
      row('audio.rate', rate.el), row('audio.buffer', buffer.el), again, now, text(system.own ? 'audio.tip.own' : 'audio.tip', 'dim'),
      make('h4', '', text('precision')), row('precision.live', live.el), row('precision.export', exported.el), text('precision.tip', 'dim')),
    refresh,
  };
}
