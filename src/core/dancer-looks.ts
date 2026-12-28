/**
 * Los personajes del bailarín: el mismo esqueleto, vestido de otra manera. Como el resto del vídeo, sin guardar nada
 * entre fotogramas: lo que se mueve solo (el pelo, la falda, las luces) sale del tiempo y de la postura.
 */
import type { Point, Pose, skeleton } from './dancer.ts';
import type { Canvas2D } from './visual-draw.ts';

/** Se guardan por su lugar: solo se añaden al final. */
export const LOOKS = ['mannequin', 'anime', 'flamenco', 'disco', 'hiphop', 'ballet', 'robot', 'rocker'] as const;
export type Look = (typeof LOOKS)[number];

type Body = ReturnType<typeof skeleton>;
type Limb = Body['left'];

export interface Figure {
  g: Canvas2D;
  body: Body;
  pose: Pose;
  /** Un octavo de lo que mide. */
  u: number;
  /** El color elegido, de 0 a 1: el de cada personaje gira con él (con el de fábrica, sus colores de siempre). */
  hue: number;
  time: number;
}

/** El tono del ajuste, girado desde el de fábrica del bailarín. */
const tint = (f: Figure, base: number) => (((base + f.hue - 0.55) % 1) + 1) % 1;
const hsl = (hue: number, sat: number, light: number, alpha = 1) => `hsla(${Math.round(hue * 360)}, ${sat}%, ${light}%, ${alpha})`;

function line(g: Canvas2D, style: string, width: number, ...points: Point[]): void {
  g.strokeStyle = style;
  g.lineWidth = width;
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.stroke();
}

function shape(g: Canvas2D, style: string, points: Point[]): void {
  g.fillStyle = style;
  g.beginPath();
  points.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.closePath();
  g.fill();
}

function dot(g: Canvas2D, style: string, at: Point, radius: number, squash = 1, angle = 0): void {
  g.fillStyle = style;
  g.beginPath();
  g.ellipse(at.x, at.y, radius, radius * squash, angle, 0, Math.PI * 2);
  g.fill();
}

const mix = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });

/** De espaldas, el lado derecho queda detrás. */
const sides = (f: Figure): [Limb, Limb] => (f.pose.turn >= 0 ? [f.body.left, f.body.right] : [f.body.right, f.body.left]);

/** La cabeza: hacia dónde mira y un punto en ella, con x a su derecha e y hacia arriba, en radios. */
function head(f: Figure, scale = 1) {
  const { body, pose, u } = f;
  const r = u * 0.62 * scale;
  const angle = pose.lean + pose.head;
  // Más grande, se aleja del cuello para no tragárselo.
  const center = mix(body.neck, body.head, 1 + (scale - 1) * 0.75);
  const at = (dx: number, dy: number): Point => ({
    x: center.x + (Math.cos(angle) * dx + Math.sin(angle) * dy) * r,
    y: center.y + (Math.sin(angle) * dx - Math.cos(angle) * dy) * r,
  });
  return { r, angle, center, at, front: pose.turn > 0.3, side: Math.sign(pose.turn) || 1, turn: pose.turn };
}

/** Donde va el zapato: la punta, un poco hacia fuera. */
const toe = (f: Figure, side: Limb, out: number): Point => ({ x: side.foot.x + (side === f.body.left ? -1 : 1) * f.pose.turn * out * f.u, y: side.foot.y });

interface Clothes {
  skin: string;
  /** Muslo, espinilla y calzado; sin calzado, el pie es la espinilla. */
  legs: [thigh: string, shin: string];
  shoes?: string;
  torso: string;
  /** Hombro y antebrazo. */
  arms: [upper: string, lower: string];
  leg: number;
  arm: number;
  waist: number;
  chest: number;
  headScale?: number;
}

/** El cuerpo entero, de la pierna de atrás a la cabeza. Lo de atrás, más oscuro. */
function figure(f: Figure, c: Clothes, extra: { beforeHead?: () => void; legs?: boolean } = {}): void {
  const { g, body, u } = f;
  const [back, front] = sides(f);
  const dim = (side: Limb) => (side === back ? 'brightness(0.78)' : 'none');
  const limb = (side: Limb, draw: () => void) => {
    if ('filter' in g) g.filter = dim(side);
    draw();
    if ('filter' in g) g.filter = 'none';
  };
  if (extra.legs !== false) {
    for (const side of [back, front]) {
      limb(side, () => {
        line(g, c.legs[0], u * c.leg, side.hip, side.knee);
        line(g, c.legs[1], u * c.leg * 0.9, side.knee, side.foot);
        if (c.shoes) dot(g, c.shoes, toe(f, side, 0.16), u * 0.42, 0.55);
      });
    }
  }
  line(g, c.torso, u * c.waist, body.left.hip, body.right.hip);
  line(g, c.torso, u * c.chest * 1.6, mix(body.hip, body.neck, 0.12), mix(body.hip, body.neck, 0.88));
  line(g, c.torso, u * c.chest, body.left.shoulder, body.right.shoulder);
  for (const side of [back, front]) {
    limb(side, () => {
      line(g, c.arms[0], u * c.arm, side.shoulder, side.elbow);
      line(g, c.arms[1], u * c.arm * 0.85, side.elbow, side.hand);
      dot(g, c.skin, side.hand, u * c.arm * 0.55);
    });
  }
  line(g, c.skin, u * 0.32, f.body.neck, mix(f.body.neck, f.body.head, 0.5));
  extra.beforeHead?.();
  const h = head(f, c.headScale);
  dot(g, c.skin, h.center, h.r);
}

/** Ojos sencillos, de frente. */
function eyes(f: Figure, h: ReturnType<typeof head>, size: number, iris?: string): void {
  if (!h.front) return;
  for (const side of [-1, 1]) {
    const at = h.at(side * 0.38 * h.turn, 0.05);
    if (iris) {
      dot(f.g, '#fff', at, h.r * size * 0.8 * h.turn, 1.25, h.angle);
      dot(f.g, iris, h.at(side * 0.38 * h.turn, 0.0), h.r * size * 0.55 * h.turn, 1.3, h.angle);
      dot(f.g, '#fff', h.at(side * 0.38 * h.turn + 0.06, 0.12), h.r * size * 0.18);
    } else {
      dot(f.g, '#1a1a1a', at, h.r * size * 0.35);
    }
  }
}

function mannequin(f: Figure): void {
  const c = (light: number) => hsl(f.hue, 85, light);
  const { g, body, u } = f;
  const [back, front] = sides(f);
  for (const side of [back, front]) line(g, c(side === back ? 42 : 52), u * 0.62, side.hip, side.knee, side.foot);
  line(g, c(50), u * 1.15, body.hip, body.neck);
  line(g, c(50), u * 0.95, body.left.hip, body.right.hip);
  line(g, c(50), u * 0.7, body.left.shoulder, body.right.shoulder);
  for (const side of [back, front]) line(g, c(side === back ? 48 : 62), u * 0.5, side.shoulder, side.elbow, side.hand);
  dot(g, c(72), body.head, u * 0.62);
}

function anime(f: Figure): void {
  const jacket = hsl(tint(f, 0.6), 55, 38);
  const hair = hsl(tint(f, 0.92), 80, 62);
  const skin = '#ffe0cc';
  figure(f, {
    skin, legs: ['#2a2f4a', skin], shoes: '#3a2418', torso: jacket, arms: [jacket, jacket], leg: 0.5, arm: 0.45, waist: 0.9, chest: 0.65,
    headScale: 1.45,
  }, {
    beforeHead() {
      // La falda de tablas y el lazo.
      const { g, body, u } = f;
      const hem = mix(body.left.knee, body.right.knee, 0.5);
      const swing = Math.sin(f.time * 5) * 0.08 * u;
      shape(g, '#2a2f4a', [
        { x: Math.min(body.left.hip.x, body.right.hip.x) - u * 0.25, y: body.hip.y - u * 0.1 }, { x: Math.max(body.left.hip.x, body.right.hip.x) + u * 0.25, y: body.hip.y - u * 0.1 },
        { x: hem.x + u * 1.15 + swing, y: hem.y - u * 0.55 }, { x: hem.x - u * 1.15 + swing, y: hem.y - u * 0.55 },
      ]);
      if (f.pose.turn <= 0) return;
      const knot = mix(body.neck, body.hip, 0.12);
      shape(g, '#e23b4a', [knot, { x: knot.x - u * 0.3, y: knot.y + u * 0.55 }, { x: knot.x + u * 0.3, y: knot.y + u * 0.55 }]);
    },
  });
  const h = head(f, 1.45);
  const { g } = f;
  // El pelo: un casco con puntas, que se mecen un poco.
  dot(g, hair, h.at(0, 0.18), h.r * 1.08, 0.95, h.angle);
  const sway = Math.sin(f.time * 3) * 0.08;
  for (let k = 0; k <= 6; k++) {
    const a = Math.PI * (0.15 + (k / 6) * 0.7);
    const base = (w: number) => h.at(Math.cos(a + w) * 1.0, Math.sin(a + w) * 1.0);
    const tip = h.at(Math.cos(a) * 1.55 + sway, Math.sin(a) * 1.5);
    shape(g, hair, [base(-0.28), tip, base(0.28)]);
  }
  if (h.front) {
    // El flequillo deja la cara al aire; los mechones de los lados caen.
    dot(g, skin, h.at(0, -0.22), h.r * 0.78, 0.82, h.angle);
    for (const s of [-1, 1]) shape(g, hair, [h.at(s * 0.9, 0.5), h.at(s * 1.05, -0.9 + sway), h.at(s * 0.7, 0.1)]);
    eyes(f, h, 0.36, hsl(tint(f, 0.92), 70, 45));
    line(g, '#c0505a', h.r * 0.06, h.at(-0.08, -0.55), h.at(0.08, -0.55));
  }
}

function flamenco(f: Figure): void {
  const { g, body, u } = f;
  const red = hsl(tint(f, 0.99), 80, 46);
  const skin = '#f0c39e';
  const [back, front] = sides(f);
  // Las piernas asoman por abajo: medias y zapatos de tacón.
  for (const side of [back, front]) {
    line(g, '#3b2622', u * 0.42, side.knee, side.foot);
    dot(g, '#111', side.foot, u * 0.36, 0.5);
  }
  // La falda de volantes: tres pisos que se abren con las piernas y vuelan con el giro.
  const top = { x: body.hip.x, y: body.hip.y - u * 0.2 };
  const feet = mix(body.left.foot, body.right.foot, 0.5);
  const open = Math.abs(body.left.foot.x - body.right.foot.x) / 2;
  const fly = Math.sin(f.time * 4 + body.hip.x / u) * 0.25 + (1 - Math.abs(f.pose.turn)) * 1.2;
  const bottom = feet.y - u * 0.55;
  for (let tier = 0; tier < 3; tier++) {
    const y0 = top.y + (bottom - top.y) * (tier / 3);
    const y1 = top.y + (bottom - top.y) * ((tier + 1) / 3) + u * 0.15;
    const w0 = u * (0.75 + tier * 0.55) + open * tier * 0.3;
    const w1 = u * (1.25 + tier * 0.6 + fly * (tier + 1) * 0.3) + open * (tier + 1) * 0.3;
    const cx0 = mix(top, feet, tier / 3).x;
    const cx1 = mix(top, feet, (tier + 1) / 3).x + Math.sin(f.time * 4) * u * 0.1 * tier;
    shape(g, tier % 2 ? red : hsl(tint(f, 0.99), 80, 40), [{ x: cx0 - w0, y: y0 }, { x: cx0 + w0, y: y0 }, { x: cx1 + w1, y: y1 }, { x: cx1 - w1, y: y1 }]);
    // El borde ondulado y sus lunares.
    const waves = 5 + tier * 2;
    for (let k = 0; k < waves; k++) {
      const x = cx1 - w1 + ((k + 0.5) / waves) * w1 * 2;
      dot(g, red, { x, y: y1 }, (w1 * 2) / waves / 2, 0.6);
      dot(g, '#fff4e8', { x: x + u * 0.1, y: (y0 + y1) / 2 + ((k % 2) - 0.5) * u * 0.3 }, u * 0.08);
    }
  }
  figure(f, {
    skin, legs: [red, red], torso: red, arms: [red, skin], leg: 0, arm: 0.4, waist: 0.75, chest: 0.6,
  }, {
    legs: false,
    beforeHead() {
      // El volante de las mangas, en los codos.
      for (const side of sides(f)) dot(g, red, side.elbow, u * 0.32, 0.7);
    },
  });
  const h = head(f);
  // El moño, la flor y los pendientes.
  dot(g, '#1b1311', h.at(0, 0.25), h.r * 1.02, 0.9, h.angle);
  dot(g, '#1b1311', h.at(-0.75 * h.side, 0.55), h.r * 0.48);
  if (h.front) {
    dot(g, skin, h.at(0, -0.2), h.r * 0.8, 0.85, h.angle);
    eyes(f, h, 0.5);
    line(g, '#b02030', h.r * 0.12, h.at(-0.15, -0.55), h.at(0.15, -0.55));
    for (const s of [-1, 1]) dot(g, '#e8c25a', h.at(s * 0.98, -0.45), h.r * 0.12);
  }
  const flower = h.at(0.75 * h.side, 0.7);
  for (let k = 0; k < 5; k++) dot(g, '#ff3048', { x: flower.x + Math.cos(k * 1.26) * h.r * 0.2, y: flower.y + Math.sin(k * 1.26) * h.r * 0.2 }, h.r * 0.17);
  dot(g, '#ffd040', flower, h.r * 0.1);
  // Las castañuelas.
  for (const side of sides(f)) dot(g, '#5a3218', side.hand, u * 0.2);
}

function disco(f: Figure): void {
  const { g, u } = f;
  const shirt = hsl(tint(f, 0.8), 70, 55);
  const skin = '#8d5a3b';
  const h0 = head(f);
  // El afro, detrás de la cabeza.
  dot(g, '#24150c', h0.at(0, 0.35), h0.r * 1.65, 0.95, h0.angle);
  figure(f, {
    skin, legs: ['#f4f0e6', '#f4f0e6'], shoes: '#c9a227', torso: shirt, arms: [shirt, shirt], leg: 0.58, arm: 0.48, waist: 0.95, chest: 0.68,
  }, {
    beforeHead() {
      // Pantalones de campana y cuello de pico.
      for (const side of sides(f)) {
        const along = { x: side.foot.x - side.knee.x, y: side.foot.y - side.knee.y };
        const len = Math.hypot(along.x, along.y) || 1;
        const across = { x: (-along.y / len) * u, y: (along.x / len) * u };
        const mid = mix(side.knee, side.foot, 0.4);
        shape(g, '#f4f0e6', [
          { x: mid.x - across.x * 0.28, y: mid.y - across.y * 0.28 }, { x: mid.x + across.x * 0.28, y: mid.y + across.y * 0.28 },
          { x: side.foot.x + across.x * 0.6, y: side.foot.y + across.y * 0.6 }, { x: side.foot.x - across.x * 0.6, y: side.foot.y - across.y * 0.6 },
        ]);
      }
      if (f.pose.turn <= 0) return;
      const n = f.body.neck;
      for (const s of [-1, 1]) shape(g, '#fff', [n, { x: n.x + s * u * 0.75, y: n.y + u * 0.15 }, { x: n.x + s * u * 0.2, y: n.y + u * 0.7 }]);
      // Lentejuelas que brillan por turnos.
      for (let k = 0; k < 6; k++) {
        const at = mix(f.body.hip, f.body.neck, 0.2 + (k % 3) * 0.25);
        const on = Math.sin(f.time * 6 + k * 2.1) > 0.4;
        if (on) dot(g, '#fff8d0', { x: at.x + (k < 3 ? -1 : 1) * u * 0.35, y: at.y }, u * 0.09);
      }
    },
  });
  const h = head(f);
  dot(g, '#24150c', h.at(0, 0.62), h.r * 1.25, 0.6, h.angle);
  if (h.front) {
    // Gafas de colores.
    for (const s of [-1, 1]) dot(g, hsl(tint(f, 0.12), 90, 55, 0.9), h.at(s * 0.38 * h.turn, 0.05), h.r * 0.3);
    line(g, '#24150c', h.r * 0.08, h.at(-0.6, -0.5), h.at(0, -0.6), h.at(0.6, -0.5));
  }
}

function hiphop(f: Figure): void {
  const { g, u } = f;
  const hoodie = hsl(tint(f, 0.3), 60, 42);
  const skin = '#b07850';
  figure(f, {
    skin, legs: ['#33558a', '#33558a'], torso: hoodie, arms: [hoodie, hoodie], leg: 0.72, arm: 0.62, waist: 1.05, chest: 0.85,
  }, {
    beforeHead() {
      // El pantalón, ancho, cae arrugado sobre unas zapatillas de suela gorda.
      for (const side of sides(f)) {
        const at = toe(f, side, 0.18);
        const cuff = mix(side.knee, side.foot, 0.6);
        line(g, '#d23c3c', u * 0.42, { x: at.x - u * 0.24, y: at.y - u * 0.12 }, { x: at.x + u * 0.24, y: at.y - u * 0.12 });
        line(g, '#f2f2f2', u * 0.16, { x: at.x - u * 0.36, y: at.y + u * 0.08 }, { x: at.x + u * 0.36, y: at.y + u * 0.08 });
        line(g, side === sides(f)[0] ? '#28446c' : '#33558a', u * 0.8, mix(side.knee, side.foot, 0.4), cuff);
        line(g, '#26406a', u * 0.07, { x: cuff.x - u * 0.3, y: cuff.y + u * 0.05 }, { x: cuff.x + u * 0.3, y: cuff.y + u * 0.12 });
      }
      // La capucha a la espalda y la cadena.
      const n = f.body.neck;
      dot(g, hoodie, { x: n.x, y: n.y - u * 0.05 }, u * 0.62, 0.55);
      if (f.pose.turn <= 0) return;
      const chest = mix(f.body.neck, f.body.hip, 0.3);
      g.strokeStyle = '#e8c040';
      g.lineWidth = u * 0.1;
      g.beginPath();
      g.arc(chest.x, chest.y - u * 0.5, u * 0.55, Math.PI * 0.2, Math.PI * 0.8);
      g.stroke();
      dot(g, '#e8c040', { x: chest.x, y: chest.y + u * 0.08 }, u * 0.15);
    },
  });
  const h = head(f);
  // La gorra, con la visera hacia atrás.
  g.fillStyle = hsl(tint(f, 0.0), 75, 45);
  g.beginPath();
  g.ellipse(h.at(0, 0.15).x, h.at(0, 0.15).y, h.r * 1.05, h.r * 0.95, h.angle, Math.PI, Math.PI * 2);
  g.fill();
  shape(g, hsl(tint(f, 0.0), 75, 35), [h.at(-0.4 * h.side, 0.25), h.at(-1.6 * h.side, 0.12), h.at(-1.5 * h.side, 0.32), h.at(-0.3 * h.side, 0.42)]);
  eyes(f, h, 0.45);
}

function ballet(f: Figure): void {
  const { g, body, u } = f;
  const pink = hsl(tint(f, 0.93), 70, 78);
  const skin = '#f6d3bd';
  figure(f, {
    skin, legs: [pink, pink], shoes: hsl(tint(f, 0.93), 60, 70), torso: pink, arms: [skin, skin], leg: 0.42, arm: 0.32, waist: 0.65, chest: 0.5,
  }, {
    beforeHead() {
      // El tutú: platos de tul que siguen la cadera.
      const at = { x: body.hip.x, y: body.hip.y - u * 0.05 };
      const tilt = f.pose.lean * 0.5;
      const flutter = 1 + Math.sin(f.time * 7) * 0.03;
      dot(g, hsl(tint(f, 0.93), 70, 88, 0.85), at, u * 2.1 * flutter, 0.22, tilt);
      dot(g, hsl(tint(f, 0.93), 70, 82, 0.9), { x: at.x, y: at.y - u * 0.12 }, u * 1.7 * flutter, 0.2, tilt);
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        dot(g, hsl(tint(f, 0.93), 70, 90, 0.8), { x: at.x + Math.cos(a) * u * 2.05 * flutter, y: at.y + Math.sin(a) * u * 0.42 }, u * 0.16);
      }
    },
  });
  const h = head(f);
  // El moño alto.
  dot(g, '#5a3a22', h.at(0, 0.3), h.r * 1.0, 0.85, h.angle);
  dot(g, '#5a3a22', h.at(0, 1.15), h.r * 0.42);
  if (h.front) {
    dot(g, skin, h.at(0, -0.22), h.r * 0.82, 0.85, h.angle);
    eyes(f, h, 0.45);
    for (const s of [-1, 1]) dot(g, '#f0a0a8', h.at(s * 0.5 * h.turn, -0.35), h.r * 0.13);
  }
}

function robot(f: Figure): void {
  const { g, body, u } = f;
  const metal = '#a8b0b8';
  const dark = '#68717a';
  const light = hsl(tint(f, 0.5), 95, 60);
  const [back, front] = sides(f);
  g.lineCap = 'butt';
  const joint = (at: Point, r: number) => dot(g, dark, at, r);
  for (const side of [back, front]) {
    line(g, side === back ? dark : metal, u * 0.55, side.hip, side.knee);
    line(g, side === back ? dark : metal, u * 0.5, side.knee, side.foot);
    joint(side.knee, u * 0.3);
    shape(g, dark, [
      { x: side.foot.x - u * 0.45, y: side.foot.y + u * 0.15 }, { x: side.foot.x + u * 0.45, y: side.foot.y + u * 0.15 },
      { x: side.foot.x + u * 0.35, y: side.foot.y - u * 0.25 }, { x: side.foot.x - u * 0.35, y: side.foot.y - u * 0.25 },
    ]);
  }
  // El tronco, una caja con su panel.
  line(g, metal, u * 1.7, mix(body.hip, body.neck, 0.05), mix(body.hip, body.neck, 0.95));
  const panel = mix(body.hip, body.neck, 0.55);
  for (let k = 0; k < 3; k++) {
    const on = Math.floor(f.time * 4 + k) % 3 === 0;
    dot(g, on ? light : dark, { x: panel.x + (k - 1) * u * 0.35, y: panel.y }, u * 0.12);
  }
  for (const side of [back, front]) {
    line(g, side === back ? dark : metal, u * 0.42, side.shoulder, side.elbow);
    line(g, side === back ? dark : metal, u * 0.38, side.elbow, side.hand);
    joint(side.shoulder, u * 0.32);
    joint(side.elbow, u * 0.24);
    // Pinzas.
    line(g, dark, u * 0.12, { x: side.hand.x - u * 0.18, y: side.hand.y }, { x: side.hand.x - u * 0.18, y: side.hand.y + u * 0.3 });
    line(g, dark, u * 0.12, { x: side.hand.x + u * 0.18, y: side.hand.y }, { x: side.hand.x + u * 0.18, y: side.hand.y + u * 0.3 });
  }
  g.lineCap = 'round';
  const h = head(f, 1.1);
  // La cabeza, cuadrada, con su visor y la antena que parpadea.
  shape(g, metal, [h.at(-0.95, 0.85), h.at(0.95, 0.85), h.at(0.95, -0.85), h.at(-0.95, -0.85)]);
  if (h.front) shape(g, light, [h.at(-0.7 * h.turn, 0.3), h.at(0.7 * h.turn, 0.3), h.at(0.7 * h.turn, -0.1), h.at(-0.7 * h.turn, -0.1)]);
  line(g, dark, h.r * 0.12, h.at(0, 0.85), h.at(0, 1.4));
  dot(g, Math.sin(f.time * 5) > 0 ? '#ff4040' : '#601010', h.at(0, 1.45), h.r * 0.18);
}

function rocker(f: Figure): void {
  const { g, u } = f;
  const jacket = '#3b3b46';
  const hair = '#d9b25e';
  const skin = '#f0c8a8';
  const h0 = head(f);
  // La melena, detrás: cae desde la cabeza y se lleva el golpe de cabeza.
  const swing = Math.sin(h0.angle) * 1.2 + Math.sin(f.time * 2.5) * 0.1;
  shape(g, hair, [h0.at(-1.05, 0.4), h0.at(1.05, 0.4), h0.at(1.55 + swing, -2.6), h0.at(-1.55 + swing, -2.6)]);
  figure(f, {
    skin, legs: ['#2a3a5c', '#2a3a5c'], shoes: '#111', torso: jacket, arms: [jacket, jacket], leg: 0.55, arm: 0.5, waist: 0.95, chest: 0.72,
  }, {
    beforeHead() {
      // La camiseta de color asoma por la chaqueta abierta; tachuelas en los hombros.
      line(g, hsl(tint(f, 0.02), 75, 50), u * 0.5, mix(f.body.hip, f.body.neck, 0.15), mix(f.body.hip, f.body.neck, 0.85));
      for (const side of sides(f)) dot(g, '#dcdcdc', side.shoulder, u * 0.12);
    },
  });
  const h = head(f);
  // El flequillo largo y las gafas de sol.
  dot(g, hair, h.at(0, 0.35), h.r * 1.05, 0.8, h.angle);
  if (h.front) {
    for (const s of [-1, 1]) dot(g, '#0c0c0c', h.at(s * 0.38 * h.turn, 0.02), h.r * 0.3, 0.75);
    line(g, '#0c0c0c', h.r * 0.1, h.at(-0.4 * h.turn, 0.05), h.at(0.4 * h.turn, 0.05));
  }
}

export const LOOK_DRAWERS: Record<Look, (f: Figure) => void> = { mannequin, anime, flamenco, disco, hiphop, ballet, robot, rocker };
