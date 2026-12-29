import { expect, test } from 'vitest';
import { moveSong, Stage, type SetSong } from '../../src/core/setlist.ts';

const song = (name: string, auto?: true): SetSong => ({ name, source: new File([], name), ...(auto && { auto }) });
function stage(...songs: SetSong[]) {
  const log: string[] = [];
  const ready: string[] = [];
  const now = { playing: false, ended: false };
  const s = new Stage({
    load: async ({ name }) => {
      now.playing = now.ended = false;
      if (name === 'rota') throw new Error('no está');
      log.push(`pone ${name}`);
    },
    play: async () => { now.playing = true; log.push('suena'); },
    prepare: ({ name }) => { ready.push(name); },
    playing: () => now.playing, ended: () => now.ended, changed: () => {}, failed: (e) => log.push(e.message),
  });
  s.list = { songs, gap: 2 };
  return { s, log, ready, now, idle: async () => { while (s.loading) await Promise.resolve(); await new Promise((r) => { setTimeout(r); }); } };
}

test('al acabar una pasa a la siguiente: sola si va enlazada; si no, espera al pedal', async () => {
  const { s, log, now, idle } = stage(song('a'), song('b', true), song('c'));
  await s.go(0);
  expect(log).toEqual(['pone a']);
  await s.advance(0);
  s.tick(10);
  now.ended = true;
  s.tick(11);
  s.tick(12);
  expect(log).toEqual(['pone a', 'suena']);
  // Pasada la pausa.
  s.tick(13);
  await idle();
  expect(log.splice(0)).toEqual(['pone a', 'suena', 'pone b', 'suena']);
  s.tick(20);
  now.ended = true;
  s.tick(30);
  s.tick(33);
  await idle();
  expect(log.splice(0)).toEqual(['pone c']);
  expect(s.now!.name).toBe('c');
  s.tick(40);
  expect(now.playing).toBe(false);
  await s.advance(50);
  now.ended = true;
  s.tick(60);
  s.tick(63);
  // Tras la última, se acabó.
  expect(s.on).toBe(false);
});

test('la siguiente se prepara mientras suena la de antes, una sola vez, y otra si cambia el orden', async () => {
  const { s, ready } = stage(song('a'), song('b'), song('c'));
  await s.go(0);
  s.tick(0);
  await s.advance(1);
  s.tick(1.1);
  // Recién empezada, no: que nada le quite sitio.
  expect(ready).toEqual([]);
  s.tick(5);
  s.tick(6);
  expect(ready).toEqual(['b']);
  s.list = { ...s.list, songs: moveSong(s.list.songs, 1, 1) };
  s.tick(7);
  expect(ready).toEqual(['b', 'c']);
});

test('el pedal a media canción pasa a la siguiente, pero un rebote no', async () => {
  const { s, log } = stage(song('a'), song('b'));
  await s.go(0);
  await s.advance(5);
  await s.advance(5.3);
  expect(log).toEqual(['pone a', 'suena']);
  await s.advance(20);
  expect(log.splice(0)).toEqual(['pone a', 'suena', 'pone b', 'suena']);
  s.tick(20.1);
  await s.advance(20.4);
  await s.advance(40);
  // No hay otra: sigue la que suena.
  expect(log).toEqual([]);
});

test('empezada con su botón también cuenta, y volver la deja al principio', async () => {
  const { s, log, now } = stage(song('a'), song('b'));
  await s.go(1);
  now.playing = true;
  s.tick(1);
  await s.back();
  expect(log).toEqual(['pone b', 'pone b']);
  await s.back();
  expect(log.at(-1)).toBe('pone a');
});

test('una que no se puede abrir no para el concierto', async () => {
  const { s, log } = stage(song('a'), song('rota'), song('c'));
  await s.go(1, true);
  expect(log.splice(0)).toEqual(['no está']);
  await s.advance(9);
  expect(log).toEqual(['pone c', 'suena']);
});

test('las canciones se mueven en la lista sin perder la que suena', async () => {
  const { s } = stage(song('a'), song('b'), song('c'));
  await s.go(1);
  s.list = { ...s.list, songs: moveSong(s.list.songs, 1, 1) };
  expect(s.list.songs.map((x) => x.name)).toEqual(['a', 'c', 'b']);
  expect([s.at, s.next]).toEqual([2, undefined]);
  expect(moveSong(s.list.songs, 0, -1)).toEqual(s.list.songs);
});
