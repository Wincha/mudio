import * as bench from './bench.ts';
import { Channel } from '../core/channel.ts';
import { createKit } from '../core/kit.ts';
import { encodeBank } from '../core/bank.ts';
import { decodeSample } from '../core/decode.ts';
import { readSoundFont } from '../core/sf2.ts';
import { createInstrument } from '../core/instrument.ts';
import { defaultSampleFx } from '../core/sample-fx.ts';
import { encodeProject } from '../core/project-file.ts';
import { cropProject, freezeChannel, freezeTrack, renderNote, renderProject } from '../core/export.ts';
import { createEffect } from '../core/effects.ts';
import { defaultProject } from '../core/project-state.ts';
import { drawRetouched } from '../core/retouch.ts';
import { renderSample } from '../core/sample-renderer.ts';
import { Metronome } from '../core/metronome.ts';
import { Mixer } from '../core/mixer.ts';
import { Song } from '../core/song.ts';
import { keepTable } from '../core/own-tables.ts';
import { createSynth } from '../core/synth.ts';
import { synthPresets } from '../core/synth-presets.ts';
import { Transport } from '../core/transport.ts';
import { ENGINE_IDS } from '../engines/engine.ts';
import { createEngine } from '../engines/index.ts';
import { createMaster } from '../engines/worklet.ts';
import { openWindow } from '../ui/window.ts';

/** Las piezas sueltas, para los tests y para medir. La aplicación no carga nada de esto. */
const api = { ...bench, createEffect, encodeBank, readSoundFont, createInstrument, decodeSample, createEngine, ENGINE_IDS, Channel, Song, Transport, createKit, createMaster, Metronome, Mixer, openWindow, drawRetouched, renderSample, defaultSampleFx, encodeProject, cropProject, freezeChannel, freezeTrack, renderNote, renderProject, defaultProject, createSynth, synthPresets, keepTable };
declare global {
  interface Window { studio: typeof api }
}
window.studio = api;
