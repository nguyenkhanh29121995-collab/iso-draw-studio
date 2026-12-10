/** v1.37.3: switching 3D ⇄ 2D froze the page for 200–300 ms (every shader was compiled again: the sun's shadows
 *  were switched with the mode, and the shaders of the mode just left were deleted with its blocks), and the camera
 *  tween then moved the whole frozen time at once, so the labels jumped ahead and glided back. */
import { expect, test } from '@playwright/test';

type GL = { info: { programs: { id: number }[] | null } };
type Win = { __isodraw: { renderer: { gl: GL; view: { el: number; goalEl: number } }; store: { getState(): { set(p: object): void } }; actions: { addStressTestPage(n: number): void } } };

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'renderer check: desktop project only');
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
  await page.evaluate(() => (window as unknown as Win).__isodraw.actions.addStressTestPage(40));
  await page.waitForTimeout(2000);
});

test('after one visit to each mode, switching compiles no shader', async ({ page }) => {
  const toggle = (mode: '2d' | '3d') => page.evaluate(async (mode) => {
    const h = (window as unknown as Win).__isodraw, before = new Set((h.renderer.gl.info.programs ?? []).map((p) => p.id));
    h.store.getState().set({ mode });
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    return (h.renderer.gl.info.programs ?? []).filter((p) => !before.has(p.id)).length;
  }, mode);
  await toggle('2d'); await page.waitForTimeout(600); await toggle('3d'); await page.waitForTimeout(600);
  expect(await toggle('2d')).toBe(0);
  await page.waitForTimeout(600);
  expect(await toggle('3d')).toBe(0);
});

test('a freeze at the switch does not make the camera jump ahead', async ({ page }) => {
  // a small view and page, so frames come at a normal pace even with a software GPU
  await page.setViewportSize({ width: 520, height: 400 });
  await page.evaluate(() => (window as unknown as Win).__isodraw.actions.addStressTestPage(3));
  await page.waitForTimeout(1500);
  const { steps, frameMs } = await page.evaluate(async () => {
    const h = (window as unknown as Win).__isodraw, v = h.renderer.view;
    let t0 = performance.now(); const gaps: number[] = [];
    for (let i = 0; i < 30; i++) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); gaps.push(n - t0); t0 = n; }
    gaps.sort((a, b) => a - b); const frameMs = gaps[15];
    const el0 = v.el; h.store.getState().set({ mode: '2d' });
    const t = performance.now(); while (performance.now() - t < 280) { /* the freeze */ }
    const total = v.goalEl - el0, out: number[] = []; let last = el0;
    for (let i = 0; i < 3; i++) { await new Promise((r) => requestAnimationFrame(r)); out.push((v.el - last) / total); last = v.el; }
    return { steps: out, frameMs };
  });
  // a normal step moves 9 × the frame time (s) of what is left; after the freeze, at most 1.25 normal frames' worth.
  // 1.37.2 moved 45 % (the step for 50 ms, its cap) whatever the frame rate.
  test.skip(frameMs > 34, `frames too slow here to tell (${frameMs.toFixed(0)} ms)`);
  expect(steps[0]).toBeLessThanOrEqual(Math.min(1, 9 * 1.3 * frameMs / 1000) + .03);
});
