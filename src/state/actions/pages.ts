/** Editor actions: pages, templates, organisation templates & libraries, the tour. */
import { t } from '../../i18n';
import { command, editDoc } from '../../core/history';
import { boundsOf, createEdge, createNode, createPage, uid, unionRect } from '../../core/model';
import { addPage, duplicatePageData, movePage, movePageRelative, pasteFragment, removePage, renamePage } from '../../core/ops';
import type { DiagramDocument, DiagramPage, Vec2, TourStop } from '../../core/types';
import { currentPage } from '../store';
import { shapeAllowed, templateAllowed } from '../config';
import { localizeTemplatePage } from '../sim';
import { allowedNodes, env, notify, notifyReplaced, page, pid, st, t2, templateById, viewCenter } from './base';

/* ---------------------------------------------------------------- pages */

export function newPage(p?: DiagramPage, after = pid()) {
  const r = addPage(p, st().doc.pages.findIndex((x) => x.id === after) + 1);
  if (st().run(r.cmd)) st().setPage(r.id);
}
/** A throw-away page with `count` blocks and connectors to see how the editor copes with big
 *  diagrams (turn on the FPS meter in Settings). Used by e2e/perf.spec.ts as well. */
export function addStressTestPage(count = 1000) {
  const page = createPage(t('Performance test ({n} shapes)', { n: count }));
  const L = page.layers[0].id, types = ['server', 'database', 'process', 'rounded', 'cache', 'queue', 'lb', 'user'].filter((x) => shapeAllowed(x));
  const cols = Math.ceil(Math.sqrt(count * 1.6));
  for (let i = 0; i < count; i++) {
    const n = createNode(types[i % Math.max(1, types.length)] ?? 'rounded', (i % cols) * 190, Math.floor(i / cols) * 160, L, { text: { title: `${t('Block')} ${i + 1}` } });
    page.nodes.push(n);
    if (i % cols) page.edges.push(createEdge(page.nodes[i - 1].id, n.id, L));
  }
  newPage(page);
  notify(t('Added a page with {n} shapes — turn on the FPS meter in Settings to measure', { n: count }));
}

export async function newPageFromTemplate(id: string) {
  const t = await templateById(id); if (!t) return;
  if (!templateAllowed(id)) { notify(t2('This template is turned off by the administrator')); return; }
  if (t.buildBundle) {
    const bundle = t.buildBundle();
    { const tally = { n: 0 }; bundle.pages = bundle.pages.map((p) => ({ ...p, nodes: allowedNodes(p.nodes, tally) })); if (tally.n) notifyReplaced(tally.n); }
    const index = st().doc.pages.findIndex((p) => p.id === pid()) + 1;
    if (st().run(command('Add studio showcase', (doc) => editDoc(doc, (draft) => {
      draft.pages.splice(index, 0, ...bundle.pages);
      bundle.install(draft);
    })))) {
      st().setPage(bundle.pages[0].id);
      notify(`Created ${bundle.pages.length} showcase pages`);
    }
    return;
  }
  // v1.31: a step simulation is read, so its words follow the app's language (names, steps, notes)
  const p = localizeTemplatePage(t.build());
  p.name = t.id === 'blank' ? `Page ${st().doc.pages.length + 1}` : p.simulation ? t2(t.name) : t.name;
  p.nodes = allowedNodes(p.nodes);
  newPage(p); notify(`Created page "${p.name}"`);
}
/* ---------------------------------------------------------------- organisation templates & libraries */
/** Images the nodes refer to, so a published template / library item carries its own pictures. */
export function assetsFor(nodes: { assetId?: string }[], doc = st().doc): DiagramDocument['assets'] {
  const out: DiagramDocument['assets'] = {};
  for (const n of nodes) if (n.assetId && doc.assets[n.assetId]) out[n.assetId] = doc.assets[n.assetId];
  return out;
}
const mergeAssets = (assets: DiagramDocument['assets'] | undefined) => {
  const missing = Object.entries(assets ?? {}).filter(([id]) => !st().doc.assets[id]);
  if (missing.length) st().run(command('Add pictures', (doc) => editDoc(doc, (d) => { for (const [id, a] of missing) d.assets[id] = a; })));
};
/** New page from an organisation template (fresh ids; switched-off shapes become plain shapes). */
export async function newPageFromOrgTemplate(id: string) {
  const { orgAssetData, useOrg } = await import('../org');
  const data = await orgAssetData<import('../org').OrgTemplateData>(id);
  mergeAssets(data.assets);
  const p = duplicatePageData(data.page);
  p.name = useOrg.getState().assets.find((a) => a.id === id)?.name ?? data.page.name ?? p.name;
  p.nodes = allowedNodes(p.nodes);
  newPage(p); notify(t('Created page "{name}"', { name: p.name }));
}
/** Drop an item of an organisation library onto the canvas. */
export async function insertOrgLibraryItem(assetId: string, itemId: string, at?: Vec2) {
  const { orgAssetData } = await import('../org');
  const data = await orgAssetData<import('../org').OrgLibraryData>(assetId);
  const it = data.items.find((i) => i.id === itemId); if (!it) return;
  mergeAssets(data.assets);
  const nodes = allowedNodes(it.nodes);
  const b = unionRect(nodes.map(boundsOf)); const c = at ?? viewCenter();
  const { cmd, ids } = pasteFragment(pid(), { nodes, edges: it.edges }, b ? { x: c.x - (b.x + b.width / 2), y: c.y - (b.y + b.height / 2) } : { x: 0, y: 0 }, page().activeLayerId);
  st().run(cmd); st().select(ids);
}

export function duplicatePage(id = pid()) {
  const source = st().doc.pages.find((p) => p.id === id);
  if (source) newPage(duplicatePageData(source), id);
}

export function deletePage(id = pid()) {
  const s = st(), pages = s.doc.pages;
  if (pages.length < 2) { notify(t('A document needs at least one page')); return; }
  const index = pages.findIndex((p) => p.id === id);
  if (index < 0 || !s.run(removePage(id)) || s.pageId !== id) return;
  st().setPage(pages[index - 1]?.id ?? pages[1].id);
}
export const renameCurrentPage = (name: string, id = pid()) => {
  const source = st().doc.pages.find((p) => p.id === id);
  if (source) st().run(renamePage(id, name.slice(0, 80) || source.name));
};
export const movePageBy = (d: 1 | -1, id = pid()) => st().run(movePage(id, d));
export const movePageTo = (id: string, target: string, side: 'before' | 'after') => st().run(movePageRelative(id, target, side));
/* ------------------------------------------------------------------ tour (fly-through) */
/** Capture a tour stop. The camera comes from the canvas: right after a page loads the canvas may not
 *  be there yet, so wait for it a moment (v1.33 — this used to do nothing at all, without a word,
 *  which also made an end-to-end test fail now and then on a busy machine). */
export function addTourStop(tries = 0) {
  const r = env.renderer;
  if (!r) {
    if (tries < 180) { requestAnimationFrame(() => addTourStop(tries + 1)); return; }
    notify(t('The canvas is not ready yet — try again in a moment'));
    return;
  }
  const s = st();
  const stop: TourStop = {
    id: uid('ts-'), label: `${currentPage(s).name} · stop ${(s.doc.tour?.length ?? 0) + 1}`,
    pageId: s.pageId, mode: s.mode, camera: r.captureCamera()
  };
  s.run(command('Add tour stop', (doc) => editDoc(doc, (d) => { d.tour = [...(d.tour ?? []), stop]; })));
  notify(t('Tour stop added — current page, camera and 2D/3D mode captured'));
}
export function editTour(f: (stops: TourStop[]) => TourStop[] | false, label = 'Edit tour') {
  st().run(command(label, (doc) => editDoc(doc, (d) => {
    const next = f(d.tour ?? []);
    if (next === false) return false;
    d.tour = next;
  })));
}
/** Jump the view to a tour stop: page, 2D/3D mode, then glide the camera. */
export function goTourStop(index: number) {
  const s = st(), stop = s.doc.tour?.[index];
  if (!stop || !s.doc.pages.some((p) => p.id === stop.pageId)) return;
  if (s.pageId !== stop.pageId) s.setPage(stop.pageId);
  if (s.mode !== stop.mode) s.set({ mode: stop.mode });
  setTimeout(() => env.renderer?.flyTo(stop.camera), 60);
}

export function gotoPage(delta: number) { const ps = st().doc.pages, i = ps.findIndex((p) => p.id === pid()); const j = Math.max(0, Math.min(ps.length - 1, i + delta)); if (j !== i) st().setPage(ps[j].id); }
