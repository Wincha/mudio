# Tests
> Tests

[← mudio](../README.md)

```sh
pnpm exec playwright install chromium firefox   # solo la primera vez / first time only
pnpm test
```

- Para probar el MIDI no hace falta ningún equipo: `tests/midi/fake-midi.ts` simula uno, por cable y por Bluetooth.
  > Testing MIDI needs no hardware: `tests/midi/fake-midi.ts` simulates a USB and Bluetooth device.
- Las pruebas que tocan en tiempo real (grabar y los equipos MIDI) van solas y al final: con la máquina cargada, el audio se queda atrás.
  > Tests that play in real time (recording and MIDI gear) run alone and last: on a busy machine, audio falls behind.
- `pnpm test:safari` pasa las del navegador en el motor de Safari, que es también el de la aplicación en macOS y Linux. Hace falta uno de esos dos sistemas (en Windows ese motor no tiene sonido) y `pnpm exec playwright install webkit`.
  > `pnpm test:safari` runs the browser tests on Safari's engine, which the macOS and Linux apps use too. It needs one of those two systems (on Windows that engine has no sound) and `pnpm exec playwright install webkit`.
- `/bench.html` es una página de desarrollo que compara motores de audio; `pnpm bench` hace las mismas medidas desde la consola.
  > `/bench.html` is a development page that compares audio engines; `pnpm bench` runs the same measurements from the command line.
