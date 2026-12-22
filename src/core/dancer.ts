/**
 * El bailarín: un muñeco de frente, con su esqueleto. Cada paso son unas posturas que se repiten al compás mientras
 * dura su nota; las notas de sitio lo llevan deslizándose a la izquierda, al centro o a la derecha. Puro: la postura
 * sale del tiempo, sin guardar nada entre fotogramas.
 */
import type { SceneChange } from './visual.ts';

/**
 * Una postura. Los ángulos, en radianes desde abajo y hacia fuera del cuerpo (arriba es π); el antebrazo y la
 * espinilla, respecto al brazo y al muslo. Las distancias, en alturas del muñeco.
 */
export interface Pose {
  /** Lo que baja la cadera (sube si es negativo). */
  y: number;
  /** Lo que se aparta de su sitio, de lado. */
  x: number;
  /** Inclinación del cuerpo, a la derecha si es positiva. */
  lean: number;
  head: number;
  leftArm: number;
  leftElbow: number;
  rightArm: number;
  rightElbow: number;
  leftLeg: number;
  leftKnee: number;
  rightLeg: number;
  rightKnee: number;
  /** De frente 1, de espaldas −1: para girar. */
  turn: number;
}

const REST: Pose = {
  y: 0, x: 0, lean: 0, head: 0, leftArm: 0.18, leftElbow: 0.1, rightArm: 0.18, rightElbow: 0.1,
  leftLeg: 0.08, leftKnee: 0, rightLeg: 0.08, rightKnee: 0, turn: 1,
};

export interface Move {
  /** Lo que dura una vuelta del paso, en tiempos. */
  beats: number;
  /** Las posturas, repartidas por igual en la vuelta. */
  keys: Partial<Pose>[];
  /** De golpe, sin pasar suave de una a otra: el robot. */
  snap?: boolean;
}

const mirror = (p: Partial<Pose>): Partial<Pose> => ({
  ...p, lean: p.lean === undefined ? undefined : -p.lean, x: p.x === undefined ? undefined : -p.x, head: p.head === undefined ? undefined : -p.head,
  leftArm: p.rightArm, leftElbow: p.rightElbow, rightArm: p.leftArm, rightElbow: p.leftElbow,
  leftLeg: p.rightLeg, leftKnee: p.rightKnee, rightLeg: p.leftLeg, rightKnee: p.leftKnee,
});
const squat = { y: 0.05, leftLeg: 0.32, leftKnee: -0.5, rightLeg: 0.32, rightKnee: -0.5 };

/** Los pasos, de muchos estilos. Se guardan por el lugar de su acción en `VISUALS.dancer`. */
export const MOVES: Record<string, Move> = {
  groove: { beats: 1, keys: [{}, { ...squat, y: 0.03, leftArm: 0.35, rightArm: 0.35, leftElbow: 0.6, rightElbow: 0.6 }] },
  sway: { beats: 2, keys: [{ lean: -0.14, x: -0.02, leftArm: 0.5, rightArm: 0.12 }, mirror({ lean: -0.14, x: -0.02, leftArm: 0.5, rightArm: 0.12 })] },
  clap: { beats: 1, keys: [{ leftArm: 0.5, leftElbow: -2.3, rightArm: 0.5, rightElbow: -2.3 }, { leftArm: 0.95, leftElbow: -1.1, rightArm: 0.95, rightElbow: -1.1, y: 0.015 }] },
  armsUp: { beats: 1, keys: [{ leftArm: 2.6, leftElbow: 0.25, rightArm: 2.6, rightElbow: 0.25 }, { ...squat, leftArm: 2.95, leftElbow: 0, rightArm: 2.95, rightElbow: 0 }] },
  disco: {
    beats: 2,
    keys: [{ rightArm: 2.55, rightElbow: 0.1, leftArm: 0.35, leftElbow: 1.2, lean: 0.12, rightLeg: 0.3 }, { rightArm: 0.55, rightElbow: -0.3, leftArm: 0.35, leftElbow: 1.2, lean: -0.08, y: 0.02 }],
  },
  robot: {
    beats: 2, snap: true,
    keys: [
      { leftArm: 1.57, leftElbow: -1.57, rightArm: 0.15, rightElbow: 1.45, head: 0.25 },
      { leftArm: 1.57, leftElbow: 0, rightArm: 1.57, rightElbow: 1.57, head: 0 },
      { leftArm: 0.15, leftElbow: 1.45, rightArm: 1.57, rightElbow: -1.57, head: -0.25 },
      { leftArm: 1.57, leftElbow: 1.57, rightArm: 1.57, rightElbow: 0, head: 0 },
    ],
  },
  twist: { beats: 1, keys: [{ ...squat, lean: 0.2, x: 0.015, leftArm: 0.9, leftElbow: -1.1, rightArm: 0.9, rightElbow: 0.7 }, mirror({ ...squat, lean: 0.2, x: 0.015, leftArm: 0.9, leftElbow: -1.1, rightArm: 0.9, rightElbow: 0.7 })] },
  kick: { beats: 2, keys: [{ leftArm: 1.3, rightArm: 1.3 }, { rightLeg: 1.25, rightKnee: 0.15, leftArm: 1.3, rightArm: 1.3, y: 0.01 }, { leftArm: 1.3, rightArm: 1.3 }, { leftLeg: 1.25, leftKnee: 0.15, leftArm: 1.3, rightArm: 1.3, y: 0.01 }] },
  jump: { beats: 1, keys: [{ ...squat, y: 0.07, leftArm: 0.6, rightArm: 0.6 }, { y: -0.14, leftArm: 2.8, rightArm: 2.8, leftLeg: 0.25, rightLeg: 0.25 }] },
  spin: { beats: 2, keys: [{ turn: 1, leftArm: 1.5, rightArm: 1.5 }, { turn: -1, leftArm: 1.5, rightArm: 1.5, y: 0.02 }] },
  armWave: { beats: 1, keys: [{ leftArm: 1.5, leftElbow: 0.7, rightArm: 1.5, rightElbow: -0.7, head: -0.1 }, { leftArm: 1.5, leftElbow: -0.7, rightArm: 1.5, rightElbow: 0.7, head: 0.1 }] },
  march: { beats: 1, keys: [{ leftLeg: 0.45, leftKnee: -1.3, rightArm: 0.6, rightElbow: 1.2, y: 0.01 }, mirror({ leftLeg: 0.45, leftKnee: -1.3, rightArm: 0.6, rightElbow: 1.2, y: 0.01 })] },
  salsa: {
    beats: 2,
    keys: [{ x: -0.03, lean: 0.08, leftArm: 0.7, leftElbow: 1.1, rightArm: 0.5, rightElbow: 1.5, leftLeg: 0.25 }, {}, mirror({ x: -0.03, lean: 0.08, leftArm: 0.7, leftElbow: 1.1, rightArm: 0.5, rightElbow: 1.5, leftLeg: 0.25 }), {}],
  },
  shuffle: { beats: 1, keys: [{ leftLeg: 0.6, leftKnee: 0.25, y: 0.02, leftArm: 0.4, rightArm: 0.4 }, mirror({ leftLeg: 0.6, leftKnee: 0.25, y: 0.02, leftArm: 0.4, rightArm: 0.4 })] },
  headbang: { beats: 1, keys: [{ head: 0.45, lean: 0.12, y: 0.02, leftArm: 0.3, rightArm: 0.3 }, { head: -0.15, lean: 0 }] },
  bow: { beats: 4, keys: [{}, { y: 0.06, head: 0.55, leftArm: 0.05, rightArm: 1.4, rightElbow: 1.5, leftLeg: 0.2, rightLeg: 0.2 }, {}] },
};

const KEYS = Object.keys(REST) as (keyof Pose)[];
const ease = (t: number) => 0.5 - 0.5 * Math.cos(Math.PI * t);

/** La postura de ese paso, a `beats` tiempos de haber empezado. Un paso que no existe es estar quieto. */
export function poseAt(move: string, beats: number): Pose {
  const m = MOVES[move];
  if (!m) return { ...REST };
  const at = ((beats / m.beats) % 1 + 1) % 1 * m.keys.length;
  const i = Math.floor(at);
  const [a, b] = [m.keys[i], m.keys[(i + 1) % m.keys.length]];
  const t = m.snap ? (at - i < 0.85 ? 0 : 1) : ease(at - i);
  const pose = {} as Pose;
  for (const k of KEYS) {
    const [from, to] = [a[k] ?? REST[k], b[k] ?? REST[k]];
    pose[k] = from + (to - from) * t;
  }
  return pose;
}

/** Junta varias posturas: lo que cada una aparta de estar quieto se suma. */
export function blendPoses(poses: readonly { pose: Pose; weight: number }[]): Pose {
  const out = { ...REST };
  for (const { pose, weight } of poses) for (const k of KEYS) out[k] += (pose[k] - REST[k]) * weight;
  return out;
}

/** Dónde está, de −0,5 (izquierda) a 0,5 (derecha) del ancho, deslizándose de un sitio al nuevo. */
export function placeOf({ scene, from, blend }: SceneChange): number {
  const x = (n: number) => [0, -0.3, 0.3][n] ?? 0;
  return x(from) + (x(scene) - x(from)) * ease(blend);
}

export interface Point {
  x: number;
  y: number;
}
interface Limb {
  elbow: Point;
  hand: Point;
  knee: Point;
  foot: Point;
  shoulder: Point;
  hip: Point;
}

/** Las articulaciones de una postura, para un muñeco de `height` de alto con los pies en 0 y el centro en x = 0. */
export function skeleton(p: Pose, height: number): { head: Point; neck: Point; hip: Point; left: Limb; right: Limb } {
  const u = height / 8;
  const legs = 3.4 * u;
  const hip = { x: p.x * height, y: -legs + p.y * height };
  // El cuerpo se inclina desde la cadera.
  const up = (from: Point, angle: number, length: number) => ({ x: from.x + Math.sin(angle) * length, y: from.y - Math.cos(angle) * length });
  const neck = up(hip, p.lean, 2.7 * u);
  const head = up(neck, p.lean + p.head, 0.85 * u);
  const side = (sign: number, arm: number, elbow: number, leg: number, knee: number): Limb => {
    const across = { x: Math.cos(p.lean) * sign * p.turn, y: Math.sin(p.lean) * sign * p.turn };
    const shoulder = { x: neck.x + across.x * 0.85 * u + Math.sin(p.lean) * 0.25 * u, y: neck.y + across.y * 0.85 * u + Math.cos(p.lean) * 0.25 * u };
    const hipJoint = { x: hip.x + across.x * 0.5 * u, y: hip.y + across.y * 0.5 * u };
    // Desde abajo y hacia fuera: el lado izquierdo, hacia la izquierda.
    const limb = (from: Point, angle: number, length: number) => ({ x: from.x + Math.sin(angle) * length * sign * p.turn, y: from.y + Math.cos(angle) * length });
    const elbowAt = limb(shoulder, arm + p.lean * sign * p.turn, 1.35 * u);
    const kneeAt = limb(hipJoint, leg, 1.7 * u);
    return {
      shoulder, hip: hipJoint, elbow: elbowAt, hand: limb(elbowAt, arm + elbow + p.lean * sign * p.turn, 1.2 * u),
      knee: kneeAt, foot: limb(kneeAt, leg + knee, 1.7 * u),
    };
  };
  return {
    head, neck, hip,
    left: side(-1, p.leftArm, p.leftElbow, p.leftLeg, p.leftKnee),
    right: side(1, p.rightArm, p.rightElbow, p.rightLeg, p.rightKnee),
  };
}
