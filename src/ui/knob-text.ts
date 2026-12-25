import type { Knobs } from '../core/knobs.ts';
import { FORMAT } from './effects.ts';

/** Lo que vale un mando en ese lugar de su recorrido (de 0 a 1), como se lee en él: «110 BPM», «1.2 kHz», «40 %». */
export function knobText(knobs: Knobs, id: string, fraction: number): string {
  const scale = knobs.scaleOf(id);
  return scale ? FORMAT[scale.unit](scale.at(fraction)) : `${Math.round(fraction * 100)} %`;
}
