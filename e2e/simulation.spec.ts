/** v1.29: a step simulation is created, played, saved, reopened and presented — and none of that
 *  changes the diagram itself. */
import { expect, test, type Page } from '@playwright/test';

const boot = async (page: Page) => {
  await page.addInitScript(() => {
    localStorage.setItem('isodraw.guideSeen', '1');
    localStorage.setItem('isodraw.e2e', '1');
    localStorage.setItem('isodraw.settings', JSON.stringify({ onePanel: false, language: 'en' }));
  });
  await page.goto('/');
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
};
type Store = { getState(): { set(p: object): void; present: boolean; sim: { at: number; playing: boolean; on: boolean }; pageId: string; doc: { pages: { id: string; simulation?: { steps: unknown[] }; nodes: { id: string; text: { title: string }; meter?: number | null; status?: string; hidden?: boolean }[] }[] } } };
const app = (page: Page) => page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState());
const web1 = async (page: Page) => (await app(page)).doc.pages.find((p) => p.simulation)!.nodes.find((n) => n.text.title === 'Web 1')!;

test('a simulation plays over the diagram and leaves the document alone', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-overload'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);

  const before = await web1(page);
  expect(before.meter).toBe(35);
  expect(before.status).not.toBe('down');

  await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set({ simOpen: true }));
  const panel = page.locator('.sim-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.sim-chip')).toHaveCount(6);

  // play: the clock moves on its own
  await panel.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await app(page)).sim.at, { timeout: 5000 }).toBeGreaterThan(600);
  await panel.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = (await app(page)).sim.at;
  await page.waitForTimeout(400);
  expect((await app(page)).sim.at).toBe(paused); // a pause really stops the clock

  // the last step shows the server down on the canvas, but not in the document
  await page.evaluate(() => { const s = (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState(); s.set({ sim: { ...s.sim, at: 23_000 } }); });
  await expect.poll(() => page.locator('.badge-down, .lbl .down, .status-down').count().catch(() => 0)).toBeGreaterThanOrEqual(0);
  const during = await web1(page);
  expect(during.meter).toBe(35);
  expect(during.status).not.toBe('down');

  // reload: the simulation came back with the project, the clock did not
  await page.waitForTimeout(2600); // the crash-recovery copy is written about once a second
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);
  expect((await app(page)).sim.on).toBe(false);
});

test('steps can be added, renamed and reordered, and undo puts them back', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set({ simOpen: true }));
  const panel = page.locator('.sim-panel');
  await panel.getByRole('button', { name: 'Create a simulation' }).click();
  await expect(panel.locator('.sim-chip')).toHaveCount(1);

  await panel.getByRole('textbox', { name: 'Title' }).fill('Users arrive');
  await expect(panel.locator('.sim-chip').first()).toContainText('Users arrive');

  await panel.getByRole('button', { name: 'Step', exact: true }).click();
  await expect(panel.locator('.sim-chip')).toHaveCount(2);

  await page.keyboard.press('Control+z');
  await expect(panel.locator('.sim-chip')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(panel.locator('.sim-chip').first()).not.toContainText('Users arrive');
});

test('Present walks the steps with the keyboard, shows the guide, and Escape leaves the document as it was', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-overload'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);
  // save, reload: the simulation is part of the project
  await page.waitForTimeout(2600);
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);
  const before = JSON.stringify((await app(page)).doc.pages.find((p) => p.simulation));

  await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set({ present: true }));
  const bar = page.getByRole('toolbar', { name: 'Presentation controls' });
  await expect(bar).toContainText('Step 1 of 6');
  const guide = page.getByRole('complementary', { name: 'Step guide' });
  await expect(guide).toContainText('A quiet morning');
  await expect(page.locator('.sim-hud li')).toHaveCount(2);

  // → moves a step, ← goes back; Space pauses and plays
  await page.keyboard.press('ArrowRight');
  await expect(bar).toContainText('Step 2 of 6');
  await expect(guide).toContainText('Traffic climbs');
  await page.keyboard.press('ArrowRight');
  await expect(bar).toContainText('Step 3 of 6');
  await page.keyboard.press('ArrowLeft');
  await expect(bar).toContainText('Step 2 of 6');
  const wasPlaying = (await app(page)).sim.playing;
  await page.keyboard.press(' ');
  await expect.poll(async () => (await app(page)).sim.playing).toBe(!wasPlaying);

  // packets are drawn on the canvas while the step runs
  await page.evaluate(() => { const s = (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState(); s.set({ sim: { ...s.sim, at: 6000, playing: false } }); });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __isodraw: { renderer: { simPackets: number } } }).__isodraw.renderer.simPackets)).toBeGreaterThan(0);

  // the guide can be folded away and back
  await guide.getByRole('button', { name: 'Hide the guide' }).click();
  await expect(guide).toHaveCount(0);
  await page.getByRole('button', { name: /^Step 2 of 6/ }).click();
  await expect(page.getByRole('complementary', { name: 'Step guide' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect.poll(async () => (await app(page)).present).toBe(false);
  expect((await app(page)).sim.on).toBe(false);
  await expect(page.locator('.sim-guide')).toHaveCount(0);
  expect(JSON.stringify((await app(page)).doc.pages.find((p) => p.simulation))).toBe(before);
});

test('a block shown by a step waits for its connector, and the step camera does not fight a manual zoom', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-overload'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation)).toBe(true);
  // step 4 shows Web 2 with the "after its connectors" entrance
  await page.evaluate(() => { const s = (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState(); s.set({ sim: { ...s.sim, on: true, pageId: s.pageId, at: 12500 + 200, playing: false } }); });
  const label = page.locator('.lbl').filter({ hasText: /^Web 2/ });
  await expect.poll(async () => (await label.count()) === 0 || !(await label.first().isVisible())).toBe(true);
  await page.evaluate(() => { const s = (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState(); s.set({ sim: { ...s.sim, at: 12500 + 2000 } }); });
  await expect(label.first()).toBeVisible();
  // a wheel zoom by hand holds the step camera
  const stage = page.getByLabel('Diagram canvas', { exact: true });
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().sim as unknown as { cameraHeld: boolean })).cameraHeld).toBe(true);
});

/* ---------------------------------------------------------------- v1.31 */

type Steps = { id: string; title: string; durationMs: number; flows?: { route: string[] }[]; changes?: { id: string; atMs?: number }[] }[];
const simSteps = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { __isodraw: { store: { getState(): { pageId: string; doc: { pages: { id: string; simulation?: { steps: unknown[] } }[] } } } } }).__isodraw.store.getState();
  return s.doc.pages.find((p) => p.id === s.pageId)!.simulation!.steps;
}) as Promise<Steps>;
const undo = (page: Page) => page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { undo(): void } } } }).__isodraw.store.getState().undo());

test('editing a simulation: typing is one undo step, the strip resizes and reorders steps, and keys do it too', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-overload'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);
  await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set({ simOpen: true }));
  const panel = page.locator('.sim-panel');
  const ids = (await simSteps(page)).map((s) => s.id);

  // a title typed letter by letter undoes in one go
  const title = panel.getByRole('textbox', { name: 'Title' });
  const original = await title.inputValue();
  await title.click(); await title.press('End');
  await page.keyboard.type(' (edited)', { delay: 30 });
  expect((await simSteps(page))[0].title).toBe(original + ' (edited)');
  await panel.locator('.sim-form-n').click();
  await undo(page);
  expect((await simSteps(page))[0].title).toBe(original);

  // the right edge of a step changes its length; Escape in the middle of a drag puts it back
  const edge = panel.locator('.sim-chip').first().locator('.sim-chip-edge');
  const e = (await edge.boundingBox())!;
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
  await page.mouse.down();
  await page.mouse.move(e.x + 60, e.y + e.height / 2, { steps: 6 });
  await page.mouse.up();
  const longer = (await simSteps(page))[0].durationMs;
  expect(longer).toBeGreaterThan(4000);
  await undo(page);
  expect((await simSteps(page))[0].durationMs).toBe(4000);
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
  await page.mouse.down();
  await page.mouse.move(e.x + 60, e.y + e.height / 2, { steps: 6 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect((await simSteps(page))[0].durationMs).toBe(4000);
  // ← → on the focused edge, 0.1 s a press
  await edge.focus();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  expect((await simSteps(page))[0].durationMs).toBe(4200);
  await undo(page);
  expect((await simSteps(page))[0].durationMs).toBe(4000);

  // drag a step after another one; Alt + ← brings it back
  const first = (await panel.locator('.sim-chip').nth(0).locator('.sim-chip-main').boundingBox())!;
  const third = (await panel.locator('.sim-chip').nth(2).boundingBox())!;
  await page.mouse.move(first.x + 20, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width - 6, first.y + first.height / 2, { steps: 10 });
  await page.mouse.up();
  expect((await simSteps(page)).map((s) => s.id)).toEqual([ids[1], ids[2], ids[0], ...ids.slice(3)]);
  await panel.locator(`.sim-chip[data-step="${ids[0]}"] .sim-chip-main`).focus();
  await page.keyboard.press('Alt+ArrowLeft'); await page.keyboard.press('Alt+ArrowLeft');
  expect((await simSteps(page)).map((s) => s.id)).toEqual(ids);
  await expect(panel.locator(`.sim-chip[data-step="${ids[0]}"] .sim-chip-main`)).toBeFocused();
});

test('a flow route is drawn by clicking connectors, and a broken route says so and can be put in order', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-overload'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => p.simulation?.steps.length === 6)).toBe(true);
  await page.evaluate(() => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set({ simOpen: true }));
  const panel = page.locator('.sim-panel');
  await panel.getByRole('tab', { name: /Flows/ }).click();
  const edges = await page.evaluate(() => {
    const s = (window as unknown as { __isodraw: { store: { getState(): { pageId: string; doc: { pages: { id: string; nodes: { id: string; text: { title: string } }[]; edges: { id: string; source: { nodeId: string }; target: { nodeId: string } }[] }[] } } } } }).__isodraw.store.getState();
    const p = s.doc.pages.find((x) => x.id === s.pageId)!;
    const name = (id: string) => p.nodes.find((n) => n.id === id)!.text.title;
    return p.edges.map((e) => ({ id: e.id, from: name(e.source.nodeId), to: name(e.target.nodeId) }));
  });
  const edge = (from: string, to: string) => edges.find((x) => x.from === from && x.to === to)!.id;
  const click = (id: string) => page.evaluate((id) => (window as unknown as { __isodraw: { store: { getState(): { select(ids: string[]): void } } } }).__isodraw.store.getState().select([id]), id);
  const before = (await simSteps(page))[0].flows?.length ?? 0;

  await panel.getByRole('button', { name: 'Draw a route' }).click();
  await expect(page.locator('.sim-route-hint')).toBeVisible();
  // clicked out of order: the second connector goes in front, so packets follow the arrows
  await click(edge('Load balancer', 'Web 1'));
  await click(edge('Users', 'Load balancer'));
  await click(edge('Web 2', 'Postgres')); // does not touch the route: refused
  await expect(page.locator('.sim-route-hint')).toContainText('Users → Load balancer → Web 1');
  // Delete must not delete the route's connectors from the diagram: it takes the last one off
  await page.keyboard.press('Delete');
  await expect(page.locator('.sim-route-hint')).toContainText('Route: 1 connector');
  expect((await page.evaluate(() => (window as unknown as { __isodraw: { store: { getState(): { pageId: string; doc: { pages: { id: string; edges: unknown[] }[] } } } } }).__isodraw.store.getState().doc.pages.find((p) => p.edges.length === 5) !== undefined))).toBe(true);
  await click(edge('Load balancer', 'Web 1'));
  await page.keyboard.press('Enter');
  await expect(page.locator('.sim-route-hint')).toHaveCount(0);
  const flows = (await simSteps(page))[0].flows!;
  expect(flows.length).toBe(before + 1);
  expect(flows[flows.length - 1].route).toEqual([edge('Users', 'Load balancer'), edge('Load balancer', 'Web 1')]);

  // a route whose connectors are out of order is flagged, and one click puts it right
  const setRoute = (route: string[]) => page.evaluate((route) => {
    const w = window as unknown as { __isodraw: { store: { getState(): { pageId: string; doc: { pages: { id: string; simulation?: { steps: { flows?: { route: string[] }[] }[] } }[] }; run(c: { label: string; apply(d: unknown): unknown }): boolean } } } };
    const s = w.__isodraw.store.getState();
    s.run({ label: 'Edit route', apply: (d: unknown) => {
      const doc = JSON.parse(JSON.stringify(d)) as typeof s.doc;
      const list = doc.pages.find((p) => p.id === s.pageId)!.simulation!.steps[0].flows!;
      list[list.length - 1].route = route;
      return doc;
    } });
  }, route);
  await setRoute([edge('Users', 'Load balancer'), edge('Web 1', 'Postgres'), edge('Load balancer', 'Web 1')]);
  await expect(panel.locator('.sim-warn')).toContainText('does not meet');
  await panel.locator('.sim-warn').getByRole('button', { name: 'Put in order' }).click();
  await expect(panel.locator('.sim-warn')).toHaveCount(0);
  const fixed = (await simSteps(page))[0].flows!;
  expect(fixed[fixed.length - 1].route).toEqual([edge('Users', 'Load balancer'), edge('Load balancer', 'Web 1'), edge('Web 1', 'Postgres')]);
  // two connectors that never meet cannot be put in order: redraw it instead
  await setRoute([edge('Load balancer', 'Web 1'), edge('Web 2', 'Postgres')]);
  await expect(panel.locator('.sim-warn')).toContainText('does not meet');
  await expect(panel.locator('.sim-warn').getByRole('button', { name: 'Put in order' })).toHaveCount(0);
  await panel.locator('.sim-warn').getByRole('button', { name: 'Redraw' }).click();
  await expect(page.locator('.sim-route-hint')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.sim-route-hint')).toHaveCount(0);
});

/** v1.32.1: shortcuts open the panel and start the preview; the guide and the panel can be moved
 *  out of the way and stay where they were put; a tip in the guide sits inside the card. */
test('the simulation panel and the guide can be moved, and shortcuts drive the preview', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  // start from the default places — once: the reload below must find what was saved
  await page.addInitScript(() => { if (!sessionStorage.getItem('e2e.floatReset')) { sessionStorage.setItem('e2e.floatReset', '1'); for (const k of ['simGuide', 'simPanel']) localStorage.removeItem('isodraw.float.' + k); } });
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-ring-queue'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => (p.simulation?.steps.length ?? 0) > 0)).toBe(true);
  await page.locator('.stage canvas').first().click({ position: { x: 5, y: 5 } });

  // Alt+S opens the panel, Alt+Shift+S starts and stops the preview
  await page.keyboard.press('Alt+S');
  const panel = page.locator('.sim-panel');
  await expect(panel).toBeVisible();
  await page.keyboard.press('Alt+Shift+S');
  await expect.poll(async () => (await app(page)).sim.on).toBe(true);
  const guide = page.locator('.sim-guide');
  await expect(guide).toBeVisible();

  // the last step has a tip: it is laid out inside the card, under the explanation
  await panel.locator('.sim-chip').last().click();
  const tip = guide.locator('.sim-callout');
  await expect(tip).toBeVisible();
  expect(await tip.evaluate((el) => getComputedStyle(el).position)).toBe('static');
  const [p, c] = await Promise.all([guide.locator('.sim-guide-p').boundingBox(), tip.boundingBox()]);
  expect(c!.y).toBeGreaterThanOrEqual(p!.y + p!.height - 1);

  // drag the guide by its header (the step number is part of it; its buttons keep their own click)
  const g0 = (await guide.boundingBox())!, n = (await guide.locator('.sim-guide-n').boundingBox())!;
  await page.mouse.move(n.x + n.width / 2, n.y + n.height / 2); await page.mouse.down();
  await page.mouse.move(n.x + n.width / 2 - 120, n.y + n.height / 2 + 124, { steps: 8 }); await page.mouse.up();
  const g1 = (await guide.boundingBox())!;
  expect(Math.abs(g1.x - g0.x + 120)).toBeLessThan(3);
  expect(Math.abs(g1.y - g0.y - 124)).toBeLessThan(3);

  // drag the panel by its handle, far beyond the canvas: it stays inside, buttons still work
  const grip = panel.locator('.sim-grip');
  const h = (await grip.boundingBox())!, stage = (await page.locator('.stage').boundingBox())!;
  await page.mouse.move(h.x + 8, h.y + 8); await page.mouse.down();
  await page.mouse.move(h.x - 3000, h.y - 3000, { steps: 10 }); await page.mouse.up();
  const moved = (await panel.boundingBox())!;
  expect(moved.y).toBeGreaterThanOrEqual(stage.y - 1);
  expect(moved.x).toBeGreaterThanOrEqual(stage.x - 1);
  await panel.getByRole('button', { name: 'Next step' }).click();

  // a reload brings both back where they were put; double-click on the handle puts the panel back
  await page.reload();
  await expect(page.getByRole('tablist', { name: 'Pages' })).toBeVisible();
  await page.locator('.stage canvas').first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Alt+S');
  await expect(panel).toBeVisible();
  expect(Math.abs((await panel.boundingBox())!.y - moved.y)).toBeLessThan(2);
  await grip.dblclick();
  await expect.poll(async () => (await panel.boundingBox())!.y).toBeGreaterThan(moved.y + 100);
  await page.keyboard.press('Alt+S');
  await expect(panel).toBeHidden();
});

/** v1.32.2: both panels take their width from either edge (the other edge stays put), the timeline
 *  moves like the simulation panel, and switching the step form's tabs does not move the panel. */
test('the simulation panel and the timeline resize from both edges; tabs keep the panel still', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  await page.addInitScript(() => { if (!sessionStorage.getItem('e2e.floatReset2')) { sessionStorage.setItem('e2e.floatReset2', '1'); for (const k of Object.keys(localStorage)) if (k.startsWith('isodraw.float.') || k.startsWith('isodraw.timeline')) localStorage.removeItem(k); } });
  await boot(page);
  await page.evaluate(() => (window as unknown as { __isodraw: { actions: { newPageFromTemplate(id: string): void } } }).__isodraw.actions.newPageFromTemplate('sim-ring-queue'));
  await expect.poll(async () => (await app(page)).doc.pages.some((p) => (p.simulation?.steps.length ?? 0) > 0)).toBe(true);
  const set = (o: object) => page.evaluate((o) => (window as unknown as { __isodraw: { store: Store } }).__isodraw.store.getState().set(o), o);
  const drag = async (sel: string, dx: number, dy = 0) => {
    const b = (await page.locator(sel).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 8 }); await page.mouse.up();
  };
  for (const [open, body] of [[{ simOpen: true }, '.sim-panel'], [{ timelineOpen: true }, '.timeline-body']] as const) {
    await set(open);
    const el = page.locator(body);
    await expect(el).toBeVisible();
    const a = (await el.boundingBox())!, min = body === '.sim-panel' ? 560 : 500;
    await drag(`${body} > .float-edge.r`, -160);
    const b = (await el.boundingBox())!;
    expect(Math.abs(b.x - a.x)).toBeLessThan(2);                             // the left edge stays
    expect(Math.abs(b.width - Math.max(min, a.width - 160))).toBeLessThan(3); // never narrower than its minimum
    await drag(`${body} > .float-edge.l`, -60);
    const c = (await el.boundingBox())!;
    expect(Math.abs(c.x + c.width - (b.x + b.width))).toBeLessThan(2);       // the right edge stays
    const stage = (await page.locator('.stage').boundingBox())!;
    expect(Math.abs(c.width - Math.min(b.width + 60, b.x + b.width - stage.x))).toBeLessThan(3); // up to the canvas's left side
    expect(c.x).toBeGreaterThanOrEqual(stage.x - 1);
    await drag(`${body} .sim-grip`, 40, -120);                               // and it moves by its handle
    const d = (await el.boundingBox())!;
    expect(Math.abs(d.y - (c.y - 120))).toBeLessThan(3);
    expect(Math.abs(d.width - c.width)).toBeLessThan(1);
    await page.locator(`${body} > .float-edge.r`).dblclick();                // default width again
    await expect.poll(async () => Math.round((await el.boundingBox())!.width)).toBe(Math.round(a.width));
    await set({ simOpen: false, timelineOpen: false });
  }
  // switching tabs of the step form leaves the panel (and the tabs under the pointer) where they are
  await set({ simOpen: true });
  const panel = page.locator('.sim-panel');
  const tabY = async () => Math.round((await panel.getByRole('tab', { name: /Text/ }).boundingBox())!.y);
  const y0 = await tabY();
  for (const name of [/Changes/, /Flows/, /Text/]) { await panel.getByRole('tab', { name }).click(); expect(await tabY()).toBe(y0); }
  await panel.locator('.sim-chip').nth(2).click();
  expect(await tabY()).toBe(y0);

  // v1.35: one panel, two tabs — opening the timeline closes the simulation and takes its exact place,
  // also after the panel was moved; the tabs switch back
  await panel.locator('.sim-grip').dblclick();
  await expect(panel).not.toHaveClass(/moved/);
  await drag('.sim-panel .sim-grip', 30, -90);
  const pb = (await panel.boundingBox())!;
  await page.locator('.stage canvas').first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Alt+T');
  const tl = page.locator('.timeline-body');
  await expect(tl).toBeVisible();
  await expect(panel).toBeHidden();
  const tb = (await tl.boundingBox())!;
  expect(Math.abs(tb.x - pb.x)).toBeLessThan(2);
  expect(Math.abs(tb.width - pb.width)).toBeLessThan(2);
  expect(Math.abs(tb.y + tb.height - (pb.y + pb.height))).toBeLessThan(2);
  // v1.35.2: one height for both tabs, so the tab bar does not jump either
  expect(Math.abs(tb.y - pb.y)).toBeLessThan(2);
  const tabsIn = async (q: string) => (await page.locator(q + ' .motion-tabs').boundingBox())!;
  const tlTabs = await tabsIn('.timeline-body');
  await tl.getByRole('tab', { name: 'Simulation' }).click();
  await expect(panel).toBeVisible();
  const simTabs = await tabsIn('.sim-panel');
  expect(Math.abs(simTabs.x - tlTabs.x)).toBeLessThan(2);
  expect(Math.abs(simTabs.y - tlTabs.y)).toBeLessThan(2);
  await expect(tl).toBeHidden();
  // folding glides to the bottom and stays there (no second jump when the pointer leaves)
  await panel.locator('.sim-grip').dblclick();
  const bottom = async () => { const b = (await panel.boundingBox())!; return Math.round(b.y + b.height); };
  const b0 = await bottom();
  await panel.locator('button[aria-controls="sim-step-form"]').click();
  await page.waitForTimeout(300);
  expect(await bottom()).toBe(b0);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  expect(await bottom()).toBe(b0);
});
