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
  // Encendido es arriba, como los botones de los equipos.
  links.list = [{ channel: 0, control: 5, target: 'c1.muted' }];
  moved.splice(0);
  links.receive(turn(5, 127));
  links.receive(turn(5, 0));
  expect(moved).toEqual([['c1.muted', 0], ['c1.muted', 1]]);
});

test('se guardan con el proyecto, y los raros se quitan', () => {
  const good = { channel: 2, control: 21, target: 'c1.volume' };
  expect(readLinks([good, { ...good, target: 'x' }, { ...good, control: 128 }, { ...good, channel: -1 }, null, good])).toEqual([good]);
  expect(readLinks('x')).toEqual([]);
  const state = defaultProject();
  expect(state.links).toEqual([]);
  expect(readProject({ ...state, links: [good] }).links).toEqual([good]);
  expect(readProject({ ...state, links: undefined }).links).toEqual([]);
});
