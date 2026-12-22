import { expect, test } from 'vitest';
import { muxWebm, type Chunk } from '../../src/core/webm.ts';

interface Node {
  id: number;
  at: number;
  data: Uint8Array;
}

/** Lee un número de tamaño variable de EBML: el primer 1 dice cuántos bytes ocupa. */
function vint(b: Uint8Array, at: number, keepMarker: boolean): { value: number; length: number } {
  let length = 1;
  while (!(b[at] & (0x80 >> (length - 1)))) length++;
  let value = keepMarker ? b[at] : b[at] & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + b[at + i];
  return { value, length };
}

/** Los elementos seguidos de un trozo, sin entrar en ellos. */
function children(b: Uint8Array, from = 0, to = b.length): Node[] {
  const out: Node[] = [];
  let at = from;
  while (at < to) {
    const id = vint(b, at, true);
    const size = vint(b, at + id.length, false);
    const start = at + id.length + size.length;
    out.push({ id: id.value, at, data: b.subarray(start, start + size.value) });
    at = start + size.value;
  }
  expect(at).toBe(to);
  return out;
}
const find = (nodes: Node[], id: number) => nodes.filter((n) => n.id === id);
const uint = (d: Uint8Array) => d.reduce((a, x) => a * 256 + x, 0);
const text = (d: Uint8Array) => new TextDecoder().decode(d);

const ID = {
  EBML: 0x1a45dfa3, DocType: 0x4282, Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, Duration: 0x4489, Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83,
  CodecID: 0x86, CodecPrivate: 0x63a2, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba, Audio: 0xe1, SamplingFrequency: 0xb5, Channels: 0x9f,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3, Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7,
  CueClusterPosition: 0xf1,
};

const frames = (count: number, every: number, keyEvery: number, size = 5): Chunk[] =>
  Array.from({ length: count }, (_, i) => ({ timestamp: i * every * 1000, key: i % keyEvery === 0, data: new Uint8Array(size).fill(i & 0xff) }));

test('un WebM con vídeo y audio: cabecera, pistas, bloques en orden y saltos que llevan a cada grupo', () => {
  const video = frames(90, 1000 / 30, 30);
  const audio = frames(150, 20, 1, 3);
  const file = muxWebm({
    video: { codec: 'V_VP9', width: 1280, height: 720, chunks: video },
    audio: { codec: 'A_OPUS', sampleRate: 48000, channels: 2, private: new Uint8Array([1, 2, 3]), chunks: audio },
    duration: 3,
  });
  const top = children(file);
  expect(top.map((n) => n.id)).toEqual([ID.EBML, ID.Segment]);
  expect(text(find(children(top[0].data), ID.DocType)[0].data)).toBe('webm');

  const segment = top[1];
  const start = segment.data.byteOffset - file.byteOffset;
  const parts = children(file, start, start + segment.data.length);
  const info = children(find(parts, ID.Info)[0].data);
  expect(uint(find(info, ID.TimecodeScale)[0].data)).toBe(1e6);
  const duration = find(info, ID.Duration)[0].data;
  expect(new DataView(duration.buffer, duration.byteOffset, 8).getFloat64(0)).toBe(3000);

  const tracks = find(children(find(parts, ID.Tracks)[0].data), ID.TrackEntry).map((e) => children(e.data));
  expect(tracks.map((t) => text(find(t, ID.CodecID)[0].data))).toEqual(['V_VP9', 'A_OPUS']);
  expect(tracks.map((t) => uint(find(t, ID.TrackType)[0].data))).toEqual([1, 2]);
  const size = children(find(tracks[0], ID.Video)[0].data);
  expect([uint(find(size, ID.PixelWidth)[0].data), uint(find(size, ID.PixelHeight)[0].data)]).toEqual([1280, 720]);
  expect([...find(tracks[1], ID.CodecPrivate)[0].data]).toEqual([1, 2, 3]);
  const sound = children(find(tracks[1], ID.Audio)[0].data);
  expect(uint(find(sound, ID.Channels)[0].data)).toBe(2);

  // Cada grupo empieza con una imagen clave, y dentro todo va en orden.
  const clusters = find(parts, ID.Cluster);
  expect(clusters).toHaveLength(3);
  let last = -1;
  let blocks = 0;
  for (const cluster of clusters) {
    const inside = children(cluster.data);
    const base = uint(find(inside, ID.Timecode)[0].data);
    const simple = find(inside, ID.SimpleBlock);
    const first = simple[0].data;
    expect(first[0]).toBe(0x81);
    expect(first[3] & 0x80).toBe(0x80);
    for (const { data } of simple) {
      const time = base + new DataView(data.buffer, data.byteOffset + 1, 2).getInt16(0);
      expect(time).toBeGreaterThanOrEqual(last);
      last = time;
      blocks++;
    }
  }
  expect(blocks).toBe(video.length + audio.length);

  // Los saltos llevan al principio de cada grupo, contado desde los datos del segmento.
  const cues = find(children(find(parts, ID.Cues)[0].data), ID.CuePoint).map((p) => children(p.data));
  expect(cues).toHaveLength(3);
  cues.forEach((cue, i) => {
    const position = uint(find(children(find(cue, ID.CueTrackPositions)[0].data), ID.CueClusterPosition)[0].data);
    expect(start + position).toBe(clusters[i].at);
    expect(uint(find(cue, ID.CueTime)[0].data)).toBe(i * 1000);
  });
  // Y el índice del principio dice dónde está cada parte.
  const seeks = find(children(find(parts, ID.SeekHead)[0].data), ID.Seek).map((s) => children(s.data));
  for (const seek of seeks) {
    const id = uint(find(seek, ID.SeekID)[0].data);
    const position = uint(find(seek, ID.SeekPosition)[0].data);
    expect(find(parts, id)[0].at).toBe(start + position);
  }
  expect(seeks.map((s) => uint(find(s, ID.SeekID)[0].data))).toEqual([ID.Info, ID.Tracks, ID.Cues]);
});

test('sin audio, una sola pista; y un grupo nuevo antes de que el tiempo relativo se desborde', () => {
  // Una imagen clave cada 40 s: el grupo se parte igual a los 30 s.
  const video = frames(80, 1000, 40);
  const file = muxWebm({ video: { codec: 'V_VP8', width: 64, height: 36, chunks: video }, duration: 80 });
  const segment = children(file)[1];
  const start = segment.data.byteOffset - file.byteOffset;
  const parts = children(file, start, start + segment.data.length);
  expect(find(children(find(parts, ID.Tracks)[0].data), ID.TrackEntry)).toHaveLength(1);
  const clusters = find(parts, ID.Cluster).map((c) => children(c.data));
  expect(clusters.length).toBeGreaterThan(2);
  for (const cluster of clusters) {
    for (const { data } of find(cluster, ID.SimpleBlock)) {
      expect(Math.abs(new DataView(data.buffer, data.byteOffset + 1, 2).getInt16(0))).toBeLessThan(32768);
    }
  }
});
