/** v1.36: switching 2D → 3D, a label outside its block (the pills under the hash-ring nodes) used to
 *  jump off the block and slide back while the camera tilted. Now it stays visible and glides from its
 *  2D place to its 3D place in step with the camera: no jump at the switch, never moving away. */
import { expect, test } from '@playwright/test';
import { ready } from './helpers';

test('outside labels glide from their 2D place to their 3D place, always visible', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'one viewport is enough');
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Skip' }).click({ timeout: 3000 }).catch(() => undefined);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): Promise<void> } } }).__isodraw.actions.newPageFromTemplate('sim-ring-queue'));
  await page.waitForTimeout(1500);
  await page.keyboard.press('3'); // the sample opens in 3D: go to 2D first
  await page.waitForTimeout(1500);
  const track = page.evaluate(() => new Promise<{ mode: string; rows: { id: string; dx: number; dy: number; op: number }[] }[]>((done) => {
    type V = { clone(): V; setY(y: number): V; applyMatrix4(m: unknown): V; project(c: unknown): V; x: number; y: number };
    type Entry = { group: { position: V; parent: { matrixWorld: unknown } }; top: number; label?: { element: HTMLElement } };
    const r = (window as unknown as { __isodraw: { renderer: { nodes: Map<string, Entry>; camera: unknown; css: { domElement: HTMLElement }; state: { mode: string } } } }).__isodraw.renderer;
    const frames: { mode: string; rows: { id: string; dx: number; dy: number; op: number }[] }[] = []; const t0 = performance.now();
    const tick = () => {
      const host = r.css.domElement.getBoundingClientRect();
      const rows = [];
      for (const [id, e] of r.nodes) {
        const el = e.label?.element.firstElementChild as HTMLElement | undefined;
        if (!el || !el.offsetWidth || !/pos-(below|above)/.test(el.className)) continue;
        const p = e.group.position.clone().setY(e.top).applyMatrix4(e.group.parent.matrixWorld).project(r.camera);
        const lr = el.getBoundingClientRect();
        rows.push({ id, dx: lr.x + lr.width / 2 - (host.x + (p.x + 1) / 2 * host.width), dy: lr.y + lr.height / 2 - (host.y + (1 - p.y) / 2 * host.height), op: Number(getComputedStyle(el).opacity) });
      }
      frames.push({ mode: r.state.mode, rows });
      if (performance.now() - t0 < 2500) requestAnimationFrame(tick); else done(frames);
    };
    requestAnimationFrame(tick);
  }));
  await page.waitForTimeout(100);
  await page.keyboard.press('3'); // → 3D
  const frames = await track;
  const last = frames[frames.length - 1];
  expect(last.mode).toBe('3d');
  expect(last.rows.length).toBeGreaterThan(0);
  const lastFlat = [...frames].reverse().find((f) => f.mode === '2d')!;
  const turned = frames.filter((x) => x.mode === '3d');
  for (const end of last.rows) {
    const path = turned.map((f) => f.rows.find((r) => r.id === end.id)).filter((r): r is NonNullable<typeof r> => !!r);
    const before = lastFlat.rows.find((r) => r.id === end.id)!;
    // never hidden
    for (const r of path) expect(r.op, `label ${end.id} faded`).toBe(1);
    // no jump at the switch: the first 3D frame starts where the 2D label was
    expect(Math.hypot(path[0].dx - before.dx, path[0].dy - before.dy), `label ${end.id} jumped at the switch`).toBeLessThan(8);
    // no "out and back": the distance to its final place only shrinks
    const gap = path.map((r) => Math.hypot(r.dx - end.dx, r.dy - end.dy));
    for (let i = 1; i < gap.length; i++) expect(gap[i], `label ${end.id} moved away from its place`).toBeLessThanOrEqual(gap[i - 1] + 1.5);
    expect(gap[gap.length - 1]).toBeLessThan(1);
  }
});
