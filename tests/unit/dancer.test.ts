import { expect, test } from 'vitest';
import { MOVES, poseAt, placeOf, skeleton } from '../../src/core/dancer.ts';
import { VISUALS } from '../../src/core/visual.ts';

const ids = VISUALS.dancer.actions.map((a) => a.id);

test('el bailarín tiene sitios donde ponerse y muchos pasos, cada uno con su nota', () => {
  const places = VISUALS.dancer.actions.filter((a) => 'scene' in a && a.scene).map((a) => a.id);
  expect(places).toEqual(['center', 'left', 'right']);
  const moves = ids.filter((id) => !places.includes(id));
  expect(moves.length).toBeGreaterThanOrEqual(15);
  expect(moves.every((id) => id in MOVES)).toBe(true);
});

test('cada paso se mueve a lo largo del tiempo y vuelve a empezar igual', () => {
  for (const move of Object.keys(MOVES)) {
    const a = poseAt(move, 0);
    const again = poseAt(move, MOVES[move].beats);
    const moved = [0.2, 0.4, 0.6, 0.8].some((f) => Object.values(poseAt(move, MOVES[move].beats * f)).some((v, i) => Math.abs(v - Object.values(a)[i]) > 0.01));
    expect(moved, move).toBe(true);
    Object.values(again).forEach((v, i) => expect(v, move).toBeCloseTo(Object.values(a)[i], 5));
    for (const v of Object.values(poseAt(move, 0.37))) expect(Number.isFinite(v)).toBe(true);
  }
});

test('el sitio se desliza del de antes al nuevo durante la nota', () => {
  const [center, left, right] = ['center', 'left', 'right'].map((id) => ids.indexOf(id));
  expect(placeOf({ scene: left, from: center, blend: 1 })).toBeLessThan(0);
  expect(placeOf({ scene: right, from: center, blend: 1 })).toBeGreaterThan(0);
  expect(placeOf({ scene: center, from: center, blend: 0.3 })).toBe(0);
  const half = placeOf({ scene: right, from: left, blend: 0.5 });
  expect(half).toBeCloseTo(0, 5);
});

test('el esqueleto: la cabeza arriba, los pies abajo y los brazos colgando quieto', () => {
  const s = skeleton(poseAt('', 0), 100);
  expect(s.head.y).toBeLessThan(s.neck.y);
  expect(s.neck.y).toBeLessThan(s.hip.y);
  for (const foot of [s.left.foot, s.right.foot]) expect(foot.y).toBeGreaterThan(s.hip.y);
  expect(s.left.hand.x).toBeLessThan(s.right.hand.x);
  expect(s.left.hand.y).toBeGreaterThan(s.neck.y);
});

test('los pies: siempre alguno en el suelo salvo al saltar, sin hundirse, patinar ni cruzarse, y las piernas no se estiran', () => {
  const long = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const bone = (1.72 / 8) * 100;
  for (const [move, { beats }] of Object.entries(MOVES)) {
    let before: ReturnType<typeof skeleton> | undefined;
    for (let k = 0; k <= 60; k++) {
      const s = skeleton(poseAt(move, (beats * k) / 60), 100);
      for (const side of ['left', 'right'] as const) {
        const { hip, knee, foot } = s[side];
        expect(foot.y, move).toBeLessThanOrEqual(0);
        for (const part of [long(hip, knee), long(knee, foot)]) expect(part, move).toBeLessThanOrEqual(bone + 0.01);
        // Girando, los pies dan la vuelta con el cuerpo.
        if (before && move !== 'spin' && foot.y > -0.3 && before[side].foot.y > -0.3) expect(Math.abs(foot.x - before[side].foot.x), move).toBeLessThan(0.7);
      }
      if (move !== 'jump') expect(Math.max(s.left.foot.y, s.right.foot.y), move).toBeGreaterThan(-0.5);
      if (move !== 'spin') expect(s.right.foot.x - s.left.foot.x, move).toBeGreaterThan(10);
      before = s;
    }
  }
});
