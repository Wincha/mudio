/**
 * Contenedor WebM (Matroska) para lo que dan `VideoEncoder` y `AudioEncoder`, sin librerías. Se monta entero en
 * memoria: así los tamaños se saben antes de escribir, y hay índice (SeekHead) y saltos (Cues) para moverse por él.
 */

/** Un trozo codificado: su momento en microsegundos, como los de WebCodecs. */
export interface Chunk {
  timestamp: number;
  key: boolean;
  data: Uint8Array;
}

export interface WebmInput {
  video: { codec: 'V_VP8' | 'V_VP9' | 'V_AV1'; width: number; height: number; chunks: readonly Chunk[] };
  audio?: { codec: 'A_OPUS'; sampleRate: number; channels: number; private: Uint8Array; delay?: number; chunks: readonly Chunk[] };
  /** Segundos. */
  duration: number;
}

const ID = {
  EBML: 0x1a45dfa3, EBMLVersion: 0x4286, EBMLReadVersion: 0x42f7, EBMLMaxIDLength: 0x42f2, EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282, DocTypeVersion: 0x4287, DocTypeReadVersion: 0x4285,
  Segment: 0x18538067, SeekHead: 0x114d9b74, Seek: 0x4dbb, SeekID: 0x53ab, SeekPosition: 0x53ac,
  Info: 0x1549a966, TimecodeScale: 0x2ad7b1, MuxingApp: 0x4d80, WritingApp: 0x5741, Duration: 0x4489,
  Tracks: 0x1654ae6b, TrackEntry: 0xae, TrackNumber: 0xd7, TrackUID: 0x73c5, TrackType: 0x83, FlagLacing: 0x9c, CodecID: 0x86,
  CodecPrivate: 0x63a2, CodecDelay: 0x56aa, SeekPreRoll: 0x56bb,
  Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba, Audio: 0xe1, SamplingFrequency: 0xb5, Channels: 0x9f,
  Cluster: 0x1f43b675, Timecode: 0xe7, SimpleBlock: 0xa3,
  Cues: 0x1c53bb6b, CuePoint: 0xbb, CueTime: 0xb3, CueTrackPositions: 0xb7, CueTrack: 0xf7, CueClusterPosition: 0xf1,
} as const;

/** Lo más lejos del principio de su grupo que puede ir un bloque: el tiempo relativo es de 16 bits con signo. */
const LONGEST = 30_000;
/** Un grupo nuevo en cada imagen clave, si el de ahora ya dura esto. */
const CLUSTER = 1000;

const concat = (parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** El identificador, con sus bytes tal cual. */
function idBytes(id: number): Uint8Array {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return new Uint8Array(out);
}

/** El tamaño, en el menor número de bytes que lo admita. */
function sizeBytes(size: number): Uint8Array {
  let length = 1;
  // Con `length` bytes caben hasta 2^(7·length) - 2 (todo unos significa «desconocido»).
  while (size >= 2 ** (7 * length) - 1) length++;
  const out = new Uint8Array(length);
  let v = size;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = v % 256;
    v = Math.floor(v / 256);
  }
  out[0] |= 0x80 >> (length - 1);
  return out;
}

const el = (id: number, ...data: Uint8Array[]) => {
  const body = concat(data);
  return concat([idBytes(id), sizeBytes(body.length), body]);
};
/** Un entero sin signo, en `bytes` bytes o en los que hagan falta. */
function uint(value: number, bytes = 0): Uint8Array {
  const out: number[] = [];
  for (let v = value; v > 0 || out.length === 0; v = Math.floor(v / 256)) out.unshift(v % 256);
  while (out.length < bytes) out.unshift(0);
  return new Uint8Array(out);
}
const uintEl = (id: number, value: number, bytes = 0) => el(id, uint(value, bytes));
const floatEl = (id: number, value: number) => {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, value);
  return el(id, out);
};
const textEl = (id: number, value: string) => el(id, new TextEncoder().encode(value));

interface Block {
  track: number;
  /** Milisegundos. */
  time: number;
  key: boolean;
  data: Uint8Array;
}

function simpleBlock(b: Block, base: number): Uint8Array {
  const head = new Uint8Array(4);
  head[0] = 0x80 | b.track;
  new DataView(head.buffer).setInt16(1, b.time - base);
  head[3] = b.key ? 0x80 : 0;
  return el(ID.SimpleBlock, head, b.data);
}

/** Todo el archivo. */
export function muxWebm({ video, audio, duration }: WebmInput): Uint8Array<ArrayBuffer> {
  const header = el(ID.EBML,
    uintEl(ID.EBMLVersion, 1), uintEl(ID.EBMLReadVersion, 1), uintEl(ID.EBMLMaxIDLength, 4), uintEl(ID.EBMLMaxSizeLength, 8),
    textEl(ID.DocType, 'webm'), uintEl(ID.DocTypeVersion, 4), uintEl(ID.DocTypeReadVersion, 2));

  const info = el(ID.Info, uintEl(ID.TimecodeScale, 1e6), textEl(ID.MuxingApp, 'mudio'), textEl(ID.WritingApp, 'mudio'),
    floatEl(ID.Duration, duration * 1000));
  const entries = [el(ID.TrackEntry,
    uintEl(ID.TrackNumber, 1), uintEl(ID.TrackUID, 1), uintEl(ID.TrackType, 1), uintEl(ID.FlagLacing, 0), textEl(ID.CodecID, video.codec),
    el(ID.Video, uintEl(ID.PixelWidth, video.width), uintEl(ID.PixelHeight, video.height)))];
  if (audio) {
    entries.push(el(ID.TrackEntry,
      uintEl(ID.TrackNumber, 2), uintEl(ID.TrackUID, 2), uintEl(ID.TrackType, 2), uintEl(ID.FlagLacing, 0), textEl(ID.CodecID, audio.codec),
      el(ID.CodecPrivate, audio.private),
      // Lo que el decodificador descarta al principio y lo que necesita antes de un salto, en nanosegundos.
      uintEl(ID.CodecDelay, Math.round((audio.delay ?? 0) * 1e9)), uintEl(ID.SeekPreRoll, 80_000_000),
      el(ID.Audio, floatEl(ID.SamplingFrequency, audio.sampleRate), uintEl(ID.Channels, audio.channels))));
  }
  const tracks = el(ID.Tracks, ...entries);

  // Todo en orden de tiempo; a la vez, el vídeo primero.
  const toBlock = (track: number) => (c: Chunk): Block => ({ track, time: Math.round(c.timestamp / 1000), key: c.key, data: c.data });
  const blocks = [...video.chunks.map(toBlock(1)), ...(audio?.chunks ?? []).map(toBlock(2))]
    .sort((a, b) => a.time - b.time || a.track - b.track);

  const clusters: { time: number; key: boolean; bytes: Uint8Array }[] = [];
  let open: Block[] = [];
  const close = () => {
    if (!open.length) return;
    const base = open[0].time;
    clusters.push({ time: base, key: open[0].track === 1 && open[0].key, bytes: el(ID.Cluster, uintEl(ID.Timecode, base), ...open.map((b) => simpleBlock(b, base))) });
    open = [];
  };
  for (const b of blocks) {
    const since = open.length ? b.time - open[0].time : 0;
    if (open.length && ((b.track === 1 && b.key && since >= CLUSTER) || since > LONGEST)) close();
    open.push(b);
  }
  close();

  // Los saltos apuntan a cada grupo que empieza con una imagen clave: se cuenta desde los datos del segmento,
  // y el índice va delante con un tamaño fijo, para poder contar antes de tenerlo.
  const seekHead = (positions: number[]) => el(ID.SeekHead, ...[ID.Info, ID.Tracks, ID.Cues].map((id, i) =>
    el(ID.Seek, el(ID.SeekID, idBytes(id)), uintEl(ID.SeekPosition, positions[i], 8))));
  const headLength = seekHead([0, 0, 0]).length;
  let at = headLength + info.length + tracks.length;
  const cues: Uint8Array[] = [];
  for (const c of clusters) {
    if (c.key) cues.push(el(ID.CuePoint, uintEl(ID.CueTime, c.time), el(ID.CueTrackPositions, uintEl(ID.CueTrack, 1), uintEl(ID.CueClusterPosition, at, 8))));
    at += c.bytes.length;
  }
  const cueBytes = el(ID.Cues, ...cues);
  const head = seekHead([headLength, headLength + info.length, at]);
  return concat([header, el(ID.Segment, head, info, tracks, ...clusters.map((c) => c.bytes), cueBytes)]);
}
