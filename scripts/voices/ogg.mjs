// Ogg Opus de un lado, hecho con el códec del navegador: con `pnpm dev` en marcha.
import { chromium } from '@playwright/test';

/** `pcm`, un `Int16Array` a esa frecuencia. */
export async function encodeOgg(pcm, rate, bitrate) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // Los códecs del navegador piden una página segura, y localhost lo es: con `pnpm dev` en marcha.
  await page.goto('http://localhost:5173/bench.html');
  const made = await page.evaluate(async ([pcm, rate, bitrate]) => {
    const bytes = Uint8Array.from(atob(pcm), (c) => c.charCodeAt(0));
    const x = Float32Array.from(new Int16Array(bytes.buffer), (v) => v / 32768);
    const ctx = new OfflineAudioContext(1, Math.ceil(x.length * 48000 / rate), 48000);
    const buffer = ctx.createBuffer(1, x.length, rate);
    buffer.copyToChannel(x, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start();
    const y = (await ctx.startRendering()).getChannelData(0);
    const packets = [];
    let head;
    const encoder = new AudioEncoder({
      output(chunk, meta) {
        const given = meta?.decoderConfig?.description;
        if (given) head ??= [...new Uint8Array(given.buffer ?? given)];
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        packets.push(btoa(String.fromCharCode(...data)));
      },
      error: (e) => { throw e; },
    });
    encoder.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1, bitrate });
    for (let at = 0; at < y.length + 960; at += 960) {
      const data = new Float32Array(960);
      data.set(y.subarray(at, at + 960));
      encoder.encode(new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: 960, numberOfChannels: 1, timestamp: Math.round(at / 0.048), data }));
      if (encoder.encodeQueueSize > 50) await new Promise((done) => setTimeout(done));
    }
    await encoder.flush();
    return { packets, head, frames: y.length };
  }, [Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64'), rate, bitrate]);
  await browser.close();

  // Ogg: páginas con su suma, una por segundo de sonido.
  const table = Uint32Array.from({ length: 256 }, (_, i) => {
    let r = i << 24;
    for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    return r >>> 0;
  });
  let sequence = 0;
  const pageOf = (packets, granule, type) => {
    const lacing = packets.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]);
    const head = Buffer.alloc(27 + lacing.length);
    head.write('OggS', 0, 'latin1');
    head[5] = type;
    head.writeBigInt64LE(BigInt(granule), 6);
    head.writeUInt32LE(0x6d756469, 14);
    head.writeUInt32LE(sequence++, 18);
    head[26] = lacing.length;
    head.set(lacing, 27);
    const whole = Buffer.concat([head, ...packets]);
    let crc = 0;
    for (const b of whole) crc = ((crc << 8) ^ table[((crc >>> 24) ^ b) & 255]) >>> 0;
    whole.writeUInt32LE(crc, 22);
    return whole;
  };
  let head = made.head && Buffer.from(made.head);
  if (!head) {
    head = Buffer.from('OpusHead\x01\x01\x38\x01\x80\xbb\x00\x00\x00\x00\x00', 'latin1');
  }
  const skip = head.readUInt16LE(10);
  const tags = Buffer.concat([Buffer.from('OpusTags'), Buffer.from([5, 0, 0, 0]), Buffer.from('mudio'), Buffer.alloc(4)]);
  const packets = made.packets.map((p) => Buffer.from(p, 'base64'));
  const pages = [pageOf([head], 0, 2), pageOf([tags], 0, 0)];
  for (let i = 0; i < packets.length; i += 40) {
    const last = i + 40 >= packets.length;
    // La última dice dónde acaba de verdad el sonido.
    pages.push(pageOf(packets.slice(i, i + 40), last ? skip + made.frames : (i + 40) * 960, last ? 4 : 0));
  }
  return Buffer.concat(pages);
}
