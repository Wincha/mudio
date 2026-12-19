import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

for (const id of ['native', 'worklet', 'tone', 'wasm'] as const) {
  test(`banco ${id}`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await page.waitForFunction(() => 'studio' in window);
    const r = await page.evaluate(async (id) => {
      const b = window.studio;
      const cpu = [];
      for (const voices of [32, 128, 256, 512]) cpu.push(await b.measureCpu(id, voices));
      return {
        cpu,
        latency: await b.measureLatency(id, 30),
        glitches: [await b.measureGlitches(id, 32, 2), await b.measureGlitches(id, 256, 2)],
      };
    }, id);
    const f = (x: number) => x.toFixed(2);
    console.log(`${id}
  CPU (% de un núcleo): ${r.cpu.map((c) => `${c.voices}v ${f(c.load * 100)}`).join(' · ')}
  Latencia al grafo ms: mediana ${f(r.latency.graphMs.median)} p95 ${f(r.latency.graphMs.p95)} máx ${f(r.latency.graphMs.max)}
  Latencia a la salida ms (estimada): mediana ${f(r.latency.outputMs.median)} p95 ${f(r.latency.outputMs.p95)} · base ${f(r.latency.baseLatencyMs)} salida ${f(r.latency.outputLatencyMs)}
  Con el hilo principal bloqueado 500 ms: ${r.glitches.map((g) => `${g.voices}v salto ${g.maxStep.toExponential(1)} pico ${f(g.peak)} retraso ${f(g.clockLagMs)} ms underruns ${g.underruns}`).join(' · ')}`);
    for (const g of r.glitches) {
      expect(g.peak).toBeGreaterThan(0.09);
      expect(g.maxStep).toBeLessThan(0.001);
    }
  });
}
