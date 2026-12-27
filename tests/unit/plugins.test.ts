import { expect, test, vi } from 'vitest';
import { compileChannel, compileMixer, OPS } from '../../src/core/automation.ts';
import { createEffect, readEffects, toDsp } from '../../src/core/effects.ts';
import { groupPlugins, newPlugin, Plugins, plugins, readPlugin, type PluginInfo } from '../../src/core/plugins.ts';
import { createSynth, readSynth, synthToDsp } from '../../src/core/synth.ts';
import type { MixerTrack } from '../../src/core/mixer.ts';

const info = (name: string, instrument: boolean, ...kinds: string[]): PluginInfo => ({ id: name.toUpperCase(), name, vendor: 'La casa', version: '1', instrument, kinds, path: `C:/${name}.vst3` });
const organ = info('Órgano', true, 'Synth', 'Mono');
const hall = info('Sala', false, 'Reverb');

/** Una aplicación de mentira: apunta lo que se le pide y contesta lo que se le diga. */
function shell(answers: Record<string, unknown> = {}) {
  const asked: [string, Record<string, unknown>][] = [];
  return {
    asked,
    named: (command: string) => asked.filter(([c]) => c === command).map(([, args]) => args),
    invoke: async <T>(command: string, args = {}) => {
      asked.push([command, args as Record<string, unknown>]);
      const answer = answers[command];
      return (typeof answer === 'function' ? answer(args) : answer) as T;
    },
  };
}
const said = (rack: Plugins, number: number, what: Parameters<Plugins['hear']>[1]) => rack.hear(number, what);
const ready = { Ready: { knobs: [{ id: 7, name: 'Cutoff', units: 'Hz', steps: 0, default: 0.5, value: 0.25, moves: true }], window: true } };

test('cada plugin va con los de su clase, y lo que no se conoce, al final', () => {
  const all = [hall, info('Raro', false, 'NoSe'), organ, info('Caja', true, 'Drum'), info('Mesa', false, 'EQ', 'Dynamics'), info('Aire', false, 'reverb')];
  expect(groupPlugins(all, true).map((g) => [g.category, g.plugins.map((p) => p.name)])).toEqual([['synth', ['Órgano']], ['drums', ['Caja']]]);
  expect(groupPlugins(all, false).map((g) => [g.category, g.plugins.map((p) => p.name)])).toEqual([['eq', ['Mesa']], ['reverb', ['Aire', 'Sala']], ['other', ['Raro']]]);
});

test('en el proyecto va cuál es y su estado, y con eso se pide al motor', () => {
  const plugin = { ...newPlugin(organ), state: '00ff' };
  expect(newPlugin(organ).key).not.toBe(plugin.key);
  const synth = createSynth('plugin', {}, plugin);
  expect(readSynth(JSON.parse(JSON.stringify(synth)))).toEqual(synth);
  // Sin saber cuál es no hay canal que valga; un estado que no lo es no se manda.
  expect(readSynth({ id: 'plugin', params: {} })).toBeUndefined();
  expect(readPlugin({ ...plugin, state: 'hola' })?.state).toBe('');
  expect(synthToDsp(synth)).toEqual({ kind: 9, params: [plugins.numberOf(plugin.key)] });
  const effect = createEffect('plugin', { ...plugin, key: 'otro' });
  expect(readEffects([{ ...effect, slot: 2 }])).toEqual([{ ...effect, slot: 2 }]);
  expect(readEffects([{ ...createEffect('eq'), id: 'plugin', slot: 0 }])).toEqual([]);
  expect(toDsp(effect, 120)).toEqual([plugins.numberOf('otro')]);
  expect(plugins.numberOf('otro')).not.toBe(plugins.numberOf(plugin.key));
});

test('sus mandos grabados llegan por su número, detrás del suyo', () => {
  const synth = createSynth('plugin', {}, newPlugin(organ));
  const base = { volume: 1, pan: 0, pitch: 0, pitchRange: 2, muted: false, synth };
  expect([...compileChannel(base, new Map([['synth.7', [[0, 0.5], [4, 1]]]]))]).toEqual([0, OPS.synth, 8, 0.5, 0, 4, OPS.synth, 8, 1, 0]);
  const effects = [undefined, createEffect('plugin', newPlugin(hall))];
  const tracks = [{}, { effects }] as unknown as MixerTrack[];
  expect([...compileMixer(tracks, 120, new Map([['t1.fx1.3', [[2, 0.75]]]]))].slice(-5)).toEqual([2, OPS.effect, 11, 4, 0.75]);
});

test('se abre lo que hay en la canción, se cierra lo que se quita y al deshacer vuelve su estado', async () => {
  const app = shell();
  const rack = new Plugins(app);
  rack.list = [organ];
  const events: unknown[] = [];
  Object.assign(rack, { onReady: (key: string) => events.push(['ready', key]), onKnob: (...x: unknown[]) => events.push(x), onState: (...x: unknown[]) => events.push(x) });
  const p = { ...newPlugin(organ), state: 'aa' };
  rack.sync([p]);
  rack.sync([p]);
  await vi.waitFor(() => expect(app.named('plugin_open')).toEqual([{ number: rack.numberOf(p.key), path: organ.path, class: organ.id, state: 'aa', title: 'Órgano', rate: 48000 }]));
  const n = rack.numberOf(p.key);
  expect(rack.status(p.key)).toBe('opening');
  said(rack, n, ready);
  expect(rack.status(p.key)).toBe('ready');
  expect(events).toEqual([['ready', p.key]]);
  expect(rack.knobs(p.key).map((k) => [k.name, k.value])).toEqual([['Cutoff', 0.25]]);
  // Lo que se mueve en su ventana.
  said(rack, n, { Held: 7 });
  said(rack, n, { Moved: [7, 0.9] });
  said(rack, n, { Left: 7 });
  // Los hay que lo mueven sin cogerlo.
  said(rack, n, { Moved: [7, 0.9] });
  expect(events.slice(1)).toEqual([[p.key, 7, 0.9], [p.key, 7, undefined], [p.key, 7, 0.9], [p.key, 7, undefined]]);
  expect(rack.valueOf(p.key, 7)).toBe(0.9);
  rack.sync([{ ...p, state: 'bb' }]);
  expect(app.named('plugin_ask')).toEqual([{ number: n, what: { Restore: 'bb' } }]);
  rack.sync([]);
  expect(app.named('plugin_close')).toEqual([{ number: n }]);
  // Al volver a ponerlo es otro proceso, y el motor tiene que distinguirlo.
  rack.sync([p]);
  expect(rack.numberOf(p.key)).not.toBe(n);
});

test('lo que cambia por dentro se guarda al parar de tocarlo, y al guardar el proyecto', async () => {
  vi.useFakeTimers();
  try {
    // Recién abierto tiene uno, que no es un cambio.
    let now = 'fab';
    const app = shell({ plugin_answer: () => now });
    const rack = new Plugins(app);
    rack.list = [organ];
    const kept: unknown[] = [];
    rack.onState = (...x) => kept.push(x);
    const p = newPlugin(organ);
    rack.sync([p]);
    const n = rack.numberOf(p.key);
    said(rack, n, ready);
    await rack.capture();
    expect(kept).toEqual([]);
    now = 'cc';
    app.asked.length = 0;
    said(rack, n, { Moved: [7, 0.1] });
    said(rack, n, { Moved: [7, 0.2] });
    await vi.advanceTimersByTimeAsync(2000);
    expect(app.named('plugin_answer')).toEqual([{ number: n, knob: null }]);
    expect(kept).toEqual([[p.key, 'cc']]);
    // Lo mismo no es un cambio, ni hay que volver a ponérselo.
    await rack.capture();
    expect(kept).toHaveLength(1);
    rack.sync([{ ...p, state: 'cc' }]);
    expect(app.named('plugin_ask')).toEqual([]);
    // Al deshacer hasta el principio vuelve al que tenía recién abierto.
    rack.sync([p]);
    expect(app.named('plugin_ask')).toEqual([{ number: n, what: { Restore: 'fab' } }]);
  } finally {
    vi.useRealTimers();
  }
});

test('uno que no está, que no se abre o que se cierra solo se dice, y no se vuelve a intentar sin pedirlo', async () => {
  const app = shell({ plugin_open: () => { throw new Error('no'); } });
  const rack = new Plugins(app);
  const p = newPlugin(organ);
  rack.sync([p]);
  expect(rack.status(p.key)).toBe('missing');
  // Aparece al buscarlos.
  rack.list = [organ];
  rack.retry();
  await vi.waitFor(() => expect(rack.status(p.key)).toBe('failed'));
  rack.sync([p]);
  expect(app.named('plugin_open')).toHaveLength(1);
  const other = newPlugin(organ);
  const good = new Plugins(shell());
  good.list = [organ];
  good.sync([other]);
  said(good, good.numberOf(other.key), ready);
  said(good, good.numberOf(other.key), null);
  expect(good.status(other.key)).toBe('gone');
  // En un navegador no hay ninguno.
  const web = new Plugins(undefined);
  web.sync([p]);
  expect([web.available, web.status(p.key)]).toEqual([false, 'web']);
});

test('buscar abre solo los que no se conocen, y cuenta los que fallan', async () => {
  const known = { stamp: 1, plugins: [{ ...organ, path: undefined }], failed: null };
  const app = shell({
    plugin_folders: ['C:/VST3'],
    plugin_files: [{ path: organ.path, known }, { path: hall.path, known: null }, { path: 'C:/malo.vst3', known: { stamp: 1, plugins: [], failed: 'no arranca' } }],
    plugin_scan: ({ path }: { path: string }) => ({ path, known: { stamp: 1, plugins: [{ ...hall, path: undefined }], failed: null } }),
  });
  const rack = new Plugins(app);
  await rack.load(['D:/Mios']);
  expect(app.named('plugin_files')).toEqual([{ folders: ['C:/VST3', 'D:/Mios'] }]);
  expect(rack.list).toEqual([organ]);
  expect(rack.unknown).toBe(1);
  const steps: number[] = [];
  await rack.scan(['D:/Mios'], (done) => steps.push(done));
  expect(app.named('plugin_scan')).toEqual([{ path: hall.path }]);
  expect(rack.list).toEqual([organ, hall]);
  expect(rack.failed).toEqual([{ path: 'C:/malo.vst3', why: 'no arranca' }]);
  expect(steps.at(-1)).toBe(1);
  // De nuevo, todos.
  await rack.scan(['D:/Mios'], undefined, undefined, true);
  expect(app.named('plugin_scan')).toHaveLength(4);
});
