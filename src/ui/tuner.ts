import { SCOPE } from '../core/analyzer.ts';
import { readParams, type Effect } from '../core/effects.ts';
import { a4Of, centsOf, detectPitch, TunerReading } from '../core/pitch.ts';
import { tag } from '../i18n/index.ts';
import type { Control, ValueOptions } from './drag-value.ts';
import { noteName } from './piano.ts';

/** Lo que enseña la aguja a cada lado, en centésimas. */
const SPAN = 50;

/**
 * El tono general del proyecto, en centésimas: de él sale el La de la afinación. Lo lee y lo cambia `app.ts`, para que
 * el mando del afinador y el de la consola sean el mismo.
 */
export const tuning = { cents: 0, set(_cents: number): void {} };
const shown = new Set<() => void>();
/** Si el tono general cambia por otro lado, los afinadores abiertos lo enseñan. */
export const refreshTuner = () => shown.forEach((refresh) => refresh());

/** El La de la afinación, en Hz: el mando del afinador. */
export function tuningKnob(hint: (text: string) => void): ValueOptions {
  return {
    label: 'tuner.reference', min: 400, max: 480, reset: 440, step: 1, hint,
    get: () => Math.round(a4Of(tuning.cents)),
    change: (hz) => tuning.set(centsOf(hz)),
    format: (hz) => `${hz} Hz`,
  };
}

/** Avisa de los cambios del tono general a un mando mientras se ve. Devuelve cómo dejar de hacerlo. */
export function followTuning(refresh: () => void): () => void {
  shown.add(refresh);
  return () => shown.delete(refresh);
}

function div(className: string, ...children: Node[]): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  el.append(...children);
  return el;
}

const signed = (cents: number) => `${cents >= 0.5 ? '+' : cents <= -0.5 ? '−' : '±'}${Math.abs(Math.round(cents))} ct`;

const MIC = '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
/** Lo que mira el afinador del micro de cada vez. */
const WINDOW = 4096;

/**
 * El afinador del mixer: la nota de lo que pasa por su ranura (los dos lados juntos), en grande, y una aguja con cuánto
 * se desvía, en verde dentro del margen. Debajo, la frecuencia y el desvío en número. Con «Micro» escucha el micro en
 * vez de la pista, sin que suene.
 */
export function tunerScope(effect: Effect, ctx: BaseAudioContext): Control & { show(samples: Float32Array): void; close(): void } {
  const settings = () => readParams(effect.id, effect.params);
  const note = div('tuner-note');
  const zone = div('tuner-zone');
  const needle = div('tuner-needle');
  const scale = tag(div('tuner-scale', zone, div('tuner-center'), needle), 'label', 'tuner.offset');
  scale.setAttribute('role', 'meter');
  scale.setAttribute('aria-valuemin', String(-SPAN));
  scale.setAttribute('aria-valuemax', String(SPAN));
  const reading = div('tuner-reading');
  const status = div('tuner-status');
  status.hidden = true;
  const mic = document.createElement('button');
  mic.type = 'button';
  mic.className = 'tuner-mic';
  mic.innerHTML = MIC;
  mic.append(tag(document.createElement('span'), 'text', 'tuner.mic'));
  tag(mic, 'title', 'tuner.mic.tip');
  mic.setAttribute('aria-pressed', 'false');
  const el = div('tuner', note, scale, reading, status, mic);
  const state = new TunerReading();
  let painted = '';

  const paint = (hz: number | undefined) => {
    const { tolerance, smoothing } = settings();
    const r = state.update(hz, performance.now(), a4Of(tuning.cents), smoothing);
    zone.style.setProperty('--tolerance', String(tolerance / SPAN));
    const key = r ? `${r.note} ${r.cents.toFixed(1)} ${r.hz.toFixed(1)} ${tolerance}` : `- ${tolerance}`;
    if (key === painted) return;
    painted = key;
    el.classList.toggle('heard', !!r);
    el.classList.toggle('in-tune', !!r && Math.abs(r.cents) <= tolerance);
    note.textContent = r ? noteName(r.note) : '—';
    needle.style.setProperty('--at', String(r ? Math.max(-1, Math.min(1, r.cents / SPAN)) : 0));
    if (r) {
      scale.setAttribute('aria-valuenow', r.cents.toFixed(1));
      scale.setAttribute('aria-valuetext', signed(r.cents));
    } else {
      scale.removeAttribute('aria-valuenow');
      scale.removeAttribute('aria-valuetext');
    }
    reading.textContent = r ? `${r.hz.toFixed(1)} Hz · ${signed(r.cents)}` : '';
  };

  // El micro: se pide al pulsar, y se suelta al volver a pulsar o al cerrar la ventana.
  let listening = false;
  let release = () => {};
  const stopMic = () => {
    listening = false;
    release();
    release = () => {};
    mic.setAttribute('aria-pressed', 'false');
    status.hidden = true;
  };
  const startMic = async () => {
    listening = true;
    mic.setAttribute('aria-pressed', 'true');
    tag(status, 'text', 'tuner.asking');
    status.hidden = false;
    let stream: MediaStream;
    try {
      // Tal cual llega: sin quitar eco ni ruido ni igualar el volumen, que cambian el tono.
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      if (listening) tag(status, 'text', 'tuner.denied');
      return;
    }
    if (!listening) return stream.getTracks().forEach((track) => track.stop());
    const live = ctx as AudioContext;
    await live.resume();
    const source = live.createMediaStreamSource(stream);
    const analyser = live.createAnalyser();
    analyser.fftSize = WINDOW;
    source.connect(analyser);
    const samples = new Float32Array(WINDOW);
    status.hidden = true;
    let frame = 0;
    const look = () => {
      analyser.getFloatTimeDomainData(samples);
      paint(detectPitch(samples, live.sampleRate)?.hz);
      frame = requestAnimationFrame(look);
    };
    look();
    release = () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
    };
  };
  // Solo donde se oye: un contexto sin conexión no tiene micro.
  mic.hidden = !('createMediaStreamSource' in ctx);
  mic.onclick = () => (listening ? stopMic() : void startMic());

  const mono = new Float32Array(SCOPE);
  paint(undefined);
  return {
    el,
    refresh: () => { painted = ''; },
    show(samples) {
      if (listening) return;
      for (let i = 0; i < SCOPE; i++) mono[i] = (samples[i] + samples[SCOPE + i]) / 2;
      paint(detectPitch(mono, ctx.sampleRate)?.hz);
    },
    close: stopMic,
  };
}
