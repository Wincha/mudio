import { expect, test } from 'vitest';
import { decodeEnvironment, encodeEnvironment } from '../../src/core/environment.ts';
import { BUILTIN, decodeTheme, encodeTheme, findTheme, MAX_IMAGE, type Theme } from '../../src/core/theme.ts';
import { openZip, zip } from '../../src/core/zip.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const mine = (): Theme => ({
  ...structuredClone(BUILTIN.plum), name: 'Mío', images: { background: { bytes: PNG, fit: 'cover' }, stepOn: { bytes: PNG, fit: 'stretch' } },
});
const text = (x: object) => new TextEncoder().encode(JSON.stringify(x));
/** Un tema hecho a mano, como el de quien edita el ZIP. */
const handmade = async (theme: object, files: Record<string, Uint8Array<ArrayBuffer>> = {}) => (await zip([
  { name: 'manifest.json', bytes: text({ format: 'mudio-theme', version: 1, compatible: 1 }) },
  { name: 'theme.json', bytes: text(theme) }, ...Object.entries(files).map(([name, bytes]) => ({ name, bytes })),
])).arrayBuffer();

test('un tema se exporta con sus imágenes y vuelve igual', async () => {
  const file = await (await encodeTheme(mine(), 'deflate')).arrayBuffer();
  expect([...openZip(new Uint8Array(file)).keys()]).toEqual(['manifest.json', 'theme.json', 'images/background.png', 'images/stepOn.png']);
  expect((await decodeTheme(file)).theme).toEqual(mine());
});

test('lo que no se entiende de un tema se corrige con el de fábrica, y nunca pasa texto libre a los estilos', async () => {
  const { theme } = await decodeTheme(await handmade({
    name: '  x'.repeat(200), colors: { accent: 'red; background: url(https://malo)', ink: '#ABCDEF' },
    steps: 'raros', radius: 1e9, controlRadius: '3', font: 'x', channels: ['#112233', 'nada'], patterns: [],
  }));
  expect(theme.colors).toEqual({ ...BUILTIN.plum.colors, ink: '#abcdef' });
  expect(theme).toMatchObject({ steps: 'pills', radius: 32, controlRadius: BUILTIN.plum.controlRadius, font: 'system', images: {} });
  expect(theme.name.length).toBeLessThanOrEqual(60);
  expect(theme.channels).toEqual(Array(5).fill('#112233'));
  expect(theme.patterns).toEqual(BUILTIN.plum.patterns);
});

test('una imagen que falta, que no lo es o que es enorme se dice, no se calla', async () => {
  const images = { panel: { file: 'images/madera.png', fit: 'tile' } };
  expect((await decodeTheme(await handmade({ images }, { 'images/madera.png': PNG }))).theme.images).toEqual({ panel: { bytes: PNG, fit: 'tile' } });
  const huge = new Uint8Array(MAX_IMAGE + 1);
  huge.set(PNG);
  const bad: Record<string, Uint8Array<ArrayBuffer>>[] = [{}, { 'images/madera.png': text({}) }, { 'images/madera.png': huge }];
  for (const files of bad) {
    await expect(decodeTheme(await handmade({ images }, files))).rejects.toMatchObject({ image: 'images/madera.png' });
  }
  await expect(decodeTheme(text({}).buffer)).rejects.toThrow();
});

test('el entorno lleva el tema elegido, los mandos y los temas importados', async () => {
  const env = { embedSamples: true, compression: 'deflate' as const, folders: [], songFolders: [], pluginFolders: [], browser: true, favorites: [], ghosts: true, follow: 'smooth' as const, overflow: false, notes: { names: 'letters' as const, middle: 5 as const, all: false }, rackSteps: 16, audio: {}, performance: { cores: 'auto' as const, smooth: 'auto' as const }, launcher: { every: 16 as const, pads: false }, midi: { cable: false, clock: false, touch: 'normal' as const, transpose: 0, links: [] }, record: { what: 'all' as const, metronome: false, beside: false, countIn: true, snap: 0 as const, bars: 0 as const, back: 'both' as const }, console: { clock: 'elapsed' as const, visualizer: 'off' as const }, assistant: { enabled: false, port: 7377 }, theme: 'my:Mío', presets: {}, knobs: 'arc' as const, themes: [mine()] };
  const { environment } = await decodeEnvironment(await (await encodeEnvironment(env)).arrayBuffer());
  expect(environment).toMatchObject(env);
  expect(findTheme(environment.theme, environment.themes)).toEqual(mine());
  // Si el elegido ya no está, el de fábrica.
  expect(findTheme('my:Otro', environment.themes)).toBe(BUILTIN.plum);
  expect(findTheme('toString', [])).toBe(BUILTIN.plum);
});
