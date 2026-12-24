import { expect, test } from 'vitest';
import { History } from '../../src/core/history.ts';
import { accept } from '../../src/core/agreement.ts';
import { decodeProject, encodeProject, SONG_HEAD, songInfo } from '../../src/core/project-file.ts';
import { defaultProject, packNote, PROJECT_VERSION, readProject, unpackNote } from '../../src/core/project-state.ts';
import { NO_NOTE_FX } from '../../src/core/note-fx.ts';
import { openZip, zip } from '../../src/core/zip.ts';

test('deshacer y rehacer recorren los cambios, y un cambio nuevo olvida lo deshecho', () => {
  const h = new History('a');
  expect([h.canUndo, h.canRedo]).toEqual([false, false]);
  h.push('b', 2);
  h.push('b', 2);
  h.push('c', 3);
  // Al deshacer se enseña el patrón donde se hizo el cambio que se quita.
  expect(h.undo()).toEqual({ state: 'b', pattern: 3 });
  expect(h.undo()).toEqual({ state: 'a', pattern: 2 });
  expect(h.undo()).toBeUndefined();
  expect(h.redo()).toEqual({ state: 'b', pattern: 2 });
  h.push('d', 1);
  expect([h.canUndo, h.canRedo, h.state]).toEqual([true, false, 'd']);
});

test('el historial tiene un límite', () => {
  const h = new History('0');
  for (let i = 1; i <= 500; i++) h.push(String(i), 1);
  let steps = 0;
  while (h.undo()) steps++;
  expect(steps).toBe(200);
});

const project = () => {
  const p = defaultProject();
  p.channels[0].color = '#ff8800';
  p.channels[1].sample = 'abc';
  p.patterns[0].notes[p.channels[0].id] = [[0, 0, 60, 0, 0.78, 0], [1 / 3, 2.5, 64, -20, 0.5, 1]];
  p.clips.push({ pattern: p.patterns[0].id, track: 3, start: 16, length: 8 });
  p.mode = 'song';
  return p;
};

test('un proyecto se guarda en un archivo con sus samples y vuelve igual', async () => {
  const bytes = new Uint8Array([1, 2, 3, 250]).buffer;
  const agreement = accept('es');
  // Dos sonidos distintos pueden llamarse igual, y un nombre puede no valer como archivo.
  const samples = [{ id: 'abc', name: 'caja ñ.wav', bytes }, { id: 'd', name: 'caja ñ.wav', bytes: new ArrayBuffer(9) }, { id: 'e', name: '../a:b.wav', bytes }];
  const file = await (await encodeProject(project(), samples, [], { agreement, compression: 'deflate' })).arrayBuffer();
  const back = await decodeProject(file);
  expect(back.project).toEqual(project());
  expect(back.samples).toEqual(samples);
  expect(back.agreement).toEqual(agreement);
  expect(back.newer).toBe(false);
  // Es un ZIP normal: se puede abrir con cualquier programa y sacar los sonidos.
  expect([...openZip(new Uint8Array(file)).keys()])
    .toEqual(['manifest.json', 'project.json', 'samples/1 caja ñ.wav', 'samples/2 caja ñ.wav', 'samples/3 .._a_b.wav']);
});

test('el título, el autor y el género se leen del principio del archivo, sin abrir lo demás', async () => {
  const info = { title: 'Mi tema', author: 'Yo', genre: 'Techno', comments: 'Largo', url: 'https://ejemplo.org' };
  const big = [{ id: 's', name: 'grande.wav', bytes: new ArrayBuffer(200000) }];
  const song = await encodeProject({ ...project(), info }, big, [], { compression: 'deflate' });
  expect(await songInfo(song.slice(0, SONG_HEAD))).toEqual({ title: 'Mi tema', author: 'Yo', genre: 'Techno' });
  expect((await decodeProject(await song.arrayBuffer())).project.info).toEqual(info);
  // Sin información, de antes del contenedor o que no es un proyecto: nada.
  expect(await songInfo(await encodeProject(project(), [], [], { compression: 'store' }))).toEqual({});
  expect(await songInfo(new Blob(['WSTUDIO1', new Uint8Array(40)]))).toEqual({});
  expect(await songInfo(new Blob([]))).toEqual({});
});

test('los proyectos de antes, que no eran un ZIP, se siguen abriendo', async () => {
  const json = new TextEncoder().encode(JSON.stringify({ project: project(), samples: [{ id: 'abc', name: 'x.wav', size: 3 }] }));
  const size = new Uint8Array(new Uint32Array([json.length]).buffer);
  const old = await new Blob(['WSTUDIO1', size, json, new Uint8Array([7, 8, 9])]).arrayBuffer();
  const back = await decodeProject(old);
  expect(back.project).toEqual(project());
  expect(back.samples).toEqual([{ id: 'abc', name: 'x.wav', bytes: new Uint8Array([7, 8, 9]).buffer }]);
  expect(back.agreement).toBeUndefined();
  await expect(decodeProject(old.slice(0, -1))).rejects.toThrow();
});

test('un archivo que no es un proyecto, o está cortado, se rechaza', async () => {
  const good = await (await encodeProject(project(), [{ id: 'abc', name: 'x.wav', bytes: new ArrayBuffer(50) }], [], { agreement: accept('es'), compression: 'store' })).arrayBuffer();
  for (const bad of [new TextEncoder().encode('hola, no soy un proyecto').buffer, new ArrayBuffer(0), good.slice(0, 40), good.slice(0, -10)]) {
    await expect(decodeProject(bad)).rejects.toThrow();
  }
  // Un ZIP cualquiera tampoco.
  await expect(decodeProject(await (await zip([{ name: 'a', bytes: new Uint8Array(3) }])).arrayBuffer())).rejects.toThrow();
});

test('un proyecto de antes del mezclador se abre con las pistas de fábrica', () => {
  const { mixer: _, ...old } = project();
  expect(readProject({ ...old, version: 1 })).toEqual(project());
});

test('los valores de un archivo ajeno se corrigen o se rechazan', () => {
  const bad = JSON.parse(JSON.stringify(project()));
  bad.channels[0].color = 'red; background: url(http://x)';
  bad.channels[0].volume = 900;
  bad.channels[0].params.envelope.attack = 'mucho';
  bad.clips[0].track = -5;
  bad.clips.push({ pattern: 77, track: 0, start: 0 });
  bad.patterns[0].notes[99] = [[0, 0, 60, 0, 1, 0]];
  bad.mixer = [{ track: 900, volume: 50, pan: 'x', color: 'url(x)' }];
  const p = readProject(bad);
  expect(p.mixer).toEqual([{ track: 125, name: '', color: undefined, volume: 1.25, pan: 0, muted: false, separation: 0, swapped: false, inverted: false, sends: [{ track: 0, level: 1 }], effects: [] }]);
  expect(p.channels[0]).toMatchObject({ color: undefined, volume: 1 });
  expect(p.channels[0].params.envelope.attack).toBe(0.02);
  // Los clips y las notas de algo que no existe se descartan.
  expect(p.clips).toEqual([{ pattern: 1, track: 0, start: 16, length: 8 }]);
  expect(Object.keys(p.patterns[0].notes)).toEqual(['1']);
  expect(() => readProject({ ...bad, patterns: [] })).toThrow();
  expect(() => readProject({ ...bad, version: PROJECT_VERSION + 1 })).toThrow(/versión/);
  expect(() => readProject(null)).toThrow();
});

test('el swing y los tiempos de cada canal se leen dentro de sus límites, y sin ellos todo va recto', () => {
  const base = defaultProject();
  const p = readProject({ ...base, swing: 3, channels: [
    { ...base.channels[0], time: { swing: 2, shift: 0.5, gate: 100 } },
    { ...base.channels[1], time: { swing: 0.3, shift: -1, gate: 'x' } },
    { ...base.channels[2], time: undefined },
  ] });
  expect(p.swing).toBe(1);
  expect(p.channels.map((c) => c.time)).toEqual([{ swing: 1, shift: 0.5, gate: 8 }, { swing: 0.3, shift: 0 }, { swing: 1, shift: 0 }]);
  expect(readProject({ ...base, swing: undefined }).swing).toBe(0);
});

test('el arpegiador, el eco y el seguimiento de cada canal se guardan, y sin ellos van apagados', () => {
  const base = defaultProject();
  const arp = { mode: 'upDown', time: 0.5, gate: 0.8, range: 2, repeat: 1 };
  const p = readProject({ ...base, channels: [{ ...base.channels[0], noteFx: { arp } }, { ...base.channels[1], noteFx: undefined }] });
  expect(p.channels[0].noteFx.arp).toEqual(arp);
  expect(p.channels[0].noteFx.echo.count).toBe(0);
  expect(p.channels[1].noteFx).toEqual(NO_NOTE_FX);
});

test('la posición de las ventanas y del rack va con el proyecto, y lo que no valga se queda fuera', () => {
  const base = defaultProject();
  expect(readProject(base).windows).toBeUndefined();
  const windows = { rack: { left: 24, top: 80, width: 0 }, mixer: { left: 300, top: 120.5, width: 705 } };
  expect(readProject({ ...base, windows }).windows).toEqual(windows);
  const bad = { ...windows, roto: { left: 'x', top: 1, width: 2 }, lejos: { left: 1e9, top: 0, width: 0 }, nada: null };
  expect(readProject({ ...base, windows: bad }).windows).toEqual(windows);
  expect(readProject({ ...base, windows: 'no' }).windows).toBeUndefined();
});

test('la duración fijada de un patrón se guarda, y la que no vale se queda en automática', () => {
  const base = defaultProject();
  const [first] = base.patterns;
  const read = (length: unknown) => readProject({ ...base, patterns: [{ ...first, length }] }).patterns[0].length;
  expect(read(undefined)).toBeUndefined();
  expect(read(12)).toBe(12);
  expect(read(0)).toBeUndefined();
  expect(read(1e6)).toBeUndefined();
  expect(read(6.5)).toBeUndefined();
  expect(read('16')).toBeUndefined();
});

test('los clips silenciados o cortados y las pistas con nombre se guardan, y lo que no vale se queda fuera', () => {
  const base = defaultProject();
  const read = (clip: object) => readProject({ ...base, clips: [{ pattern: 1, track: 0, start: 0, ...clip }] }).clips[0];
  expect(read({ muted: true, offset: 6, length: 10 })).toEqual({ pattern: 1, track: 0, start: 0, muted: true, offset: 6, length: 10 });
  expect(read({ muted: 'sí', offset: -3 })).toEqual({ pattern: 1, track: 0, start: 0 });
  expect(read({ offset: 0 })).toEqual({ pattern: 1, track: 0, start: 0 });
  const tracks = (tracks: unknown) => readProject({ ...base, tracks } as never).tracks;
  expect(tracks([{ track: 2, name: 'Bajos', color: '#336699' }, { track: 4, name: '', color: 'rojo' }, { track: 300, name: 'x' }, { track: 1, name: 'Voces' }]))
    .toEqual([{ track: 2, name: 'Bajos', color: '#336699' }, { track: 1, name: 'Voces' }]);
  expect(tracks(undefined)).toEqual([]);
});

test('la información del proyecto es opcional: solo se guarda lo que tenga texto, y con su límite', () => {
  const base = defaultProject();
  expect(base.info).toEqual({});
  const read = (info: unknown) => readProject({ ...base, info } as never).info;
  const full = { title: 'Mi tema', author: 'Yo', genre: 'Techno', comments: 'Línea 1\nLínea 2', url: 'https://ejemplo.org' };
  expect(read(full)).toEqual(full);
  expect(read({ title: '', author: 7, genre: 'House', other: 'x' })).toEqual({ genre: 'House' });
  expect(read({ comments: 'x'.repeat(20000) }).comments).toHaveLength(10000);
  expect(read({ title: 't'.repeat(900) }).title).toHaveLength(500);
  expect(read(undefined)).toEqual({});
  expect(read('nada')).toEqual({});
});

test('el antichasquido de cada sample se guarda, y sin él solo se suaviza el final, como sonaba', () => {
  const state = defaultProject();
  expect(state.channels[0].params.declick).toBe('out');
  state.channels[0].params = { ...state.channels[0].params, declick: 'smooth' };
  state.channels[1].params = { ...state.channels[1].params, declick: 'otro' as never };
  const { declick: _, ...old } = state.channels[2].params;
  state.channels[2].params = old as never;
  const { channels } = readProject(JSON.parse(JSON.stringify(state)));
  expect(channels.slice(0, 3).map((c) => c.params.declick)).toEqual(['smooth', 'out', 'out']);
});

test('la zona de teclas se guarda, y sin ella o al revés suenan todas', () => {
  const state = defaultProject();
  const zone = (keyFrom: unknown, keyTo: unknown) => ({ ...state.channels[0].params, keyFrom, keyTo }) as never;
  state.channels[0].params = zone(48, 72);
  state.channels[1].params = zone(80, 20);
  const { keyFrom: _, keyTo: __, ...old } = state.channels[2].params;
  state.channels[2].params = old as never;
  state.channels[3].params = zone(-5, 300);
  const { channels } = readProject(JSON.parse(JSON.stringify(state)));
  expect(channels.map((c) => [c.params.keyFrom, c.params.keyTo])).toEqual([[48, 72], [0, 127], [0, 127], [0, 127]]);
});

test('el tono general y si cada canal lo sigue se guardan; sin ellos, a cero y siguiéndolo', () => {
  const state = defaultProject();
  expect([state.pitch, state.channels[0].params.mainPitch]).toEqual([0, true]);
  state.pitch = -300;
  state.channels[0].params = { ...state.channels[0].params, mainPitch: false };
  const { mainPitch: _, ...old } = state.channels[1].params;
  state.channels[1].params = old as never;
  const back = readProject(JSON.parse(JSON.stringify(state)));
  expect([back.pitch, back.channels[0].params.mainPitch, back.channels[1].params.mainPitch]).toEqual([-300, false, true]);
  const { pitch: __, ...before } = state;
  expect(readProject({ ...before }).pitch).toBe(0);
  expect(readProject({ ...state, pitch: 5000 }).pitch).toBe(1200);
});

test('la probabilidad de una nota se guarda solo si no es segura, y se corrige', () => {
  const note = { start: 0, length: 0, note: 60, fine: 0, velocity: 0.78, pan: 0 };
  expect(packNote(note)).toHaveLength(6);
  expect(packNote({ ...note, chance: 1 })).toHaveLength(6);
  expect(unpackNote(packNote({ ...note, chance: 0.4 }))).toEqual({ ...note, chance: 0.4 });
  const p = defaultProject();
  p.patterns[0].notes[p.channels[0].id] = [[0, 0, 60, 0, 0.78, 0, 0.4], [1, 0, 60, 0, 0.78, 0, 7], [2, 0, 60, 0, 0.78, 0, -1]] as never;
  const read = readProject(JSON.parse(JSON.stringify(p))).patterns[0].notes[p.channels[0].id].map(unpackNote);
  expect(read.map((n) => n.chance)).toEqual([0.4, undefined, 0]);
});

test('un canal de vídeo se guarda con sus ajustes corregidos, y uno que no existe se queda en canal normal', () => {
  const base = defaultProject();
  const p = readProject({ ...base, channels: [
    { ...base.channels[0], visual: { id: 'scope', params: { hue: 2, trail: 0.5, gain: 'x' } } },
    { ...base.channels[1], visual: { id: 'nada', params: {} } },
  ] });
  expect(p.channels[0].visual).toEqual({ id: 'scope', params: { hue: 1, trail: 0.5, gain: 0.5 } });
  expect(p.channels[1].visual).toBeUndefined();
});

test('una nota que desliza se guarda, con lo suyo delante, y lo que no sea un 1 no lo es', () => {
  const note = { start: 1, length: 2, note: 60, fine: 0, velocity: 0.8, pan: 0 };
  expect(unpackNote(packNote({ ...note, slide: true }))).toEqual({ ...note, slide: true });
  expect(unpackNote(packNote({ ...note, slide: true, chance: 0.5, text: 'la' }))).toEqual({ ...note, slide: true, chance: 0.5, text: 'la' });
  const state = defaultProject();
  const id = state.channels[0].id;
  state.patterns[0].notes = { [id]: [packNote({ ...note, slide: true }), [1, 2, 60, 0, 0.8, 0, 1, '', 'x'] as never] };
  expect(readProject(JSON.parse(JSON.stringify(state))).patterns[0].notes[id].map((n) => unpackNote(n).slide)).toEqual([true, undefined]);
});
