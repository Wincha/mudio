type Bytes = Uint8Array<ArrayBuffer>;

interface Codec {
  /** Su identificador en un ZIP. Es estándar: cada pieza del archivo dice con cuál va. */
  method: number;
  pack(data: Bytes): Promise<Bytes>;
  unpack(data: Bytes, size: number): Promise<Bytes>;
}

const through = async (data: Bytes, stream: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());

/**
 * Con qué se puede comprimir. No depende de la versión del formato: añadir una aquí no cambia
 * los archivos que ya existen. Una vez publicada no se puede quitar, o dejarían de abrirse.
 */
export const CODECS = {
  store: { method: 0, pack: async (data: Bytes) => data, unpack: async (data: Bytes) => data },
  deflate: {
    method: 8,
    pack: (data: Bytes) => through(data, new CompressionStream('deflate-raw')),
    unpack: (data: Bytes) => through(data, new DecompressionStream('deflate-raw')),
  },
  zstd: {
    method: 93,
    pack: (data: Bytes) => zstd('pack', data),
    unpack: (data: Bytes, size: number) => zstd('unpack', data, size),
  },
} satisfies Record<string, Codec>;

export type Compression = keyof typeof CODECS;
export const isCompression = (x: unknown): x is Compression => typeof x === 'string' && Object.hasOwn(CODECS, x);
export const codecOf = (method: number): Codec | undefined =>
  (Object.values(CODECS) as Codec[]).find((c) => c.method === method);

interface Zstd {
  memory: WebAssembly.Memory;
  reserve(size: number): number;
  pack(data: number, length: number): bigint;
  unpack(data: number, length: number, size: number): bigint;
}
let compiled: Promise<WebAssembly.Module> | undefined;

async function load(): Promise<WebAssembly.Module> {
  const { default: url } = await import('../wasm/zstd.wasm?url');
  return WebAssembly.compile(await (await fetch(url)).arrayBuffer());
}

/** Ningún navegador lo trae. Se descarga la primera vez que hace falta. */
async function zstd(action: 'pack' | 'unpack', data: Bytes, size = 0): Promise<Bytes> {
  // Si falla la descarga, la próxima vez se vuelve a intentar.
  compiled ??= load().catch((e: Error) => {
    compiled = undefined;
    throw e;
  });
  // Una instancia por pieza: al acabar se libera entera.
  const wasm = (await WebAssembly.instantiate(await compiled)).exports as unknown as Zstd;
  const at = wasm.reserve(data.length) >>> 0;
  new Uint8Array(wasm.memory.buffer).set(data, at);
  const result = BigInt.asUintN(64, action === 'pack' ? wasm.pack(at, data.length) : wasm.unpack(at, data.length, size));
  const length = Number(result & 0xffffffffn);
  if (length === 0xffffffff) throw new Error('Los datos están dañados');
  const from = Number(result >> 32n);
  return new Uint8Array(wasm.memory.buffer as ArrayBuffer, from, length).slice();
}
