/** Un SoundFont pequeño para las pruebas: dos presets, tres samples y zonas de tecla, de fuerza y generales. */
const str = (text: string, size: number) => {
  const out = Buffer.alloc(size);
  out.write(text, 'latin1');
  return out;
};
const u16 = (...all: number[]) => {
  const out = Buffer.alloc(all.length * 2);
  all.forEach((x, i) => out.writeUInt16LE(x & 0xffff, i * 2));
  return out;
};
const u32 = (...all: number[]) => {
  const out = Buffer.alloc(all.length * 4);
  all.forEach((x, i) => out.writeUInt32LE(x, i * 4));
  return out;
};
const chunk = (id: string, data: Buffer) => Buffer.concat([str(id, 4), u32(data.length), data, Buffer.alloc(data.length % 2)]);
const list = (id: string, ...parts: Buffer[]) => chunk('LIST', Buffer.concat([str(id, 4), ...parts]));
type Gens = [number, number][];
const range = (low: number, high: number) => low | (high << 8);

export function makeSf2(): ArrayBuffer {
  // Tres samples: un seno grave con bucle, otro agudo, y ruido.
  const rate = 22050;
  const sine = (hz: number, frames: number) => Array.from({ length: frames }, (_, i) => Math.round(12000 * Math.sin((2 * Math.PI * hz * i) / rate)));
  const pcm = [sine(220.5, 2000), sine(882, 2000), Array.from({ length: 500 }, (_, i) => ((i * 7919) % 2000) - 1000)];
  const smpl: number[] = [];
  const headers = pcm.map((x, i) => {
    const start = smpl.length;
    smpl.push(...x, ...new Array<number>(46).fill(0));
    const name = ['Grave', 'Agudo', 'Ruido'][i];
    // Raíz 57 (La de 220) y 81; el grave repite sus últimos 1000 (diez vueltas).
    return Buffer.concat([str(name, 20), u32(start, start + x.length, start + 1000, start + x.length, rate), Buffer.from([[57, 81, 60][i], [0, -10, 0][i]]), u16(0, 1)]);
  });
  const instruments: [string, Gens[]][] = [
    ['Teclas', [
      // La general: ataque de un segundo, y sostenido a -20 dB.
      [[34, 0], [37, 200]],
      [[43, range(0, 68)], [54, 1], [48, 100], [53, 0]],
      [[43, range(69, 127)], [34, -1200], [17, 250], [53, 1]],
    ]],
    ['Golpes', [[[43, range(36, 36)], [44, range(0, 63)], [57, 1], [8, 6900], [53, 2]], [[43, range(36, 36)], [44, range(64, 127)], [57, 1], [58, 48], [53, 2]]]],
  ];
  const presets: [string, number, number, Gens[]][] = [
    ['Bateria', 128, 0, [[[41, 1]]]],
    // Encima del instrumento: todo una octava más arriba, y solo desde la 40.
    ['Piano', 0, 3, [[[52, 5]], [[43, range(40, 127)], [51, 12], [41, 0]]]],
  ];
  const tables = (all: Gens[][]) => {
    const [bags, gens]: [Buffer[], Buffer[]] = [[], []];
    let g = 0;
    const starts: number[] = [];
    for (const zones of all) {
      starts.push(bags.length);
      for (const zone of zones) {
        bags.push(u16(g, 0));
        for (const [id, value] of zone) gens.push(u16(id, value));
        g += zone.length;
      }
    }
    starts.push(bags.length);
    bags.push(u16(g, 0));
    gens.push(u16(0, 0));
    return { starts, bags: Buffer.concat(bags), gens: Buffer.concat(gens) };
  };
  const p = tables(presets.map((x) => x[3]));
  const i = tables(instruments.map((x) => x[1]));
  const body = Buffer.concat([
    str('sfbk', 4), list('INFO', chunk('INAM', str('Prueba', 8))), list('sdta', chunk('smpl', u16(...smpl))),
    list('pdta',
      chunk('phdr', Buffer.concat([...presets.map(([name, bank, program], n) => Buffer.concat([str(name, 20), u16(program, bank, p.starts[n]), u32(0, 0, 0)])), str('EOP', 20), u16(0, 0, p.starts.at(-1)!), u32(0, 0, 0)])),
      chunk('pbag', p.bags), chunk('pmod', Buffer.alloc(10)), chunk('pgen', p.gens),
      chunk('inst', Buffer.concat([...instruments.map(([name], n) => Buffer.concat([str(name, 20), u16(i.starts[n])])), str('EOI', 20), u16(i.starts.at(-1)!)])),
      chunk('ibag', i.bags), chunk('imod', Buffer.alloc(10)), chunk('igen', i.gens),
      chunk('shdr', Buffer.concat([...headers, Buffer.alloc(46)]))),
  ]);
  const file = Buffer.concat([str('RIFF', 4), u32(body.length), body]);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.length) as ArrayBuffer;
}
