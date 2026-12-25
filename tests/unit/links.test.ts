import { expect, test } from 'vitest';
import { Links, readLinks } from '../../src/core/midi/links.ts';
import { defaultProject, readProject } from '../../src/core/project-state.ts';

const turn = (control: number, value: number, channel = 0) => ({ type: 'control', channel, control, value }) as const;

function setup() {
  const links = new Links();
  const moved: [string, number][] = [];
  links.onMove = (id, value) => moved.push([id, value]);
  return { links, moved };
}

test('se elige un mando, se mueve uno del equipo y quedan enlazados', () => {
  const { links, moved } = setup();
  expect(links.receive(turn(21, 64))).toBe(false);
  links.learn('c1.volume');
  expect(links.receive(turn(21, 64))).toBe(true);
  expect(links.list).toEqual([{ channel: 0, control: 21, target: 'c1.volume' }]);
  // Ya está: lo siguiente lo mueve.
  expect(links.receive(turn(21, 127))).toBe(true);
  expect(links.receive(turn(21, 0))).toBe(true);
  expect(links.receive(turn(21, 0, 1))).toBe(false);
  expect(links.receive({ type: 'on', channel: 0, note: 21, velocity: 1 })).toBe(false);
  expect(moved).toEqual([['c1.volume', 64 / 127], ['c1.volume', 1], ['c1.volume', 0]]);
});

test('un mando solo obedece a uno, pero uno puede mover varios; el pedal no se enlaza', () => {
  const { links, moved } = setup();
  links.learn('a');
  expect(links.receive(turn(64, 127))).toBe(false);
  links.receive(turn(1, 127));
  links.learn('b');
  links.receive(turn(1, 127));
  links.learn('a');
  links.receive(turn(2, 127));
  expect(links.list).toEqual([{ channel: 0, control: 1, target: 'b' }, { channel: 0, control: 2, target: 'a' }]);
  links.learn('a');
  links.receive(turn(1, 127));
  moved.splice(0);
  links.receive(turn(1, 0));
  expect(moved).toEqual([['b', 0], ['a', 0]]);
  links.remove('b');
  links.rename((id) => (id === 'a' ? 'c' : undefined));
  expect(links.list).toEqual([{ channel: 0, control: 1, target: 'c' }]);
});

test('un botón del equipo enciende y apaga con un toque; mantenido, solo mientras se pulsa', () => {
  const { links } = setup();
  const now: Record<string, number> = { 'c1.muted': 0, 't1.fx0.on': 0 };
  links.valueOf = (id) => now[id];
  links.onMove = (id, value) => { now[id] = value; };
  links.list = [{ channel: 0, control: 5, target: 'c1.muted' }, { channel: 0, note: 40, target: 't1.fx0.on' }];
  // De los que vuelven solos al soltarlos.
  links.receive(turn(5, 127), 1000);
  expect(now['c1.muted']).toBe(1);
  links.receive(turn(5, 0), 1100);
  expect(now['c1.muted']).toBe(1);
  links.receive(turn(5, 127), 2000);
  expect(now['c1.muted']).toBe(0);
  links.receive(turn(5, 0), 2100);
  // Un pad: aguantado, el efecto suena mientras tanto.
  expect(links.receive({ type: 'on', channel: 0, note: 40, velocity: 20 }, 3000)).toBe(true);
  expect(now['t1.fx0.on']).toBe(1);
  expect(links.receive({ type: 'off', channel: 0, note: 40 }, 4000)).toBe(true);
  expect(now['t1.fx0.on']).toBe(0);
  links.receive({ type: 'on', channel: 0, note: 40, velocity: 20 }, 5000);
  links.receive({ type: 'off', channel: 0, note: 40 }, 5200);
  expect(now['t1.fx0.on']).toBe(1);
  expect(links.receive({ type: 'on', channel: 1, note: 40, velocity: 20 }, 6000)).toBe(false);
  // Uno abajo del que no se sabe nada es apagado: arriba es encendido.
  links.list = [{ channel: 0, control: 9, target: 'c1.muted' }];
  links.receive(turn(9, 0), 7000);
  expect(now['c1.muted']).toBe(1);
});

test('una nota también mueve un mando, mientras se pulsa, y se aprende como los demás', () => {
  const { links, moved } = setup();
  links.valueOf = () => 0.25;
  links.learn('t1.fx0.mix');
  // Soltar una tecla de antes no es elegirla.
  expect(links.receive({ type: 'off', channel: 0, note: 50 })).toBe(false);
  links.receive({ type: 'on', channel: 0, note: 50, velocity: 127 });
  links.receive({ type: 'off', channel: 0, note: 50 });
  expect(links.list).toEqual([{ channel: 0, note: 50, target: 't1.fx0.mix' }]);
  expect(moved).toEqual([['t1.fx0.mix', 1], ['t1.fx0.mix', 0.25]]);
});

test('reproducir, grabar y las demás órdenes se piden al pulsar, una vez, y no al enlazarlas', () => {
  const { links, moved } = setup();
  const asked: string[] = [];
  links.onOrder = (o) => asked.push(o);
  links.learn('do.play');
  links.receive(turn(20, 127));
  links.receive(turn(20, 0));
  expect(asked).toEqual([]);
  links.receive(turn(20, 127));
  links.receive(turn(20, 127));
  links.receive(turn(20, 0));
  links.receive(turn(20, 127));
  expect([asked, moved]).toEqual([['play', 'play'], []]);
  links.list = [{ channel: 9, note: 36, target: 'do.record' }];
  links.receive({ type: 'on', channel: 9, note: 36, velocity: 5 });
  expect(asked.at(-1)).toBe('record');
  links.remove('do.record');
  expect(links.list).toEqual([]);
});

test('las órdenes son del programa y no de la canción', () => {
  const play = { channel: 0, control: 20, target: 'do.play' };
  const volume = { channel: 0, control: 21, target: 'c1.volume' };
  expect(readLinks([play, volume])).toEqual([volume]);
  expect(readLinks([play, volume, { ...play, target: 'do.nada' }], true)).toEqual([play]);
});

test('se guardan con el proyecto, y los raros se quitan', () => {
  const good = { channel: 2, control: 21, target: 'c1.volume' };
  expect(readLinks([good, { ...good, target: 'x' }, { ...good, control: 128 }, { ...good, channel: -1 }, null, good])).toEqual([good]);
  expect(readLinks('x')).toEqual([]);
  const state = defaultProject();
  expect(state.links).toEqual([]);
  expect(readProject({ ...state, links: [good] }).links).toEqual([good]);
  expect(readProject({ ...state, links: undefined }).links).toEqual([]);
  const pad = { channel: 9, note: 36, target: 't1.fx0.on' };
  expect(readLinks([pad, { ...pad, note: 128, target: 'c1.muted' }, { channel: 0, target: 'c2.muted' }])).toEqual([pad]);
});
