// Las imágenes del README, sacadas de la aplicación de verdad: `pnpm shots` (con `pnpm dev` en marcha), o `pnpm shots mixer karaoke`
// para unas pocas. Las quietas van en PNG y las que se mueven, en GIF, con el codificador de abajo.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const URL_APP = process.env.APP ?? 'http://localhost:5173';
const OUT = 'docs/img';
const wanted = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
// Con el acuerdo ya aceptado, como en los tests, pero en esta dirección.
const storageState = JSON.parse(readFileSync('tests/fixtures/accepted.json', 'utf8'));
for (const o of storageState.origins) o.origin = new URL(URL_APP).origin;

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });

/** Una pestaña con la aplicación recién abierta. */
async function app(width = 1280, height = 720, scale = 1.5) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: scale, storageState, locale: 'es-ES', hasTouch: width < 600,
  });
  const page = await context.newPage();
  await page.goto(URL_APP);
  await page.waitForFunction(() => document.querySelectorAll('.channel').length === 4);
  return page;
}
const dialog = (page, name) => page.getByRole('dialog', { name });
/** Abre una canción de fábrica desde el navegador de archivos, y lo cierra. */
async function demo(page, name) {
  const small = await page.locator('#tab-browser').isVisible();
  await page.locator(small ? '#tab-browser' : '#open-browser').click();
  const branch = page.getByRole('button', { name: 'Canciones de fábrica' });
  if ((await branch.getAttribute('aria-expanded')) !== 'true') await branch.click();
  await page.locator('.browser').getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.waitForFunction((n) => document.title.includes(n), name);
  if (!small) await page.locator('#open-browser').click();
}
const closeAll = (page) => page.evaluate(() => { for (const b of document.querySelectorAll('.window .window-title > .window-button:last-child')) b.click(); });
const channel = (page, name) => page.locator('.channel .name', { hasText: new RegExp(`^${name}$`) });
/** Va hasta el primer patrón que se llame así. */
async function pattern(page, name) {
  for (let i = 0; i < 80; i++) {
    if ((await page.locator('#pattern').textContent()).includes(name)) return;
    await page.locator('#pattern-next').click();
  }
  throw new Error(`No hay ningún patrón «${name}»`);
}
/** Espera a que los clips tengan su onda: se calculan aparte, poco a poco. */
async function waves(page) {
  for (let count = -1; ;) {
    await page.waitForTimeout(2500);
    const now = await page.locator('.clip .pattern-wave path').count();
    if (now > 0 && now === count) return;
    count = now;
  }
}
/** La interfaz sin el ratón encima ni la ayuda que deja. */
async function rest(page) {
  await page.mouse.move(1, page.viewportSize().height - 1);
  await page.evaluate(() => document.activeElement?.blur());
  await page.waitForTimeout(250);
}
async function png(target, name) {
  await rest(target.page?.() ?? target);
  await target.screenshot({ path: `${OUT}/${name}.png` });
}
/** La ventana de un canal de una canción, en esa pestaña. */
async function instrument(song, name, file, { tab } = {}) {
  const page = await app();
  await demo(page, song);
  await closeAll(page);
  await channel(page, name).click();
  const win = dialog(page, name);
  if (tab) await win.getByRole('tab').nth(tab).click();
  await png(win, file);
  await page.context().close();
}
/** Los efectos del Master de esa canción, cada uno en su archivo, mientras suena. */
async function masterEffects(song, files) {
  const page = await app();
  await demo(page, song);
  await closeAll(page);
  await page.locator('#open-mixer').click();
  await page.locator('.strip').first().locator('.strip-name').click();
  await page.keyboard.press('Space');
  await page.waitForTimeout(9000);
  for (const [name, file] of files) {
    await page.locator('.slot-name', { hasText: new RegExp(`^${name}$`) }).click();
    const win = dialog(page, name);
    await page.waitForTimeout(name === 'Analizador' ? 9000 : 700);
    await png(win, file);
    await win.getByRole('button', { name: 'Cerrar', exact: true }).click();
  }
  await page.context().close();
}

/** Un trozo de batería, para lo que necesita un archivo: bombo, caja y charles. */
function drumLoop() {
  const rate = 48000;
  const seconds = 2;
  const x = new Float32Array(rate * seconds);
  let seed = 1;
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) | 0) / 2 ** 31;
  const add = (at, last, f) => { for (let i = 0; i < last * rate; i++) if (at * rate + i < x.length) x[Math.round(at * rate) + i] += f(i / rate); };
  for (const t of [0, 0.75, 1.25]) add(t, 0.35, (s) => 0.8 * Math.sin(2 * Math.PI * (50 * s + 3.5 * (1 - Math.exp(-40 * s)))) * Math.exp(-9 * s));
  for (const t of [0.5, 1.5]) add(t, 0.25, (s) => 0.5 * noise() * Math.exp(-18 * s) + 0.3 * Math.sin(2 * Math.PI * 190 * s) * Math.exp(-25 * s));
  for (let k = 0; k < 8; k++) add(k * 0.25, 0.06, (s) => 0.2 * noise() * Math.exp(-70 * s));
  return wav(x, rate);
}
/** Cuatro notas cantadas con una voz sencilla, algo desafinadas. */
function sung() {
  const rate = 48000;
  const x = new Float32Array(rate * 3);
  [[59.6, 0.1, 0.7], [62.3, 0.8, 1.3], [64.2, 1.4, 2], [66.7, 2.1, 2.8]].forEach(([note, from, to]) => {
    let angle = 0;
    for (let i = from * rate; i < to * rate; i++) {
      const s = i / rate - from;
      angle += (2 * Math.PI * 440 * 2 ** ((note + 0.25 * Math.sin(35 * s) * Math.min(1, s * 3) - 69) / 12)) / rate;
      const fade = Math.min(1, s / 0.03, (to - from - s) / 0.05);
      for (let n = 1; n < 9; n++) x[Math.round(i)] += 0.16 * fade * Math.sin(n * angle) / n ** 1.2;
    }
  });
  return wav(x, rate);
}
function wav(x, rate) {
  const out = Buffer.alloc(44 + x.length * 2);
  out.write('RIFF', 0); out.writeUInt32LE(out.length - 8, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24); out.writeUInt32LE(rate * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => out.writeInt16LE(Math.round(32000 * Math.max(-1, Math.min(1, v))), 44 + 2 * i));
  return out;
}
async function load(page, name, buffer) {
  await page.locator('.channel .name').first().click({ button: 'right' });
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Cargar sample…' }).click();
  await (await chooser).setFiles({ name, mimeType: 'audio/wav', buffer });
  await page.locator('.channel .name', { hasText: name.replace('.wav', '') }).waitFor();
}

/**
 * Lo que pasa en un trozo de la página durante unos segundos, como GIF. Cada foto dura lo que tardó en llegar la siguiente: el
 * movimiento va a su velocidad.
 */
async function gif(page, target, name, { seconds = 6, width = 640, colors = 128 } = {}) {
  const box = await target.boundingBox();
  const frames = [];
  const start = Date.now();
  while (Date.now() - start < seconds * 1000) {
    const at = Date.now() - start;
    frames.push({ at, shot: (await page.screenshot({ clip: box, type: 'jpeg', quality: 92 })).toString('base64') });
    // Unas doce por segundo bastan.
    await page.waitForTimeout(Math.max(0, 80 - (Date.now() - start - at)));
  }
  const end = Date.now() - start;
  const helper = await page.context().newPage();
  const data = await helper.evaluate(encodeGif, { frames, end, width: Math.min(width, Math.round(box.width * 2)), colors });
  await helper.close();
  const bytes = Buffer.from(data, 'base64');
  writeFileSync(`${OUT}/${name}.gif`, bytes);
  console.log(`${name}.gif`, `${Math.round(bytes.length / 1024)} KB`, `${frames.length} fotos`);
}

/** En la página, que es quien sabe leer las fotos: una paleta común, solo lo que cambia de una a otra, y LZW. */
async function encodeGif({ frames, end, width, colors }) {
  const images = await Promise.all(frames.map(async ({ shot, image }) => image ?? createImageBitmap(await (await fetch(`data:image/jpeg;base64,${shot}`)).blob())));
  const height = Math.round((images[0].height / images[0].width) * width);
  const g = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  const pixels = images.map((image) => {
    g.drawImage(image, 0, 0, width, height);
    return g.getImageData(0, 0, width, height).data;
  });

  // La paleta, por cortes por la mediana sobre los colores de todas, a 5 bits por canal.
  const count = new Map();
  for (const p of pixels) for (let i = 0; i < p.length; i += 4 * 3) {
    const key = ((p[i] >> 3) << 10) | ((p[i + 1] >> 3) << 5) | (p[i + 2] >> 3);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  const part = (key, c) => (key >> (10 - 5 * c)) & 31;
  let boxes = [[...count]];
  const spread = (box) => {
    let best = [0, 0];
    for (let c = 0; c < 3; c++) {
      let [low, high] = [31, 0];
      for (const [key] of box) { low = Math.min(low, part(key, c)); high = Math.max(high, part(key, c)); }
      if (high - low > best[1]) best = [c, high - low];
    }
    return best;
  };
  while (boxes.length < colors) {
    const scored = boxes.map((box, i) => ({ i, s: spread(box), n: box.reduce((n, [, k]) => n + k, 0) })).filter((x) => x.s[1] > 0);
    if (!scored.length) break;
    const { i, s: [c] } = scored.reduce((a, b) => (b.s[1] * Math.sqrt(b.n) > a.s[1] * Math.sqrt(a.n) ? b : a));
    const box = boxes[i].sort((a, b) => part(a[0], c) - part(b[0], c));
    const half = box.reduce((n, [, k]) => n + k, 0) / 2;
    let at = 0;
    for (let sum = 0; at < box.length - 1 && sum < half; at++) sum += box[at][1];
    at = Math.max(1, at);
    boxes.splice(i, 1, box.slice(0, at), box.slice(at));
  }
  const palette = boxes.map((box) => {
    const n = box.reduce((sum, [, k]) => sum + k, 0);
    return [0, 1, 2].map((c) => Math.round(box.reduce((sum, [key, k]) => sum + (part(key, c) * 8 + 4) * k, 0) / n));
  });
  const CLEAR = palette.length;
  const bits = Math.max(2, Math.ceil(Math.log2(palette.length + 1)));
  const nearest = new Int16Array(32768).fill(-1);
  const find = (r, g, b) => {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (nearest[key] < 0) {
      let best = Infinity;
      palette.forEach(([x, y, z], i) => {
        const d = 3 * (x - r) ** 2 + 5 * (y - g) ** 2 + 2 * (z - b) ** 2;
        if (d < best) { best = d; nearest[key] = i; }
      });
    }
    return nearest[key];
  };

  const out = [];
  const word = (n) => out.push(n & 255, (n >> 8) & 255);
  for (const c of 'GIF89a') out.push(c.charCodeAt(0));
  word(width); word(height);
  out.push(0x80 | (bits - 1), 0, 0);
  for (let i = 0; i < 1 << bits; i++) out.push(...(palette[i] ?? [0, 0, 0]));
  out.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);

  function lzw(indices) {
    const bytes = [];
    let [buffer, held] = [0, 0];
    const start = 1 << bits;
    let size = bits + 1;
    let next = start + 2;
    let table = new Map();
    const emit = (code) => {
      buffer |= code << held;
      held += size;
      while (held >= 8) { bytes.push(buffer & 255); buffer >>>= 8; held -= 8; }
    };
    emit(start);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const key = prefix * 4096 + indices[i];
      const known = table.get(key);
      if (known !== undefined) { prefix = known; continue; }
      emit(prefix);
      if (next < 4096) {
        table.set(key, next++);
        if (next > 1 << size && size < 12) size++;
      } else {
        emit(start);
        table = new Map();
        size = bits + 1;
        next = start + 2;
      }
      prefix = indices[i];
    }
    emit(prefix);
    emit(start + 1);
    if (held > 0) bytes.push(buffer & 255);
    return bytes;
  }

  let shown;
  pixels.forEach((p, n) => {
    const now = new Uint8Array(width * height);
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let i = 0; i < now.length; i++) {
      // El ruido del JPEG no cuenta como cambio.
      const same = shown && Math.abs(p[i * 4] - shown.p[i * 4]) + Math.abs(p[i * 4 + 1] - shown.p[i * 4 + 1]) + Math.abs(p[i * 4 + 2] - shown.p[i * 4 + 2]) < 24;
      if (same) {
        now[i] = CLEAR;
        for (let c = 0; c < 3; c++) p[i * 4 + c] = shown.p[i * 4 + c];
        continue;
      }
      now[i] = find(p[i * 4], p[i * 4 + 1], p[i * 4 + 2]);
      const [x, y] = [i % width, Math.floor(i / width)];
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    shown = { p };
    if (right < 0) [left, top, right, bottom] = [0, 0, 0, 0];
    const delay = Math.max(2, Math.round(((frames[n + 1]?.at ?? end) - frames[n].at) / 10));
    out.push(0x21, 0xf9, 4, 0x05, delay & 255, delay >> 8, CLEAR, 0, 0x2c);
    word(left); word(top); word(right - left + 1); word(bottom - top + 1);
    out.push(0, bits);
    const cut = [];
    for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) cut.push(now[y * width + x]);
    const bytes = lzw(cut);
    for (let i = 0; i < bytes.length; i += 255) {
      const block = bytes.slice(i, i + 255);
      out.push(block.length, ...block);
    }
    out.push(0);
  });
  out.push(0x3b);
  let text = '';
  for (let i = 0; i < out.length; i += 8192) text += String.fromCharCode(...out.slice(i, i + 8192));
  return btoa(text);
}

/** El visor de una canción de vídeo, desde ese segundo. Se copia el lienzo desde dentro, que da para más fotos por segundo. */
async function viewer(song, file, from, seconds) {
  const page = await app(1280, 720, 1);
  await demo(page, song);
  await page.keyboard.press('Space');
  await page.waitForTimeout(from * 1000);
  const data = await page.evaluate(`(${async (encode, seconds, width) => {
    const canvas = document.querySelector('.video-view canvas');
    const frames = [];
    const start = performance.now();
    while (performance.now() - start < seconds * 1000) {
      await new Promise(requestAnimationFrame);
      const at = performance.now() - start;
      if (at < (frames.at(-1)?.at ?? -99) + 70) continue;
      frames.push({ at, image: await createImageBitmap(canvas, { resizeWidth: width, resizeHeight: Math.round((width * canvas.height) / canvas.width), resizeQuality: 'high' }) });
    }
    return encode({ frames, end: performance.now() - start, width, colors: 128 });
  }})(${encodeGif}, ${seconds}, 480)`);
  const bytes = Buffer.from(data, 'base64');
  writeFileSync(`${OUT}/${file}.gif`, bytes);
  console.log(`${file}.gif`, `${Math.round(bytes.length / 1024)} KB`);
  await page.context().close();
}

const SHOTS = {
  async escritorio() {
    const page = await app(1600, 900, 1.25);
    await page.locator('#open-browser').click();
    await page.getByRole('button', { name: 'Canciones de fábrica' }).click();
    await page.locator('.browser').getByRole('button', { name: /^Pista de baile/ }).click();
    await dialog(page, 'Vídeo').waitFor();
    // El vídeo a la derecha del rack y el playlist debajo, hasta los bordes.
    const drag = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 8 }); await page.mouse.up(); };
    const video = await dialog(page, 'Vídeo').boundingBox();
    await drag([video.x + 60, video.y + 14], [1595 - video.width + 60, 66 + 14]);
    const list = await dialog(page, 'Playlist').boundingBox();
    await drag([list.x + 250, list.y + 14], [252 + 250, 428 + 14]);
    await dialog(page, 'Playlist').evaluate((el) => {
      const inner = [...el.querySelectorAll('*')].find((e) => getComputedStyle(e).resize === 'both');
      const { left, top } = inner.getBoundingClientRect();
      Object.assign(inner.style, { width: `${innerWidth - left - 8}px`, height: `${innerHeight - top - 8}px` });
    });
    await waves(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(12000);
    await png(page, 'escritorio');
    await page.context().close();
  },
  async sonando() {
    const page = await app(1180, 700, 1);
    await demo(page, 'Neón');
    await waves(page);
    await page.keyboard.press('Space');
    await page.waitForTimeout(18000);
    await gif(page, page.locator('body'), 'sonando', { seconds: 5, width: 800, colors: 96 });
    await page.context().close();
  },
  async movil() {
    const rack = await app(390, 780, 2);
    for (const [row, steps] of [[0, 4, 8, 12, 14], [4, 12], [2, 6, 10, 14], [3, 9, 11]].entries()) {
      for (const i of steps) await rack.locator('.channel').nth(row).locator('.step').nth(i).click();
    }
    await png(rack, 'movil-rack');
    await rack.context().close();
    const page = await app(390, 780, 2);
    await demo(page, 'Neón');
    await page.locator('#tab-playlist').click();
    await dialog(page, 'Playlist').getByRole('button', { name: 'Reducir' }).click();
    await page.locator('#play').click();
    await page.waitForTimeout(12000);
    await png(page, 'movil-playlist');
    await page.locator('#play').click();
    await page.locator('#tab-rack').click();
    await pattern(page, 'Solo');
    await channel(page, 'Solo').evaluate((el) => el.closest('.channel').querySelector('.led.select, .select').click());
    await page.locator('#tab-roll').click();
    await png(page, 'movil-notas');
    await demo(page, 'Canta conmigo');
    await page.locator('#play').click();
    await page.waitForTimeout(11000);
    await png(page, 'movil-video');
    await page.context().close();
  },
  async 'piano-roll'() {
    const page = await app();
    await demo(page, 'Neón');
    await closeAll(page);
    await pattern(page, 'Solo');
    await channel(page, 'Solo').evaluate((el) => el.closest('.channel').querySelector('.select').click());
    await page.locator('#open-roll').click();
    await png(dialog(page, 'Piano roll'), 'piano-roll');
    await page.context().close();
  },
  async playlist() {
    const page = await app(1280, 560, 1.5);
    await demo(page, 'Neón');
    await waves(page);
    const win = dialog(page, 'Playlist');
    await win.getByRole('button', { name: 'Maximizar' }).click();
    await win.getByRole('button', { name: 'Reducir' }).click();
    // Con la canción sonando, se encienden los que suenan.
    await page.keyboard.press('Space');
    await page.waitForTimeout(19000);
    await png(win, 'playlist');
    await page.context().close();
  },
  async mixer() {
    const page = await app();
    await demo(page, 'Circuito');
    await closeAll(page);
    await page.locator('#open-mixer').click();
    await page.locator('.strip').first().locator('.strip-name').click();
    await page.keyboard.press('Space');
    await page.waitForTimeout(9000);
    await png(dialog(page, 'Mixer'), 'mixer');
    await page.locator('.strip').nth(1).locator('.strip-name').click();
    await page.locator('.slot-name', { hasText: 'Modulador' }).click();
    await page.waitForTimeout(400);
    await png(dialog(page, 'Modulador'), 'modulador');
    await page.context().close();
  },
  'wave-synth': () => instrument('Circuito', 'Pad', 'wave-synth'),
  'kick-synth': () => instrument('Circuito', 'Kick', 'kick-synth'),
  'tres-osc': () => instrument('Luces', 'Arp', 'tres-osc'),
  'fm-synth': () => instrument('Última parada', 'Keys', 'fm-synth'),
  'drum-synth': () => instrument('Circuito', 'Clap', 'drum-synth'),
  granular: () => instrument('Niebla', 'Cloud', 'granular'),
  guitarra: () => instrument('Neón', 'Solo', 'guitarra'),
  pedales: () => instrument('Neón', 'Solo', 'pedales', { tab: 1 }),
  voz: () => instrument('Canta conmigo', 'Guide', 'voz'),
  multisample: () => instrument('Domingo en casa', 'Piano', 'multisample'),
  masterizar: () => masterEffects('Circuito', [['Ecualizador paramétrico', 'parametrico'], ['Compresor multibanda', 'multibanda'], ['Limitador', 'limitador'], ['Analizador', 'sonoridad']]),
  dinamico: () => masterEffects('El faro', [['Ecualizador dinámico', 'ecualizador-dinamico']]),
  async sampler() {
    const page = await app();
    await load(page, 'bucle.wav', drumLoop());
    await page.locator('.channel .name').first().click();
    await png(dialog(page, 'bucle'), 'sampler');
    await closeAll(page);
    await page.locator('.channel .name').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Trocear…' }).click();
    await dialog(page, /^Troceador/).getByRole('button', { name: 'Trocear', exact: true }).click();
    await page.waitForTimeout(500);
    await png(dialog(page, /^Troceador/), 'trocear');
    await page.context().close();
  },
  async 'editor-tono'() {
    const page = await app();
    await load(page, 'voz.wav', sung());
    await page.locator('.channel .name').first().click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Editar el tono…' }).click();
    await page.locator('.retune-status', { hasText: /\d/ }).waitFor();
    await png(dialog(page, /^Editor de tono/), 'editor-tono');
    await page.context().close();
  },
  async configuracion() {
    const page = await app();
    await closeAll(page);
    await page.locator('#settings').click();
    await page.locator('#settings-audio').click();
    await png(dialog(page, 'Configuración'), 'configuracion');
    await page.context().close();
  },
  async exportar() {
    const page = await app();
    await demo(page, 'Luces');
    await closeAll(page);
    await page.locator('#open-browser').click();
    await page.getByRole('button', { name: /^Exportar/ }).first().click();
    await png(dialog(page, /^Exportar/), 'exportar');
    await page.context().close();
  },
  async lanzador() {
    const page = await app(1280, 720, 1);
    await demo(page, 'Circuito');
    await page.getByRole('button', { name: 'Lanzador', exact: true }).click();
    const win = dialog(page, 'Lanzador');
    // El primer botón de cada pista, y van entrando de una en una.
    const pad = (track) => win.locator('.launch-row').nth(track).locator('.pad').first();
    await win.locator('.pad').first().click();
    const recording = gif(page, win, 'lanzador', { seconds: 9 });
    for (const track of [1, 2, 3]) {
      await page.waitForTimeout(1500);
      await pad(track).click();
    }
    await recording;
    await page.context().close();
  },
  async jam() {
    const page = await app(1280, 760, 1);
    await demo(page, 'Circuito');
    await closeAll(page);
    await page.locator('#open-jam').click();
    const win = dialog(page, 'Lanzador');
    const pad = (n) => win.locator(`.jam-pad[aria-label^="${n}:"]`);
    const recording = gif(page, win, 'jam', { seconds: 11, width: 560 });
    await pad(1).click();
    await page.waitForTimeout(3500);
    await win.getByRole('button', { name: 'Grabar', exact: true }).click();
    await page.waitForTimeout(1500);
    await win.getByRole('button', { name: 'B', exact: true }).click();
    for (const n of [3, 6, 6, 3, 7, 6]) {
      await pad(n).click();
      await page.waitForTimeout(330);
    }
    await win.getByRole('button', { name: 'A', exact: true }).click();
    await recording;
    await page.waitForTimeout(500);
    await page.context().close();
  },
  baile: () => viewer('Pista de baile', 'baile', 11, 6),
  luces: () => viewer('Luces', 'luces', 9, 7),
  karaoke: () => viewer('Canta conmigo', 'karaoke', 10, 7),
};

for (const [name, shot] of Object.entries(SHOTS)) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  try {
    await shot();
    console.log('✓', name);
  } catch (e) {
    console.error('✗', name, String(e).split('\n').slice(0, 4).join(' '));
    process.exitCode = 1;
  }
}
await browser.close();
