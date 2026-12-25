import { detectPitch } from '../core/pitch.ts';
import type { AudioSystem } from '../engines/audio-system.ts';
import { dropFrame, nextFrame } from './frames.ts';

/** Lo que se mira del micro de cada vez, en muestras. */
const WINDOW = 4096;

let system: Pick<AudioSystem, 'listen'> | undefined;
/** El sonido del programa, que es quien tiene los micros. */
export const useMic = (from: typeof system) => { system = from; };

/**
 * Escucha el micro sin que suene y da, en cada fotograma, la frecuencia de lo que oye, o nada. `late`, los segundos que
 * hace que se cantó. Rechaza si no hay micro o no hay permiso. Devuelve cómo soltarlo.
 */
export async function listenPitch(heard: (hz: number | undefined, late: number) => void, device = ''): Promise<() => void> {
  if (!system) throw new Error('Sin micro');
  const ear = await system.listen(device, WINDOW);
  const samples = new Float32Array(WINDOW);
  // Lo que se mide es el centro de la ventana.
  const late = ear.latency + WINDOW / 2 / ear.sampleRate;
  let frame = 0;
  const look = () => {
    ear.read(samples);
    heard(detectPitch(samples, ear.sampleRate)?.hz, late);
    frame = nextFrame(look);
  };
  look();
  return () => {
    dropFrame(frame);
    ear.close();
  };
}

export const MIC_ICON = '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
