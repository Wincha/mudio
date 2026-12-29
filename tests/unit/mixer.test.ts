import { expect, test } from 'vitest';
import { REPORT } from '../../src/engines/mail.ts';
import { gainOf, MAX_VOLUME, Mixer, type MixerNode, readSends, readTrack, TRACKS, type TrackState } from '../../src/core/mixer.ts';

const create = () => {
  const sent: unknown[] = [];
  const link = { post: (m: unknown) => sent.push(m) };
  return { mixer: new Mixer({ link } as unknown as MixerNode), sent };
};

const plain = { separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }] };

test('el volumen general se mueve solo y, al parar o al dejar de moverse, vuelve a su sitio', () => {
  const { mixer, sent } = create();
  mixer.volume = 0.8;
  const lanes = new Map([['main.volume', [[4, 0.5] as const]]]);
  mixer.setAutomation(lanes, 16, 0);
  expect(sent.at(-1)).toMatchObject({ type: 'automation', sequence: { length: 16 } });
  sent.length = 0;
  mixer.follow(null);
  expect(sent).toContainEqual({ type: 'volume', volume: 0.8 });
  mixer.setAutomation(lanes, 16, 0);
  sent.length = 0;
  mixer.setAutomation(new Map(), 16, 0);
  expect(sent).toContainEqual({ type: 'volume', volume: 0.8 });
});

test('dos pueden recibir a la vez lo que sale: que uno acabe no corta al otro, y espera a lo último', async () => {
  const { mixer, sent } = create();
  const report = (kind: number, samples: number[] = []) =>
    (mixer as unknown as { node: { link: { onReport(kind: number, x: number[], samples: Float32Array): void } } }).node.link.onReport(kind, [], Float32Array.from(samples));
  const heard: string[] = [];
  const [stopA, stopB] = [mixer.tape(([l]) => heard.push(`a${l[0]}`)), mixer.tape(([l]) => heard.push(`b${l[0]}`))];
  const tapes = () => sent.filter((m) => (m as { type: string }).type === 'tape').map((m) => (m as { on: boolean }).on);
  expect(tapes()).toEqual([true]);
  report(REPORT.output, [1, 1]);
  const done = stopA();
  expect(tapes()).toEqual([true, true]);
  report(REPORT.output, [2, 2]);
  report(REPORT.taped);
  await done;
  report(REPORT.output, [3, 3]);
  void stopB();
  expect(tapes()).toEqual([true, true, false]);
  // Uno que empieza mientras el otro acaba lo vuelve a pedir.
  mixer.tape(() => {});
  expect(tapes()).toEqual([true, true, false, true]);
  expect(heard).toEqual(['a1', 'b1', 'a2', 'b2', 'b3']);
});

test('0 dB al 100 %, +5,6 dB arriba del todo y silencio abajo', () => {
  expect(gainOf(1)).toBe(1);
  expect(20 * Math.log10(gainOf(1.25))).toBeCloseTo(5.6, 1);
  expect(gainOf(0)).toBe(0);
});

test('solo se guarda lo que se ha cambiado, y al cargar otro proyecto lo demás vuelve a su sitio', () => {
  const { mixer, sent } = create();
  expect(mixer.state).toEqual([]);
  mixer.change(3, { volume: 0.5, pan: -1 });
  mixer.change(0, { name: 'General' });
  expect(mixer.state).toEqual([
    { track: 0, name: 'General', volume: 1, pan: 0, muted: false, ...plain, sends: [], effects: [] },
    { track: 3, name: '', volume: 0.5, pan: -1, muted: false, ...plain, effects: [] },
  ]);
  expect(sent).toContainEqual({ type: 'track', track: 3, gains: [gainOf(0.5), 0, 0, 0] });
  mixer.restore([{ track: 7, name: 'x', color: '#ff0000', volume: 1, pan: 0, muted: true, ...plain, effects: [] }]);
  expect(mixer.tracks[3].volume).toBe(1);
  expect(sent).toContainEqual({ type: 'track', track: 3, gains: [1, 0, 0, 1] });
  expect(sent.at(-1)).toEqual({ type: 'track', track: 7, gains: [0, 0, 0, 0] });
  expect(mixer.state).toHaveLength(1);
});

test('solo calla las demás pistas menos la general, y al repetirlo vuelven como estaban', () => {
  const { mixer } = create();
  mixer.change(2, { muted: true });
  const on = () => mixer.tracks.flatMap((t, i) => (t.muted ? [] : [i]));
  mixer.solo(2);
  expect(on()).toEqual([0, 2]);
  mixer.solo(5);
  expect(on()).toEqual([0, 5]);
  mixer.solo(5);
  expect(on()).toHaveLength(TRACKS - 1);
  expect(mixer.tracks[2].muted).toBe(true);
});

test('separación, lados y fase se juntan con el volumen y el balance', () => {
  const { mixer, sent } = create();
  const gains = (to: Parameters<Mixer['change']>[1]) => {
    mixer.change(1, { separation: 0, swapped: false, inverted: false, pan: 0, ...to });
    return (sent.at(-1) as { gains: number[] }).gains.map((x) => x + 0);
  };
  expect(gains({ separation: -1 })).toEqual([0.5, 0.5, 0.5, 0.5]);
  expect(gains({ separation: 1 })).toEqual([1.5, -0.5, -0.5, 1.5]);
  expect(gains({ swapped: true })).toEqual([0, 1, 1, 0]);
  expect(gains({ inverted: true, pan: 1 })).toEqual([0, 0, 0, -1]);
  // El balance es lo último: a la derecha solo se oye lo que ya iba a la derecha.
  expect(gains({ swapped: true, pan: 1 })).toEqual([0, 0, 1, 0]);
});

test('una pista va a otras, pero nunca en círculo, y deshacer solo manda lo que cambia', () => {
  const { mixer, sent } = create();
  mixer.setSend(1, 5, 0.5);
  expect(sent).toEqual([{ type: 'sends', track: 1, sends: [{ track: 0, gain: 1 }, { track: 5, gain: gainOf(0.5) }] }]);
  const before = mixer.state;
  mixer.setSend(5, 7, 1);
  expect([mixer.canSend(7, 1), mixer.canSend(5, 1), mixer.canSend(1, 7), mixer.canSend(0, 1), mixer.canSend(3, 3)])
    .toEqual([false, false, true, false, false]);
  mixer.setSend(7, 1, 1);
  expect(mixer.tracks[7].sends).toEqual([{ track: 0, level: 1 }]);
  mixer.setSend(1, 0, undefined);
  expect(mixer.tracks[1].sends).toEqual([{ track: 5, level: 0.5 }]);
  sent.length = 0;
  mixer.restore(before);
  expect(sent.map((m) => (m as { track: number }).track)).toEqual([1, 5]);
  expect(mixer.state).toEqual(before);
  mixer.sendOnly(2, 5);
  expect(mixer.tracks[2].sends).toEqual([{ track: 5, level: 1 }]);
  expect(mixer.sourcesOf(5)).toEqual([1, 2]);
});

test('el solo de una pista deja abiertas las que le llegan y las que la llevan fuera', () => {
  const { mixer } = create();
  mixer.sendOnly(1, 5);
  mixer.sendOnly(5, 8);
  mixer.setSend(2, 8, 1);
  const on = () => mixer.tracks.flatMap((t, i) => (t.muted ? [] : [i]));
  mixer.solo(5);
  expect(on()).toEqual([0, 1, 5, 8]);
  mixer.solo(2);
  expect(on()).toEqual([0, 2, 8]);
  mixer.solo(2);
  expect(on()).toHaveLength(TRACKS);
});

test('los envíos de un archivo se corrigen, y los que cierran un círculo se quitan', () => {
  expect(readSends(3, undefined)).toEqual([{ track: 0, level: 1 }]);
  expect(readSends(0, [{ track: 2, level: 1 }])).toEqual([]);
  expect(readSends(3, [{ track: 3, level: 1 }, { track: 900, level: 1 }, { track: 4, level: 7 }, { track: 4, level: 0 }, null, { track: 5 }]))
    .toEqual([{ track: 4, level: 1 }, { track: 5, level: 1 }]);
  expect(readSends(3, [])).toEqual([]);
  const { mixer } = create();
  const state = (track: number, to: number): TrackState =>
    ({ track, name: '', volume: 1, pan: 0, muted: false, ...plain, sends: [{ track: to, level: 1 }], effects: [] });
  mixer.restore([state(1, 2), state(2, 3), state(3, 1)]);
  expect([1, 2, 3].map((i) => mixer.tracks[i].sends.length)).toEqual([1, 1, 0]);
});

test('una pista escucha la entrada de audio, entera o un lado; se guarda, y el hilo de audio sabe cuáles', () => {
  const { mixer, sent } = create();
  expect(mixer.usesInput).toBe(false);
  mixer.change(2, { input: 'stereo' });
  mixer.change(5, { input: 'right' });
  // Pista y lado: 1 los dos, 2 el izquierdo y 3 el derecho.
  expect(sent.at(-1)).toEqual({ type: 'inputs', inputs: [2, 1, 5, 3] });
  expect(mixer.usesInput).toBe(true);
  expect(mixer.state.map((t) => [t.track, t.input])).toEqual([[2, 'stereo'], [5, 'right']]);
  // Cambiar otra cosa no la vuelve a mandar.
  sent.length = 0;
  mixer.change(2, { volume: 0.5 });
  expect(sent.filter((m) => (m as { type: string }).type === 'inputs')).toEqual([]);
  const saved = mixer.state;
  mixer.change(2, { input: undefined });
  expect(sent.at(-1)).toEqual({ type: 'inputs', inputs: [5, 3] });
  mixer.restore([]);
  expect(sent.at(-1)).toEqual({ type: 'inputs', inputs: [] });
  expect(mixer.usesInput).toBe(false);
  expect(mixer.state).toEqual([]);
  mixer.restore(saved);
  expect(sent).toContainEqual({ type: 'inputs', inputs: [2, 1, 5, 3] });
  expect(readTrack({ track: 3, input: 'left' }).input).toBe('left');
  expect(readTrack({ track: 3, input: 'mic' }).input).toBeUndefined();
  expect(readTrack({ track: 3 }).input).toBeUndefined();
});

test('el solo de varias a la vez deja abiertas todas ellas, y repetirlo las deja como estaban', () => {
  const { mixer } = create();
  mixer.sendOnly(1, 5);
  mixer.change(3, { muted: true });
  const on = () => mixer.tracks.flatMap((t, i) => (t.muted ? [] : [i]));
  mixer.solo([1, 3]);
  expect(on()).toEqual([0, 1, 3, 5]);
  mixer.solo([3, 1]);
  expect(on()).toHaveLength(TRACKS - 1);
  mixer.solo([1, 3]);
  mixer.solo(3);
  expect(on()).toEqual([0, 3]);
});

test('apagar los efectos de una pista los deja sin mezcla, con sus ajustes, y se guarda', () => {
  const { mixer, sent } = create();
  mixer.setEffect(2, 0, 'reverb');
  mixer.setEffect(2, 1, 'delay');
  mixer.changeEffect(2, 1, { on: false });
  const wets = () => sent.flatMap((m) => ((m as { type: string }).type === 'effect' ? [[(m as { slot: number }).slot, (m as { wet: number }).wet]] : []));
  const { mix } = mixer.tracks[2].effects[0]!;
  sent.length = 0;
  mixer.change(2, { bypassed: true });
  expect(wets()).toEqual([[0, 0], [1, 0]]);
  expect(mixer.tracks[2].effects.slice(0, 2).map((e) => e!.on)).toEqual([true, false]);
  // Los que se mueven solos tampoco suenan.
  mixer.setAutomation(new Map([['t2.fx0.on', [[0, 1] as const]]]), 16, 0);
  expect((sent.at(-1) as { sequence: { events: Float64Array } }).sequence.events[3]).toBe(0);
  const saved = readTrack(mixer.state[0]);
  expect(saved.bypassed).toBe(true);
  sent.length = 0;
  mixer.change(2, { bypassed: undefined });
  expect(wets()).toEqual([[0, mix], [1, 0]]);
  sent.length = 0;
  mixer.restore([saved]);
  expect(wets()).toEqual([[0, 0], [1, 0]]);
  mixer.restore([]);
  expect(mixer.state).toEqual([]);
});

test('una pista con los efectos apagados se guarda aunque no tenga nada más', () => {
  const { mixer } = create();
  mixer.change(4, { bypassed: true });
  expect(mixer.state.map((t) => t.track)).toEqual([4]);
});

test('subir varias a la vez conserva lo que las distingue', () => {
  const { mixer } = create();
  mixer.change(1, { volume: 0.8 });
  mixer.change(2, { volume: 0.4 });
  mixer.change(3, { volume: 0 });
  const before = new Map([1, 2, 3].map((i) => [i, mixer.tracks[i].volume]));
  mixer.shift(before, 1, 1);
  expect([1, 2, 3].map((i) => mixer.tracks[i].volume)).toEqual([1, 0.5, 0]);
  // Llegar al tope y volver no las descuadra.
  mixer.shift(before, 2, MAX_VOLUME);
  mixer.shift(before, 1, 0.8);
  expect([1, 2, 3].map((i) => mixer.tracks[i].volume)).toEqual([0.8, 0.4, 0]);
  mixer.shift(before, 1, 0);
  mixer.shift(before, 1, 0.4);
  expect(mixer.tracks[2].volume).toBeCloseTo(0.2, 9);
});

test('los efectos de una pista pasan a otra, y lo demás de esa se queda como estaba', () => {
  const { mixer } = create();
  mixer.setEffect(1, 2, 'reverb');
  mixer.changeEffect(1, 2, { mix: 0.31 });
  mixer.change(6, { name: 'Voz', volume: 0.7 });
  mixer.sendOnly(6, 9);
  mixer.setEffect(6, 0, 'delay');
  const copied = mixer.trackState(1).effects;
  mixer.pasteEffects(6, copied);
  mixer.changeEffect(1, 2, { mix: 0.9 });
  const t = mixer.tracks[6];
  expect([t.name, t.volume, t.sends[0].track]).toEqual(['Voz', 0.7, 9]);
  expect(t.effects.map((e) => e?.id)).toEqual([undefined, undefined, 'reverb', ...Array(7).fill(undefined)]);
  expect(t.effects[2]!.mix).toBe(0.31);
});

test('agrupar lleva varias a una pista nueva, que va a donde iban ellas, y respeta los demás envíos', () => {
  const { mixer } = create();
  mixer.setSend(1, 9, 0.3);
  mixer.setSend(2, 0, 0.5);
  mixer.group([1, 2], 4);
  const to = (i: number) => mixer.tracks[i].sends.map((s) => [s.track, s.level]);
  expect([to(1), to(2), to(4)]).toEqual([[[9, 0.3], [4, 1]], [[4, 0.5]], [[0, 1]]]);
  // Un grupo dentro de otro.
  mixer.tracks[1].sends = [{ track: 4, level: 1 }];
  mixer.group([1, 2], 6);
  expect([to(1), to(2), to(6), to(4)]).toEqual([[[6, 1]], [[6, 0.5]], [[4, 1]], [[0, 1]]]);
  // Con el propio grupo entre las marcadas no se cierra un círculo.
  mixer.group([6, 4], 7);
  expect([to(6), to(4), to(7)]).toEqual([[[7, 1]], [[7, 1]], [[0, 1]]]);
});
