import { expect, test } from 'vitest';
import { OPS } from '../../src/core/automation.ts';
import { canFollow, channelTables, FollowPlayer, readFollows, renameFollows, splitFollows, type Follow } from '../../src/core/followers.ts';
import { createSynth, SYNTHS } from '../../src/core/synth.ts';

const follow = (target: string, more: Partial<Follow> = {}): Follow => ({ source: 't1.fx0.mix', target, from: 0, to: 1, ...more });
const base = { volume: 0.8, pan: 0, pitch: 0, pitchRange: 2, muted: false, synth: createSynth('trio') };
const play = (tables: ReturnType<typeof channelTables>, value: number, place = 10) => {
  const out: number[][] = [];
  const player = new FollowPlayer((...order) => out.push(order));
  player.set(tables);
  player.run(new Map([[place, value]]), false);
  return { out, player };
};

test('un mando del instrumento va de un extremo a otro de lo que se le diga', () => {
  const cutoff = SYNTHS.trio.params.findIndex((p) => p.id === 'cutoff');
  const at = (value: number, more = {}) => play(channelTables(base, [follow('c3.synth.cutoff', more)]), value).out;
  expect(at(0)).toEqual([[OPS.synth, cutoff, 20, 0]]);
  expect(at(1)[0][2]).toBeCloseTo(20000);
  // A medias, por proporciones; y al revés, si se le dice.
  expect(at(0.5)[0][2]).toBeGreaterThan(500);
  expect(at(0.5)[0][2]).toBeLessThan(800);
  expect(at(0, { from: 1, to: 0 })[0][2]).toBeCloseTo(20000);
});

test('solo se mueve si cambia el modulador, o si se le pide', () => {
  const { out, player } = play(channelTables(base, [follow('c3.volume')]), 0.5);
  expect(out).toHaveLength(1);
  expect(out[0][1]).toBeCloseTo(0.25, 1);
  player.run(new Map([[10, 0.5]]), false);
  expect(out).toHaveLength(1);
  player.run(new Map([[10, 0.5]]), true);
  player.run(new Map([[10, 0.7]]), false);
  // Uno de otra ranura no lo mueve.
  player.run(new Map([[11, 0.1]]), true);
  expect(out).toHaveLength(3);
});

test('se leen los que valen, uno por mando, y siguen a su modulador si se mueve', () => {
  expect(canFollow('main.tempo')).toBe(false);
  expect(canFollow('c1.arp.time')).toBe(false);
  expect(readFollows([follow('c1.pan'), follow('c1.pan', { from: 5, to: -1 }), follow('main.swing'), { ...follow('c1.pitch'), source: 'c1.pan' }, 3, null])).toEqual([follow('c1.pan', { from: 1, to: 0 })]);
  expect(readFollows('x')).toEqual([]);
  const all = [follow('c1.pan'), follow('t2.fx1.mix')];
  expect(renameFollows(all, (id) => id.replace('t1.fx0', 't1.fx3'))[0].source).toBe('t1.fx3.mix');
  expect(renameFollows(all, (id) => (id.startsWith('t1.fx0') ? undefined : id))).toEqual([]);
  const { channels, mixer } = splitFollows(all);
  expect([channels.get(1), mixer]).toEqual([[all[0]], [all[1]]]);
});
