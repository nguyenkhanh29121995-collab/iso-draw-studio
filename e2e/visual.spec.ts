/** Visual regression with the REAL three.js renderer: each scene from e2e/scenes.ts is loaded as the
 *  last-session document, rendered, and compared with the stored picture in
 *  e2e/visual.spec.ts-snapshots/. Catches things only visible on screen (an icon hidden by the sketch
 *  face, connectors swallowed by a hovered container, missing paper sheets, theme regressions).
 *
 *  First run / intended change: `npm run e2e:visual:update` (or the CI job with "update snapshots")
 *  writes new pictures; review and commit them. Baselines are rendered on Linux in CI — pictures made
 *  on macOS/Windows differ slightly, so generate them through CI. */
import { expect, test } from '@playwright/test';
import { SCENES } from './scenes';

type Hook = {
  renderer: { planeToScreen(x: number, y: number, z?: number): { x: number; y: number }; topHeight(id: string): number; host: HTMLElement };
  store: { getState(): { mode: '2d' | '3d'; pageId: string; doc: { pages: { id: string; nodes: { id: string; text: { title: string }; transform: { x: number; y: number; width: number; height: number } }[] }[] }; set(p: object): void } };
};

for (const scene of SCENES) {
  test(`visual · ${scene.name}`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'visual baselines are taken on the desktop project only');
    await page.setViewportSize({ width: 1280, height: 800 });
    const doc = scene.doc();
    await page.addInitScript(({ doc, theme }) => {
      localStorage.clear();
      localStorage.setItem('isodraw.e2e', '1');
      localStorage.setItem('isodraw.guideSeen', '1');
      // no connector flow / fps meter: nothing on screen may move between two frames
      localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en', theme, artStyle: 'paper', flow: false, fpsMeter: false, minimap: false, rulers: false }));
      localStorage.setItem('isodraw.recover', JSON.stringify({ ...doc, editorRecoveryAt: Date.now() }));
      localStorage.setItem('isodraw.lastProject', doc.id);
    }, { doc, theme: scene.theme ?? 'paper' });
    await page.goto('/');
    // the "recovered from last session" toast and hover tooltips come and go on their own timers
    await page.addStyleTag({ content: '.toast, .tip { display: none !important; }' });
    await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
    await page.evaluate(async (mode) => {
      const h = (window as unknown as { __isodraw: Hook }).__isodraw;
      h.store.getState().set({ mode, leftOpen: false, rightOpen: false, selection: new Set() });
      await document.fonts.ready;
    }, scene.mode);
    await page.waitForTimeout(scene.wait ?? 700); // camera fit + first frames
    if (scene.hover) {
      const at = await page.evaluate((title) => {
        const h = (window as unknown as { __isodraw: Hook }).__isodraw, s = h.store.getState();
        const n = s.doc.pages.find((p) => p.id === s.pageId)!.nodes.find((x) => x.text.title === title)!;
        const host = h.renderer.host.getBoundingClientRect(), t = n.transform;
        // a point inside the block, just below its top-left label area
        const q = h.renderer.planeToScreen(t.x + t.width * .5, t.y + t.height * .62, s.mode === '3d' ? h.renderer.topHeight(n.id) : 0);
        return { x: host.left + q.x, y: host.top + q.y };
      }, scene.hover);
      await page.mouse.move(at.x - 60, at.y - 60);
      await page.mouse.move(at.x, at.y, { steps: 8 });
      await page.waitForTimeout(700); // hover lift / preview delay
    }
    const target = scene.fullPage ? page : page.locator('.stage');
    await expect(target).toHaveScreenshot(scene.name + '.png', { maxDiffPixelRatio: 0.004, animations: 'disabled', caret: 'hide' });
  });
}
