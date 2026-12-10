/** v1.39.3: the canvas looked skewed after Claude (MCP) worked across pages — a page's saved camera was put back
 *  with its 3D angle while the canvas was in 2D, or half-way through a tilt — and titles slid past their place
 *  and back on 3D → 2D after a zoom (their plan slots were measured at another zoom). */
import { expect, test } from '@playwright/test';

type View = { el: number; az: number; goalEl: number; goalAz: number; zoom: number; goal: unknown };
type Win = { __isodraw: {
  renderer: { view: View };
  store: { getState(): { set(p: object): void; setPage(id: string): void; pageId: string; mode: string } };
  actions: { addStressTestPage(n: number): void } } };
const TOP_EL = Math.PI / 2 - 0.0012;

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'renderer check: desktop project only');
  await page.setViewportSize({ width: 900, height: 600 });
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.e2e', '1'); localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as unknown as { __isodraw?: unknown }).__isodraw);
  await page.evaluate(() => (window as unknown as Win).__isodraw.actions.addStressTestPage(12));
  await page.waitForTimeout(1500);
});

const frames = (page: import('@playwright/test').Page, n: number) => page.evaluate(async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => requestAnimationFrame(r)); }, n);

test('going between pages, the camera angle always matches the 2D / 3D the canvas shows', async ({ page }) => {
  // (a page remembers its own 2D / 3D: whichever it comes back in, the camera must agree with it)
  const h = () => page.evaluate(() => { const w = (window as unknown as Win).__isodraw, v = w.renderer.view; return { el: v.el, goalEl: v.goalEl, mode: w.store.getState().mode }; });
  const agrees = (s: { el: number; goalEl: number; mode: string }) => {
    expect(s.goalEl).toBeCloseTo(s.el, 4);
    if (s.mode === '2d') expect(s.el).toBeCloseTo(TOP_EL, 3); else expect(s.el).toBeLessThan(1.2);
  };
  const first = await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().pageId);
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '3d' }));
  await page.waitForTimeout(1200);
  // another page (Claude adding one and the view following it), then 2D there
  await page.evaluate(() => (window as unknown as Win).__isodraw.actions.addStressTestPage(4));
  await page.waitForTimeout(800);
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '2d' }));
  await page.waitForTimeout(1200);
  await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), first);
  await frames(page, 3);
  agrees(await h());
  // the first page in 2D now, back to the other one (left in 2D), then the first again
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '2d' }));
  await page.waitForTimeout(1200);
  const second = await page.evaluate((first) => { const s = (window as unknown as Win).__isodraw.store.getState() as unknown as { doc: { pages: { id: string }[] } }; return s.doc.pages.find((p) => p.id !== first)!.id; }, first);
  for (const id of [second, first, second]) {
    await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), id);
    await frames(page, 3);
    agrees(await h());
  }
  // a camera saved in 3D, shown on a page that is now 2D: flat, not tilted
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '3d' }));
  await page.waitForTimeout(1200);
  await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), first);
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '2d' }));
  await page.waitForTimeout(1200);
  await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), second);
  await frames(page, 3);
  agrees(await h());
});

test('a page left mid-tilt does not come back half-tilted', async ({ page }) => {
  const first = await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().pageId);
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '3d' }));
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window as unknown as Win).__isodraw.actions.addStressTestPage(4));
  await page.waitForTimeout(800);
  const second = await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().pageId);
  await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), first);
  await page.waitForTimeout(600);
  // switch to 2D and leave the page two frames later, while the camera still tilts
  await page.evaluate(async (second) => {
    const s = (window as unknown as Win).__isodraw.store.getState();
    s.set({ mode: '2d' });
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    s.setPage(second);
  }, second);
  await page.waitForTimeout(1200);
  await page.evaluate((id) => (window as unknown as Win).__isodraw.store.getState().setPage(id), first);
  await frames(page, 2);
  const v = await page.evaluate(() => { const v = (window as unknown as Win).__isodraw.renderer.view; return { el: v.el, goalEl: v.goalEl }; });
  expect(v.el).toBeCloseTo(TOP_EL, 3);
  expect(v.goalEl).toBeCloseTo(TOP_EL, 3);
});

test('titles glide straight to their 2D place after a zoom in 3D (no slide past and back)', async ({ page }) => {
  // a crowded page: icon blocks close together with long titles below, so titles must dodge each other
  await page.evaluate(() => {
    const w = window as unknown as { __isodraw: { actions: { newPage(): void; addShape(type: string, at: { x: number; y: number }, extra: object): unknown } } };
    w.__isodraw.actions.newPage();
    for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++)
      w.__isodraw.actions.addShape('server', { x: c * 150, y: r * 130 }, { text: { title: `Web server ${r * 5 + c + 1} — application tier` } });
  });
  await page.evaluate(() => (window as unknown as Win).__isodraw.store.getState().set({ mode: '3d' }));
  await page.waitForTimeout(1500);
  // zoom a little in 3D: the 3D slots are kept (within 15 %), the glide must measure at this zoom
  await page.evaluate(() => { const v = (window as unknown as Win).__isodraw.renderer.view; v.zoom *= 0.88; v.goal = null; });
  await page.waitForTimeout(800);
  const track = await page.evaluate(async () => {
    const h = (window as unknown as Win).__isodraw;
    const read = () => Object.fromEntries([...document.querySelectorAll<HTMLElement>('[data-title-x]')].map((el, i) => [el.closest('[data-id]')?.getAttribute('data-id') ?? String(i), [Number(el.dataset.titleX), Number(el.dataset.titleY)]]));
    h.store.getState().set({ mode: '2d' });
    const out: Record<string, number[]>[] = [];
    for (let i = 0; i < 70; i++) { await new Promise((r) => requestAnimationFrame(r)); out.push(read()); }
    return out;
  });
  const last = track[track.length - 1];
  const ids = Object.keys(last);
  expect(ids.length).toBeGreaterThan(0);
  let worst = 0, who = '';
  for (const id of ids) {
    const d = track.map((f) => (f[id] ? Math.hypot(f[id][0] - last[id][0], f[id][1] - last[id][1]) : NaN)).filter(Number.isFinite);
    for (let i = 1; i < d.length; i++) if (d[i] - d[i - 1] > worst) { worst = d[i] - d[i - 1]; who = id; }
  }
  // a title only ever gets closer to where it ends (a pixel of rounding allowed)
  if (process.env.E2E_DEBUG) console.log('LABELS', ids.length, 'WORST', worst.toFixed(2), who, JSON.stringify(Object.values(last).slice(0, 20)));
  expect(worst, `title ${who} moved away from its final place by ${worst.toFixed(1)} px`).toBeLessThanOrEqual(2);
});
