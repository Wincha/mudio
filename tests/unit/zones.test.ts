import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { encodeBank, packZones, rateOf, readBank, sfzBank, ZONE_SIZE, type Bank } from '../../src/core/bank.ts';
import { bankSeconds } from '../../src/core/multi.ts';
import { readSynthParams } from '../../src/core/synth.ts';
import { encodeWav } from '../../src/core/wav.ts';
import { ZONE, type Zone } from '../../src/core/zones.ts';
import { readSoundFont } from '../../src/core/sf2.ts';
import { readSfz } from '../../src/core/sfz.ts';
import { makeSf2 } from '../sound/sf2.ts';

test('un SoundFont da sus presets en orden, y del elegido, sus zonas con lo del preset encima', () => {
  const font = readSoundFont(makeSf2());
  expect(font.name).toBe('Prueba');
  expect(font.presets).toEqual([{ name: 'Piano', bank: 0, program: 3 }, { name: 'Bateria', bank: 128, program: 0 }]);
  const { zones, samples } = font.read(0);
  // Solo los que usa.
  expect(samples.map((s) => [s.name, s.rate, s.pcm.length])).toEqual([['Grave', 22050, 2000], ['Agudo', 22050, 2000]]);
  expect(zones).toHaveLength(2);
  // Teclas: las del instrumento, solo desde la 40. Afinado: la octava y las 5 centésimas del preset, más lo del sample.
  expect(zones[0]).toMatchObject({ sample: 0, keyLow: 40, keyHigh: 68, root: 57, tune: 1205, loop: 'on', loopStart: 1000, loopEnd: 2000, attack: 1, start: 0, end: 2000, pan: 0 });
  expect(zones[0].gain).toBeCloseTo(-4);
  expect(zones[0].sustain).toBeCloseTo(0.1);
  expect(zones[1]).toMatchObject({ sample: 1, keyLow: 69, keyHigh: 127, root: 81, tune: 1195, loop: 'off', attack: 0.5, pan: 0.5 });
  const drums = font.read(1);
  expect(drums.samples.map((s) => s.name)).toEqual(['Ruido']);
  expect(drums.zones.map((z) => [z.velocityLow, z.velocityHigh, z.root, z.group])).toEqual([[1, 63, 60, 1], [64, 127, 48, 1]]);
  expect(drums.zones[0].cutoff).toBeCloseTo(440, 0);
  expect(drums.zones[1].cutoff).toBeUndefined();
});

test('lo que no es un SoundFont, o está cortado, se dice y no se cuelga', () => {
  const whole = makeSf2();
  for (const bytes of [new ArrayBuffer(0), new ArrayBuffer(100), whole.slice(0, 40), whole.slice(0, whole.byteLength - 200)]) expect(() => readSoundFont(bytes)).toThrow();
});

test('un SFZ: cabeceras que se heredan, notas por su nombre, definiciones y archivos con espacios', () => {
  const { zones, files } = readSfz(`
    // Un comentario <region> sample=no.wav
    <control> default_path=Samples\\
    #define $REL 0.5
    <global> ampeg_release=$REL volume=-3
    <group> lovel=1 hivel=64 /* flojo
    y más */
    <region> sample=piano flojo C4.wav key=c4
    <region> sample=piano D#4.wav lokey=62 hikey=e4 pitch_keycenter=d#4 tune=-20 transpose=12 pan=-50
    <group> lovel=65 seq_length=2 loop_mode=loop_sustain
    <region> sample=fuerte 1.wav key=60 seq_position=1 loop_start=100 loop_end=199
    <region> sample=fuerte 2.wav key=60 seq_position=2 group=1 off_by=1 cutoff=800 resonance=6
    <region> sample=al soltar.wav key=60 trigger=release
    <region> sample=*sine key=60
    <global>
    <region> sample=piano flojo C4.wav loop_mode=one_shot ampeg_sustain=50 end=999 offset=10
  `);
  expect(files).toEqual(['Samples/piano flojo C4.wav', 'Samples/piano D#4.wav', 'Samples/fuerte 1.wav', 'Samples/fuerte 2.wav']);
  expect(zones).toHaveLength(5);
  expect(zones[0]).toMatchObject({ sample: 0, keyLow: 60, keyHigh: 60, root: 60, velocityLow: 1, velocityHigh: 64, release: 0.5, gain: -3, loop: 'off', end: 0 });
  expect(zones[1]).toMatchObject({ keyLow: 62, keyHigh: 64, root: 63, tune: 1180, pan: -0.5 });
  expect(zones[2]).toMatchObject({ velocityLow: 65, velocityHigh: 127, turns: 2, turn: 0, loop: 'held', loopStart: 100, loopEnd: 200, group: 0 });
  expect(zones[3]).toMatchObject({ turns: 2, turn: 1, group: 1, cutoff: 800, resonance: 6 });
  // Con otra cabecera general, lo de antes no vale.
  expect(zones[4]).toMatchObject({ sample: 0, keyLow: 0, keyHigh: 127, gain: 0, release: 0.01, sustain: 0.5, oneShot: true, start: 10, end: 1000 });
  expect(readSfz('hola')).toEqual({ zones: [], files: [] });
});

const pcm = (...x: number[]) => new Int16Array(x);
const bank: Bank = {
  name: 'Prueba ñ',
  zones: [{ ...ZONE, end: 3, cutoff: 900 }, { ...ZONE, sample: 1, start: 1, end: 9, loop: 'held', loopStart: 1, loopEnd: 2, oneShot: true, turns: 2, turn: 1 }],
  samples: [{ name: 'a', rate: 44100, pcm: pcm(1, 2, 3) }, { name: 'b', rate: 48000, pcm: pcm(-4, 5) }],
};

test('un instrumento se guarda y se lee igual; otro archivo no lo es, y uno cortado se dice', () => {
  const file = encodeBank(bank);
  expect(readBank(file)).toEqual(bank);
  expect(readBank(makeSf2())).toBeUndefined();
  expect(readBank(new ArrayBuffer(3))).toBeUndefined();
  expect(() => readBank(file.slice(0, file.byteLength - 2))).toThrow();
});

test('al motor le llegan los samples seguidos y las zonas con su sitio, sin salirse del suyo', () => {
  const packed = packZones(bank);
  expect([...packed.pcm]).toEqual([1, 2, 3, -4, 5]);
  const rust = readFileSync('crates/dsp/src/multi.rs', 'utf8');
  expect(Number(/pub const ZONE: usize = (\d+);/.exec(rust)![1])).toBe(ZONE_SIZE);
  // Inicio, fin, bucle, corte, vez, entera y frecuencia, en el lugar en que los lee `Zone::read`.
  const row = (i: number) => [9, 10, 11, 12, 13, 20, 24, 25, 26].map((at) => packed.zones[i * ZONE_SIZE + at]);
  expect(row(0)).toEqual([0, 3, 0, 0, 0, 900, 0, 0, 44100]);
  expect(row(1)).toEqual([4, 5, 2, 4, 5, 0, 1, 1, 48000]);
  for (const [text, at] of [['keys: [x[0], x[1]]', 0], ['at(x[9]), at(x[10])', 9], ['x[11] as u8', 11], ['cutoff: x[20]', 20], ['turn: x[24]', 24], ['rate: x[26]', 26]] as const) expect(rust, String(at)).toContain(text);
});

test('un SFZ con sus samples: el estéreo en dos lados, los bucles del archivo y lo que falta', () => {
  const instrument = readSfz('<region> sample=a.wav key=60 pan=50 <region> sample=b.wav key=61 loop_mode=no_loop <region> sample=b.wav key=62 offset=1 end=2 <region> sample=c.wav key=63');
  const side = (...x: number[]) => Float32Array.from(x);
  const { zones, samples } = sfzBank('x', instrument, [
    { name: 'a.wav', rate: 44100, channels: [side(0.5, 1, 2), side(0, 0, -1)], loop: [1, 3], scale: 1 }, { name: 'b.wav', rate: 48000, channels: [side(0, 0, 0, 0, 0, 0, 0, 0)], loop: [2, 6], scale: 2 }, undefined,
  ]);
  expect(samples.map((s) => [...s.pcm])).toEqual([[16384, 32767, 32767], [0, 0, -32767], Array(8).fill(0)]);
  expect(zones.map((z) => [z.sample, z.keyLow, z.pan, Math.round(z.gain), z.start, z.end, z.loop, z.loopStart, z.loopEnd])).toEqual([
    [0, 60, -1, -6, 0, 3, 'on', 1, 3], [1, 60, 1, 0, 0, 3, 'on', 1, 3], [2, 61, 0, 0, 0, 8, 'off', 2, 6], [2, 62, 0, 0, 2, 6, 'on', 2, 6],
  ]);
  expect(zones.some((z) => 'fileLoop' in z)).toBe(false);
});

test('la frecuencia de un archivo, de su cabecera', async () => {
  const wav = await encodeWav({ sampleRate: 22050, channels: [new Float32Array(10)] }, '16');
  expect(rateOf(await wav.arrayBuffer())).toBe(22050);
  const flac = new Uint8Array(42);
  flac.set([0x66, 0x4c, 0x61, 0x43]);
  flac.set([0x0b, 0xb8, 0x00], 18);
  expect(rateOf(flac.buffer)).toBe(48000);
  expect(rateOf(new ArrayBuffer(2))).toBeUndefined();
});

test('lo que puede sonar una nota: lo que dure su sample, o su relajación si repite', () => {
  const params = readSynthParams('multi', { release: 1 });
  const at = (change: Partial<Zone>, key = 1, note = 60) => bankSeconds({ name: '', zones: [{ ...ZONE, end: 88200, ...change }], samples: [{ name: '', rate: 44100, pcm: pcm() }] }, params, key, note, 0);
  expect(at({ loop: 'on' }, 5)).toBeCloseTo(5.606);
  expect(at({}, 5)).toBe(5);
  expect(at({ release: 9 }, 1)).toBe(2);
  expect(at({ oneShot: true }, 0.1, 48)).toBe(4);
  expect(at({ oneShot: true, keyHigh: 40 }, 0.1)).toBe(0.1);
});
