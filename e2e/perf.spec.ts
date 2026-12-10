/** Big-diagram smoke test with the real renderer: adds a 1,000-block page, pans and zooms for a few
 *  seconds and records how long a frame takes. CI runners draw with a software GPU, so the limits are
 *  generous: the test is there to catch a regression that makes big pages crawl (10× slower), and its
 *  numbers are attached to the report for trend-watching. */
import { expect, test } from '@playwright/test';

test('1,000 blocks stay responsive', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'measured on the desktop project only');
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en', flow: false }));
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
  const build = await page.evaluate(async () => {
    const h = (window as unknown as { __isodraw: { actions: { addStressTestPage(n: number): void } } }).__isodraw;
    const t0 = performance.now(); h.actions.addStressTestPage(1000);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return Math.round(performance.now() - t0);
  });
  const run = await page.evaluate(async () => {
    type R = { view: { x: number; y: number; zoom: number }; frameMs: number; drawsPerSec: number; lightMode: boolean };
    const r = (window as unknown as { __isodraw: { renderer: R } }).__isodraw.renderer;
    const samples: number[] = []; const t0 = performance.now(); let last = t0;
    while (performance.now() - t0 < 4000) {
      r.view.x += 6; r.view.zoom = .35 + .25 * Math.sin((performance.now() - t0) / 700);
      await new Promise((res) => requestAnimationFrame(res));
      const now = performance.now(); samples.push(now - last); last = now;
    }
    samples.sort((a, b) => a - b);
    return { frames: samples.length, median: Math.round(samples[samples.length >> 1]), p95: Math.round(samples[Math.floor(samples.length * .95)]), renderMs: Math.round(r.frameMs), lightMode: r.lightMode };
  });
  info.annotations.push({ type: 'perf', description: JSON.stringify({ buildMs: build, ...run }) });
  console.log('[perf] 1,000 blocks:', JSON.stringify({ buildMs: build, ...run }));
  expect(run.lightMode).toBe(true);
  expect(build).toBeLessThan(15_000);
  expect(run.median).toBeLessThan(400);
});
