import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { MidiEvent } from '../../src/core/midi/midi.ts';

/** Lo que haría la aplicación: `desktop/src/midi/mod.rs`. Su reloj va 5 s por detrás del de la página. */
const BEHIND = 5000;
let ports: { id: string; name: string; input: boolean }[];
let sent: { port: string; data: number[]; at: number | null }[][];
let refuse: string | undefined;
const page = new EventTarget();
const tell = (detail: object) => page.dispatchEvent(Object.assign(new Event('desktop-midi'), { detail }));
const now = () => performance.now() - BEHIND;

async function connect(nav: object = {}) {
  vi.resetModules();
  const { installMidi } = await import('../../src/core/shell-midi.ts');
  const { Midi } = await import('../../src/core/midi/midi.ts');
  installMidi(nav as Navigator);
  return new Midi(nav as Navigator);
}

beforeEach(() => {
  ports = [{ id: '20:0', name: 'Teclado', input: true }, { id: '20:0', name: 'Teclado', input: false }];
  sent = [];
  refuse = undefined;
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('__TAURI_INTERNALS__', {
    async invoke(command: string, args: { messages: (typeof sent)[number] }) {
      if (refuse) throw refuse;
      if (command === 'midi_now') return now();
      if (command === 'midi_open') return ports;
      if (command === 'midi_send') return void sent.push(args.messages);
      throw new Error(command);
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

test('se ven los equipos del sistema y llega lo que se toca, con la hora de la página', async () => {
  const midi = await connect();
  const heard: MidiEvent[] = [];
  midi.onMessage = (e) => heard.push(e);
  expect(midi.supports.cable).toBe(true);
  expect(await midi.allowed()).toBe(true);
  await midi.connectCable();
  expect(midi.inputs).toEqual([{ id: '20:0', name: 'Teclado', kind: 'cable' }]);
  expect(midi.outputs.map((o) => o.name)).toEqual(['Teclado']);
  const time = performance.now() - 3;
  tell({ port: '20:0', data: [0x90, 60, 100], at: time - BEHIND });
  tell({ port: 'otro', data: [0x90, 61, 100], at: 0 });
  expect(heard).toHaveLength(1);
  expect(heard[0].message).toMatchObject({ type: 'on', note: 60 });
  expect(heard[0].time).toBeCloseTo(time, 0);
});

test('lo que se manda va junto, en su orden y con la hora del sistema', async () => {
  const midi = await connect();
  await midi.connectCable();
  const [out] = midi.outputs;
  const time = performance.now() + 100;
  out.send([0x80, 60, 0], time);
  out.send([0x90, 60, 90], time);
  out.send([0xf8]);
  await Promise.resolve();
  expect(sent).toHaveLength(1);
  expect(sent[0].map((m) => m.data)).toEqual([[0x80, 60, 0], [0x90, 60, 90], [0xf8]]);
  expect(sent[0][0]).toMatchObject({ port: '20:0', at: expect.closeTo(time - BEHIND, 0) });
  expect(sent[0][2].at).toBeNull();
});

test('se enteran de lo que se enchufa y se desenchufa después', async () => {
  const midi = await connect();
  await midi.connectCable();
  const [changed, lost] = [vi.fn(), vi.fn()];
  Object.assign(midi, { onChange: changed, onLost: lost });
  const [before] = midi.outputs;
  tell({ ports: [...ports, { id: '24:0', name: 'Caja de ritmos', input: true }] });
  expect(midi.inputs.map((i) => i.name)).toEqual(['Teclado', 'Caja de ritmos']);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(lost).not.toHaveBeenCalled();
  tell({ ports: [{ id: '24:0', name: 'Caja de ritmos', input: true }] });
  expect(midi.inputs.map((i) => i.name)).toEqual(['Caja de ritmos']);
  expect(midi.outputs).toEqual([]);
  expect(lost).toHaveBeenCalledTimes(1);
  before.send([0xf8]);
  await Promise.resolve();
  expect(sent).toEqual([]);
});

test('si el sistema no puede, se dice, y se puede volver a intentar', async () => {
  const midi = await connect();
  refuse = 'sin ALSA';
  await expect(midi.connectCable()).rejects.toMatchObject({ name: 'NotSupportedError' });
  refuse = undefined;
  await midi.connectCable();
  expect(midi.cable).toBe(true);
});

test('donde la ventana ya tiene MIDI, y en un navegador, no se toca nada', async () => {
  const own = async () => ({});
  const nav = { requestMIDIAccess: own };
  await connect(nav);
  expect(nav.requestMIDIAccess).toBe(own);
  vi.stubGlobal('__TAURI_INTERNALS__', undefined);
  expect((await connect()).supports.cable).toBe(false);
});
