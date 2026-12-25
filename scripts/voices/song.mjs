// Canta el canal de voz de una canción de fábrica con una voz grabada, y lo deja en `src/assets` (ver `recordings.ts`).
// node scripts/voices/song.mjs karaoke es-woman singalong   (con `pnpm dev` en marcha)
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { encodeOgg } from './ogg.mjs';

const [demo, singer, name] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://localhost:5173/bench.html');
await page.waitForFunction(() => window.studio);
const made = await page.evaluate(async ([demo, singer]) => {
  const load = (file) => import(/* @vite-ignore */ `/src/core/${file}.ts`);
  const [{ buildDemo }, { createKit }, { sungNotes }, { SINGERS, octavesFor, sing }, { scoresOf }, { LANGUAGES }] =
    await Promise.all(['demos', 'kit', 'export', 'singers', 'singer', 'languages'].map(load));
  const state = buildDemo(demo, createKit().map((k) => k.name));
  const voice = state.channels.find((c) => c.synth?.id === 'voice');
  const { notes, step } = sungNotes(state, voice.id);
  const who = SINGERS.find((s) => s.id === singer);
  const move = 12 * octavesFor(notes.map((n) => n.note), who);
  const scores = scoresOf(notes.map((n) => ({ ...n, note: n.note + move })), LANGUAGES[voice.synth.params.language ?? 0]);
  const { channels: [x], sampleRate } = await sing(who, scores, { vibrato: 0.3, rate: 5.4, delay: 0.3 }, () => {});
  const top = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const pcm = new Uint8Array(Int16Array.from(x, (v) => v / top * 26000).buffer);
  let text = '';
  for (let i = 0; i < pcm.length; i += 32768) text += String.fromCharCode(...pcm.subarray(i, i + 32768));
  return { step, move, sampleRate, seconds: x.length / sampleRate, pcm: btoa(text) };
}, [demo, singer]);
await browser.close();
const bytes = Buffer.from(made.pcm, 'base64');
const ogg = await encodeOgg(new Int16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)), made.sampleRate, 72000);
writeFileSync(`src/assets/${name}.ogg`, ogg);
console.log(`${name}.ogg: ${(ogg.length / 1000).toFixed(0)} kB, desde el paso ${made.step}, ${made.seconds.toFixed(3)} s, ${made.move} semitonos`);
