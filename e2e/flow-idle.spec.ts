/** v1.37.2: the connector flow must run on its own. In 1.37.0–1.37.1 the dots only moved while the pointer
 *  moved over the canvas (the hover lift was what made the frame draw them). Checked on a small page and on
 *  a large one (over 200 blocks, where the flow alone is drawn at 30 frames a second). */
import { expect, test } from '@playwright/test';

for (const blocks of [12, 400]) {
  test(`connector dots move with no pointer input (${blocks} blocks)`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'renderer check: desktop project only');
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.guideSeen', '1');
      localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en', flow: true }));
    });
    await page.goto('/');
    await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
    await page.evaluate((n) => (window as unknown as { __isodraw: { actions: { addStressTestPage(n: number): void } } }).__isodraw.actions.addStressTestPage(n), blocks);
    await page.waitForTimeout(2500);
    // the pointer stays off the canvas from here on
    const sample = () => page.evaluate(() => {
      const r = (window as unknown as { __isodraw: { renderer: { packetMesh?: { count: number; instanceMatrix: { array: Float32Array } } } } }).__isodraw.renderer;
      const m = r.packetMesh; if (!m || !m.count) return null;
      return Array.from(m.instanceMatrix.array.slice(12, 15)).concat(m.count);
    });
    const a = await sample();
    expect(a, 'packets are drawn').not.toBeNull();
    await page.waitForTimeout(600);
    const b = await sample();
    expect(b).not.toEqual(a);
    await page.waitForTimeout(600);
    const c = await sample();
    expect(c).not.toEqual(b);
  });
}
