import { CLIMB, nextPace, PACE_MAX, PACE_MIN, type Climb } from '../core/practice.ts';
import { t, tag, type Key } from '../i18n/index.ts';
import { checkButton, div, keyButton } from './dom.ts';
import { knob, labelled, lcd, type Control } from './drag-value.ts';
import { runJob } from './jobs.ts';
import { openWindow } from './window.ts';

export interface PracticeHost {
  hint(text: string): void;
  report(work: Promise<void>): void;
  /** De 0,25 a 1,5. Acaba cuando ya suena así. */
  setRate(rate: number): Promise<void>;
  /** Deja calculado lo que hará falta a esa. */
  prepare(rate: number): Promise<void>;
  bpm(): number;
  /** Lo que da vueltas. */
  what(): 'pattern' | 'range' | 'song';
  play(): void;
  closed(): void;
}
export interface Practice {
  /** Por qué paso de la vuelta va. */
  heard(index: number): void;
}

/** Lo último que se eligió, hasta que se recarga la página. */
let percent = 75;
let climb: Climb = { ...CLIMB };
let climbing = false;

/**
 * Tocar la canción a otra velocidad sin cambiarla, para estudiarla o cantarla encima; si se quiere, subiendo cada pocas vueltas.
 * Al cerrar la ventana vuelve a la suya.
 */
export function openPractice(host: PracticeHost): Practice {
  const { hint } = host;
  let open = true;
  let laps = 0;
  let last = -1;
  /** La que suena, y si se está cambiando: arrastrando llegan muchas, y solo cuenta la última. */
  let now = 100;
  let working: Promise<void> | undefined;
  const target = () => (open ? percent : 100);
  function sync(): Promise<void> {
    return working ??= runJob(t('practice.working'), async () => {
      while (now !== target()) {
        const to = target();
        await host.setRate(to / 100);
        now = to;
      }
    }).finally(() => {
      working = undefined;
      ahead();
    });
  }
  /** La que viene, ya calculada: tiene que entrar justo al dar la vuelta. */
  let ready: number | undefined;
  function ahead(): void {
    const next = open && climbing ? nextPace(percent, climb) : undefined;
    if (next === undefined || next === ready) return;
    void host.prepare(next / 100).then(() => { ready = next; }, () => {});
  }

  const controls: Control[] = [];
  const use = (c: Control) => {
    controls.push(c);
    return c.el;
  };
  const value = document.createElement('strong');
  const about = document.createElement('p');
  about.setAttribute('role', 'status');
  const more = div('line practice-climb');
  function show(): void {
    for (const c of controls) c.refresh();
    value.textContent = t('practice.now', { percent, bpm: Math.round(host.bpm() * percent) / 100 });
    more.hidden = !climbing;
    const next = climbing ? nextPace(percent, climb) : undefined;
    about.textContent = !climbing ? t(`practice.what.${host.what()}`)
      : next === undefined ? t('practice.there') : t('practice.lap', { lap: Math.min(laps + 1, climb.every), every: climb.every, next });
  }
  const put = (to: number) => {
    percent = Math.min(PACE_MAX, Math.max(PACE_MIN, Math.round(to)));
    laps = 0;
    show();
    host.report(sync());
  };
  const change = (to: Partial<Climb>) => {
    climb = { ...climb, ...to };
    laps = 0;
    show();
    ahead();
  };
  const field = (id: keyof Climb, label: Key, min: number, max: number, format: (v: number) => string) =>
    use(labelled(label, lcd({ label, min, max, reset: CLIMB[id], step: 1, hint, get: () => climb[id], change: (v) => change({ [id]: Math.round(v) }), format, short: format }, 'lcd')));
  more.append(
    field('every', 'practice.every', 1, 32, String), field('by', 'practice.by', 1, 50, (v) => `${v} %`), field('to', 'practice.to', PACE_MIN, PACE_MAX, (v) => `${v} %`));

  const speed = use(labelled('practice.speed', knob({
    label: 'practice.speed', min: PACE_MIN, max: PACE_MAX, reset: 100, step: 5, hint, get: () => percent, change: put, format: (v) => `${Math.round(v)} %`,
  })));
  const quick = div('practice-quick', ...[50, 75, 90, 100].map((v) => {
    const b = keyButton('practice.speed', () => put(v));
    b.removeAttribute('data-t');
    b.textContent = `${v} %`;
    return b;
  }));
  const el = div('tab-practice', div('line', speed, div('practice-now', value, quick)),
    use(checkButton('practice.climb', () => climbing, (on) => {
      climbing = on;
      laps = 0;
      show();
      ahead();
    })), more, about, div('melody-foot', keyButton('play', host.play, 'key primary')));
  openWindow({
    id: 'practice', title: () => t('practice'),
    tabs: [{ id: 'practice', label: () => t('practice'), icon: '', createGui: () => el }],
    onClose() {
      open = false;
      host.closed();
      host.report(sync());
    },
  });
  tag(value, 'title', 'practice.speed');
  put(percent);

  return {
    heard(index) {
      const back = index < last - 0.5;
      last = index;
      if (!back) return;
      laps++;
      const next = climbing ? nextPace(percent, climb) : undefined;
      // Si aún no está calculada, en la vuelta siguiente.
      if (next !== undefined && laps >= climb.every && ready === next && !working) return put(next);
      show();
    },
  };
}
