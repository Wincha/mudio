// Voces grabadas de las canciones de fábrica. Se bajan al abrir la canción, y se guardan por nombre, como los de `kit.ts`.
// De dónde sale cada una y con qué licencia, en `public/lighthouse-notice.txt`, que va con la web.

export const RECORDINGS = {
  /** «El faro», entera: montada con trozos de frases leídas de la voz `slt` de CMU ARCTIC. Empieza en el paso 64. */
  Lighthouse: { url: new URL('../assets/lighthouse.flac', import.meta.url), seconds: 45.488 },
};

/** El archivo de una, si la hay. */
export async function recording(name: string): Promise<ArrayBuffer | undefined> {
  if (!Object.hasOwn(RECORDINGS, name)) return undefined;
  const answer = await fetch(RECORDINGS[name as keyof typeof RECORDINGS].url);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  return answer.arrayBuffer();
}
