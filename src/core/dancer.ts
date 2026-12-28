/**
 * El bailarín: un muñeco de frente, con su esqueleto. Cada paso son unas posturas que se repiten al compás mientras
 * dura su nota; las notas de sitio lo llevan deslizándose a la izquierda, al centro o a la derecha. Puro: la postura
 * sale del tiempo, sin guardar nada entre fotogramas.
 */
import type { SceneChange } from './visual.ts';

/**
 * Una postura. Los ángulos, en radianes desde abajo y hacia fuera del cuerpo (arriba es π); el antebrazo,
 * respecto al brazo. Las distancias, en alturas del muñeco. Las piernas no llevan ángulos: se dice dónde está cada pie
 * y la rodilla sale sola, así que un pie en el suelo ni patina ni se hunde.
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
  /** Lo que se aparta cada pie del centro (no de la cadera) y lo que se levanta del suelo. */
  leftFoot: number;
  leftLift: number;
  /** Hacia dónde se dobla la rodilla: 1 hacia fuera, 0 de frente (se ve recta) y −1 hacia dentro. */
  leftKnee: number;
  rightFoot: number;
  rightLift: number;
  rightKnee: number;
  /** De frente 1, de espaldas −1: para girar. */
  turn: number;
}

const REST: Pose = {
  y: 0, x: 0, lean: 0, head: 0, leftArm: 0.18, leftElbow: 0.1, rightArm: 0.18, rightElbow: 0.1,
  leftFoot: 0.1, leftLift: 0, leftKnee: 0.6, rightFoot: 0.1, rightLift: 0, rightKnee: 0.6, turn: 1,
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
  leftFoot: p.rightFoot, leftLift: p.rightLift, leftKnee: p.rightKnee, rightFoot: p.leftFoot, rightLift: p.leftLift, rightKnee: p.leftKnee,
});
/** Los pies más abiertos: va en todas las posturas de un paso, o patinarían de una a otra. */
const wide = { leftFoot: 0.14, rightFoot: 0.14 };
const pair = (p: Partial<Pose>) => [p, mirror(p)];
/** Lo mismo, pisando con los dos pies entre medias. */
const steps = (p: Partial<Pose>, between: Partial<Pose>) => [p, between, mirror(p), between];

/** Los pasos, de muchos estilos. Se guardan por el lugar de su acción en `VISUALS.dancer`. */
export const MOVES: Record<string, Move> = {
  groove: { beats: 1, keys: [{ y: 0.005 }, { y: 0.05, leftArm: 0.35, rightArm: 0.35, leftElbow: 0.6, rightElbow: 0.6 }] },
  // El peso de un pie al otro: el que queda libre levanta el talón.
  sway: { beats: 2, keys: pair({ ...wide, lean: -0.12, x: -0.05, y: 0.02, leftArm: 0.5, rightArm: 0.12, rightLift: 0.009, rightKnee: 0.2 }) },
  clap: { beats: 1, keys: [{ leftArm: 0.5, leftElbow: -2.3, rightArm: 0.5, rightElbow: -2.3, y: 0.03 }, { leftArm: 0.95, leftElbow: -1.1, rightArm: 0.95, rightElbow: -1.1, y: 0.005 }] },
  armsUp: { beats: 1, keys: [{ ...wide, leftArm: 2.6, leftElbow: 0.25, rightArm: 2.6, rightElbow: 0.25, y: 0.05 }, { ...wide, leftArm: 2.95, leftElbow: 0, rightArm: 2.95, rightElbow: 0 }] },
  disco: {
    beats: 2,
    keys: [
      { leftFoot: 0.12, rightFoot: 0.2, rightArm: 2.55, rightElbow: 0.1, leftArm: 0.35, leftElbow: 1.2, lean: 0.12, x: -0.03, y: 0.015 },
      { leftFoot: 0.12, rightFoot: 0.2, rightArm: 0.55, rightElbow: -0.3, leftArm: 0.35, leftElbow: 1.2, lean: -0.08, x: 0.04, y: 0.05, rightKnee: 0.9 },
    ],
  },
  robot: {
    beats: 2, snap: true,
    keys: [
      { leftArm: 1.57, leftElbow: -1.57, rightArm: 0.15, rightElbow: 1.45, head: 0.25, x: -0.02 },
      { leftArm: 1.57, leftElbow: 0, rightArm: 1.57, rightElbow: 1.57, head: 0, y: 0.035 },
      { leftArm: 0.15, leftElbow: 1.45, rightArm: 1.57, rightElbow: -1.57, head: -0.25, x: 0.02 },
      { leftArm: 1.57, leftElbow: 1.57, rightArm: 1.57, rightElbow: 0, head: 0, y: 0.035 },
    ],
  },
  // Las dos rodillas al mismo lado, y los hombros al otro.
  twist: { beats: 1, keys: pair({ lean: 0.14, x: -0.025, y: 0.055, leftKnee: 1, rightKnee: -0.8, leftArm: 0.9, leftElbow: -1.1, rightArm: 0.9, rightElbow: 0.7 }) },
  kick: {
    beats: 2,
    keys: [
      { leftArm: 1.1, rightArm: 1.1, y: 0.03 }, { x: -0.04, lean: -0.1, rightFoot: 0.38, rightLift: 0.2, rightKnee: 0.2, leftArm: 1.3, rightArm: 1.3, y: 0.01 },
      { leftArm: 1.1, rightArm: 1.1, y: 0.03 }, { x: 0.04, lean: 0.1, leftFoot: 0.38, leftLift: 0.2, leftKnee: 0.2, leftArm: 1.3, rightArm: 1.3, y: 0.01 },
    ],
  },
  jump: { beats: 1, keys: [{ y: 0.09, leftArm: 0.6, rightArm: 0.6 }, { y: -0.14, leftArm: 2.8, rightArm: 2.8, leftFoot: 0.13, rightFoot: 0.13, leftLift: 0.17, rightLift: 0.17 }] },
  spin: { beats: 2, keys: [{ turn: 1, leftArm: 1.5, rightArm: 1.5, y: 0.01 }, { turn: -1, leftArm: 1.5, rightArm: 1.5, y: 0.025 }] },
  armWave: { beats: 1, keys: [{ leftArm: 1.5, leftElbow: 0.7, rightArm: 1.5, rightElbow: -0.7, head: -0.1, x: -0.015 }, { leftArm: 1.5, leftElbow: -0.7, rightArm: 1.5, rightElbow: 0.7, head: 0.1, x: 0.015, y: 0.02 }] },
  // La rodilla sube hacia quien mira: de frente casi no se abre.
  march: { beats: 1, keys: steps({ leftFoot: 0.085, leftLift: 0.16, leftKnee: 0.35, x: 0.025, rightArm: 0.6, rightElbow: 1.2, y: 0.005 }, { y: 0.02, leftArm: 0.35, rightArm: 0.35, leftElbow: 0.6, rightElbow: 0.6 }) },
  // Un paso al lado y vuelta, primero con un pie y luego con el otro.
  salsa: {
    beats: 2,
    keys: [
      { leftFoot: 0.21, x: -0.04, lean: 0.08, y: 0.025, leftArm: 0.7, leftElbow: 1.1, rightArm: 0.5, rightElbow: 1.5 }, { leftFoot: 0.155, leftLift: 0.035, y: 0.02, leftArm: 0.6, leftElbow: 0.9, rightArm: 0.5, rightElbow: 1.2 },
      { y: 0.02, leftArm: 0.5, leftElbow: 0.9, rightArm: 0.5, rightElbow: 0.9 }, { rightFoot: 0.155, rightLift: 0.035, y: 0.02, leftArm: 0.5, leftElbow: 1.2, rightArm: 0.6, rightElbow: 0.9 },
      { rightFoot: 0.21, x: 0.04, lean: -0.08, y: 0.025, rightArm: 0.7, rightElbow: 1.1, leftArm: 0.5, leftElbow: 1.5 }, { rightFoot: 0.155, rightLift: 0.035, y: 0.02, leftArm: 0.5, leftElbow: 1.2, rightArm: 0.6, rightElbow: 0.9 },
      { y: 0.02, leftArm: 0.5, leftElbow: 0.9, rightArm: 0.5, rightElbow: 0.9 }, { leftFoot: 0.155, leftLift: 0.035, y: 0.02, leftArm: 0.6, leftElbow: 0.9, rightArm: 0.5, rightElbow: 1.2 },
    ],
  },
  // Un pie sale por el aire mientras el otro aguanta.
  shuffle: { beats: 1, keys: steps({ leftFoot: 0.25, leftLift: 0.06, leftKnee: 0.5, x: 0.03, lean: 0.06, y: 0.03, rightKnee: 0.9, leftArm: 0.6, leftElbow: 0.5, rightArm: 0.35, rightElbow: 0.9 }, { y: 0.015, leftArm: 0.45, rightArm: 0.45, leftElbow: 0.7, rightElbow: 0.7 }) },
  headbang: { beats: 1, keys: [{ ...wide, head: 0.45, lean: 0.12, y: 0.045, leftArm: 0.3, rightArm: 0.3 }, { ...wide, head: -0.15, lean: 0, y: 0.01 }] },
  bow: { beats: 4, keys: [{}, { y: 0.06, head: 0.55, leftArm: 0.05, rightArm: 1.4, rightElbow: 1.5 }, {}] },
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
  // El muslo y la espinilla miden lo mismo; la cadera baja lo que haga falta para llegar a los dos pies.
  const bone = 1.72 * u;
  const footOf = (sign: number, out: number, lift: number): Point => ({ x: sign * p.turn * out * height, y: -Math.max(0, lift) * height });
  const feet = [footOf(-1, p.leftFoot, p.leftLift), footOf(1, p.rightFoot, p.rightLift)];
  const across = { x: Math.cos(p.lean) * p.turn, y: Math.sin(p.lean) * p.turn };
  const joint = (sign: number): Point => ({ x: across.x * sign * 0.5 * u, y: across.y * sign * 0.5 * u });
  const highest = feet.map((foot, i) => {
    const at = joint(i * 2 - 1);
    const aside = Math.min(1.99 * bone, Math.abs(foot.x - p.x * height - at.x));
    return foot.y - at.y - Math.sqrt((1.99 * bone) ** 2 - aside ** 2);
  });
  const hip = { x: p.x * height, y: Math.max(-3.4 * u + p.y * height, ...highest) };
  // El cuerpo se inclina desde la cadera.
  const up = (from: Point, angle: number, length: number) => ({ x: from.x + Math.sin(angle) * length, y: from.y - Math.cos(angle) * length });
  const neck = up(hip, p.lean, 2.7 * u);
  const head = up(neck, p.lean + p.head, 0.85 * u);
  const side = (sign: number, arm: number, elbow: number, foot: Point, open: number): Limb => {
    const shoulder = { x: neck.x + across.x * sign * 0.85 * u + Math.sin(p.lean) * 0.25 * u, y: neck.y + across.y * sign * 0.85 * u + Math.cos(p.lean) * 0.25 * u };
    const hipJoint = { x: hip.x + joint(sign).x, y: hip.y + joint(sign).y };
    // Desde abajo y hacia fuera: el lado izquierdo, hacia la izquierda.
    const limb = (from: Point, angle: number, length: number) => ({ x: from.x + Math.sin(angle) * length * sign * p.turn, y: from.y + Math.cos(angle) * length });
    const elbowAt = limb(shoulder, arm + p.lean * sign * p.turn, 1.35 * u);
    // La rodilla, a medio camino y apartada lo que sobra de pierna; lo que no se abre se dobla hacia quien mira.
    const span = { x: foot.x - hipJoint.x, y: foot.y - hipJoint.y };
    const long = Math.hypot(span.x, span.y) || 1;
    const bend = Math.sqrt(Math.max(0, bone ** 2 - (long / 2) ** 2)) * Math.max(-1, Math.min(1, open)) * sign * p.turn;
    const kneeAt = { x: hipJoint.x + span.x / 2 + (span.y / long) * bend, y: hipJoint.y + span.y / 2 - (span.x / long) * bend };
    return {
      shoulder, hip: hipJoint, elbow: elbowAt, hand: limb(elbowAt, arm + elbow + p.lean * sign * p.turn, 1.2 * u),
      knee: kneeAt, foot,
    };
  };
  return {
    head, neck, hip,
    left: side(-1, p.leftArm, p.leftElbow, feet[0], p.leftKnee),
    right: side(1, p.rightArm, p.rightElbow, feet[1], p.rightKnee),
  };
}
