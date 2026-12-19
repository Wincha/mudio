export interface ZipFile {
  name: string;
  bytes: Uint8Array<ArrayBuffer>;
}

// Firmas y tamaños de las tres partes de un ZIP: cada archivo, el índice y el final.
const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const LOCAL_SIZE = 30;
const CENTRAL_SIZE = 46;
const END_SIZE = 22;
const DEFLATE = 8;

// El navegador comprime a gzip, que por dentro es lo mismo que un ZIP: una cabecera de 10 bytes,
// los datos, la suma CRC-32 y el tamaño. Así no hace falta comprimir ni sumar en JavaScript.
const GZIP_HEADER = [0x1f, 0x8b, DEFLATE, 0, 0, 0, 0, 0, 0, 0];

const through = (parts: BlobPart[], stream: CompressionStream | DecompressionStream) =>
  new Response(new Blob(parts).stream().pipeThrough(stream)).arrayBuffer();

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<{ data: Uint8Array<ArrayBuffer>; crc: number }> {
  const packed = await through([bytes], new CompressionStream('gzip'));
  return {
    data: new Uint8Array(packed, GZIP_HEADER.length, packed.byteLength - GZIP_HEADER.length - 8),
    crc: new DataView(packed).getUint32(packed.byteLength - 8, true),
  };
}

/** Un ZIP normal, que abre cualquier programa. */
export async function zip(files: ZipFile[], type = 'application/zip'): Promise<Blob> {
  const packed = await Promise.all(files.map(({ bytes }) => deflate(bytes)));
  const now = new Date();
  const time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1;
  const date = (now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate();
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  let at = 0;
  let indexSize = 0;
  files.forEach(({ name, bytes }, i) => {
    const { data, crc } = packed[i];
    const path = new TextEncoder().encode(name);
    /** Lo que se repite en el archivo y en el índice. */
    const common = (view: DataView, from: number) => {
      view.setUint16(from, 20, true);
      view.setUint16(from + 2, 0x0800, true); // Nombres en UTF-8.
      view.setUint16(from + 4, DEFLATE, true);
      view.setUint16(from + 6, time, true);
      view.setUint16(from + 8, date, true);
      view.setUint32(from + 10, crc, true);
      view.setUint32(from + 14, data.length, true);
      view.setUint32(from + 18, bytes.length, true);
      view.setUint16(from + 22, path.length, true);
    };
    const local = new DataView(new ArrayBuffer(LOCAL_SIZE));
    local.setUint32(0, LOCAL, true);
    common(local, 4);
    const central = new DataView(new ArrayBuffer(CENTRAL_SIZE));
    central.setUint32(0, CENTRAL, true);
    central.setUint16(4, 20, true);
    common(central, 6);
    central.setUint32(42, at, true);
    parts.push(local, path, data);
    index.push(central, path);
    at += LOCAL_SIZE + path.length + data.length;
    indexSize += CENTRAL_SIZE + path.length;
  });
  // Más grande pediría otra variante del formato, y el navegador tampoco podría con él.
  if (at + indexSize > 0xffffffff || files.length > 0xffff) throw new Error('Demasiado grande para un ZIP');
  const end = new DataView(new ArrayBuffer(END_SIZE));
  end.setUint32(0, END, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, indexSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...index, end], { type });
}

/** Lo que hay dentro de un ZIP, por su nombre. Lanza si está cortado o dañado. */
export async function unzip(file: Uint8Array<ArrayBuffer>): Promise<Map<string, ArrayBuffer>> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  // El final puede llevar detrás un comentario de hasta 64 kB.
  let end = file.length - END_SIZE;
  while (end >= 0 && !(view.getUint32(end, true) === END && end + END_SIZE + view.getUint16(end + 20, true) === file.length)) {
    if (--end < file.length - END_SIZE - 0xffff) end = -1;
  }
  if (end < 0) throw new Error('No es un ZIP o está cortado');
  const entries: Promise<[string, ArrayBuffer]>[] = [];
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('El ZIP está dañado');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameSize = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(file.subarray(at + CENTRAL_SIZE, at + CENTRAL_SIZE + nameSize));
    at += CENTRAL_SIZE + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    if (view.getUint32(local, true) !== LOCAL) throw new Error('El ZIP está dañado');
    const from = local + LOCAL_SIZE + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (from + packed > file.length) throw new Error('El ZIP está cortado');
    entries.push(extract(file.slice(from, from + packed), method, crc, size).then((bytes) => [name, bytes]));
  }
  return new Map(await Promise.all(entries));
}

async function extract(data: Uint8Array<ArrayBuffer>, method: number, crc: number, size: number): Promise<ArrayBuffer> {
  if (method === DEFLATE) {
    // Con la suma y el tamaño detrás, es el navegador quien comprueba que los datos están bien.
    return through([new Uint8Array(GZIP_HEADER), data, new Uint8Array(new Uint32Array([crc, size]).buffer)], new DecompressionStream('gzip'));
  }
  if (method !== 0 || data.length !== size || (await deflate(data)).crc !== crc) throw new Error('El ZIP está dañado');
  return data.buffer;
}
