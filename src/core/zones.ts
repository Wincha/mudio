/**
 * Un instrumento hecho de muchos samples: cada zona dice qué sample suena con qué teclas y con qué fuerza. Es lo que sale de
 * leer un SoundFont (`sf2.ts`) o un SFZ (`sfz.ts`), y lo que toca el motor (`multi.rs`).
 */
export interface Zone {
  /** Su lugar en `samples`. */
  sample: number;
  keyLow: number;
  keyHigh: number;
  /** De 1 a 127. */
  velocityLow: number;
  velocityHigh: number;
  /** La tecla a la que suena como se grabó, y lo que se desvía, en centésimas. */
  root: number;
  tune: number;
  /** Centésimas que sube cada tecla: 100, lo normal; 0, siempre el mismo tono. */
  tracking: number;
  /** En dB. */
  gain: number;
  /** De -1 a 1. */
  pan: number;
  /** Trozo del sample, en muestras. */
  start: number;
  end: number;
  /** `held`, mientras dure la tecla; `on`, también al soltarla. */
  loop: 'off' | 'on' | 'held';
  loopStart: number;
  loopEnd: number;
  /** En segundos; el sostenido, de 0 a 1. */
  delay: number;
  attack: number;
  hold: number;
  decay: number;
  sustain: number;
  release: number;
  /** En Hz; sin él, abierto. Y su resonancia, en dB. */
  cutoff?: number;
  resonance: number;
  /** Las de un mismo grupo se cortan entre ellas: un charles abierto y uno cerrado. Cero, ninguno. */
  group: number;
  /** De cuántas se turna, y cuál es (desde 0): la misma nota no suena siempre igual. */
  turns: number;
  turn: number;
  /** Suena entera, aunque se suelte la tecla. */
  oneShot: boolean;
  /** El SFZ no dice nada de bucles: valen los que traiga el archivo. Solo hasta juntarlo con él (`sfzBank`). */
  fileLoop?: true;
}

export const ZONE: Zone = {
  sample: 0, keyLow: 0, keyHigh: 127, velocityLow: 1, velocityHigh: 127, root: 60, tune: 0, tracking: 100, gain: 0, pan: 0, start: 0, end: 0,
  loop: 'off', loopStart: 0, loopEnd: 0, delay: 0, attack: 0, hold: 0, decay: 0, sustain: 1, release: 0.01, resonance: 0, group: 0, turns: 1, turn: 0, oneShot: false,
};
