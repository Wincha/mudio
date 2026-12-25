// Empaqueta una voz para `src/voices`: su sonido en Ogg Opus y los fonemas, en un ZIP sin comprimir (ver `readVoice`).
// node scripts/voices/pack.mjs banco.wav banco.json salida.mdvoice [bits por segundo]
import { readFileSync, writeFileSync } from 'node:fs';
import { zip } from '../../src/core/zip.ts';
import { encodeOgg } from './ogg.mjs';

const [wav, json, out, bitrate = '64000'] = process.argv.slice(2);
const file = readFileSync(wav);
const rate = file.readUInt32LE(24);
const { phones } = JSON.parse(readFileSync(json, 'utf8'));

const pcm = new Int16Array(file.buffer.slice(file.byteOffset + 44, file.byteOffset + file.length));
const voice = await encodeOgg(pcm, rate, Number(bitrate));
const table4 = Int32Array.from(phones.flat());
const blob = await zip([
  { name: 'voice.json', bytes: new TextEncoder().encode(JSON.stringify({ rate, frames: pcm.length })) },
  { name: 'phones.bin', bytes: new Uint8Array(table4.buffer) },
  { name: 'voice.ogg', bytes: new Uint8Array(voice) },
], 'deflate');
writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
console.log(`${out}: ${(blob.size / 1e6).toFixed(1)} MB, ${(pcm.length / rate / 60).toFixed(1)} min, ${phones.length} fonemas`);
