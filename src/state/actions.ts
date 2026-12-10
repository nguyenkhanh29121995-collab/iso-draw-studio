import { liveSnapshot } from './liveData';
import { canvasInsets } from '../ui/canvasInset';
import { t, t as tr } from '../i18n';
/** High-level editor actions shared by toolbar, menus, context menu, shortcuts and tests. */
import { command, editDoc } from '../core/history';
// heavy, rarely used at start-up: the importers / exporters below are loaded on first use
import { iconsReady } from '../core/icons';
import type { LayoutKind } from '../core/layout';
import { runLayout } from '../core/layout';
import { boundsOf, createDocument, createEdge, createNode, createPage, descendantsOf, isNodeLocked, isNodeVisible, pageBounds, selectionRoot, uid, unionRect } from '../core/model';
import {
  addAsset, addComment, addEdge, addNodes, commentPoint, setCollapsed, addPage, dropInto, alignNodes, applyPositions, applyStyle, copyFragment, deleteItems, distributeNodes, duplicatePageData, groupNodes,
  movePage, movePageRelative, moveNodes, pasteFragment, pickStyle, removePage, renameDocument, renamePage, reorder, reverseEdges, setPageProps, setTransform, ungroupNodes, updateEdges, updateNodes,
  type AlignMode, type ZMove
} from '../core/ops';
import { checkIntegrity } from '../core/schema';
import { linkedPageId, makeSubDiagram, pageLink } from '../core/subdiagram';
import { paperMm, paperTiles, tileRects } from '../core/paper';
/** v1.36: the template builders are downloaded when one is used (core/templateMeta has the list) */
const templateById = async (id: string) => (await import('../core/templates')).templateById(id);
import type { DiagramDocument, DiagramPage, Id, Side, Vec2, TourStop, LibraryItem } from '../core/types';
import type { SceneRenderer } from '../render/SceneRenderer';
import { deleteProject, listProjects, loadProject, restoreHistory, saveProject } from './persistence';
import { blobKeyOf } from '../collab/blobs';
import { currentPage, history, useEditor } from './store';
import { shapeAllowed, templateAllowed } from './config';
import { shapeDef } from '../core/shapes';
import { replaceDisallowed } from '../core/shapeAccess';

export const env: { renderer: SceneRenderer | null } = { renderer: null };
const st = () => useEditor.getState();
const page = () => currentPage(st());
const pid = () => st().pageId;
const notify = (m: string) => st().notify(m);
import { localizeTemplatePage } from './sim';
const t2 = t;

export function viewCenter(): Vec2 {
  const r = env.renderer;
  return r ? { x: r.view.x, y: r.view.y } : { x: 0, y: 0 };
}

/* ---------------------------------------------------------------- shapes & connectors */

/** Imported / template / pasted content may use shapes the admin switched off: swap those blocks for
 *  a plain shape (the server would refuse to save them) and say how many changed. */
function allowedNodes<T extends { type: string; kind?: string }>(nodes: T[], tally?: { n: number }): T[] {
  const r = replaceDisallowed(nodes, shapeAllowed);
  if (tally) tally.n += r.changed; else if (r.changed) notifyReplaced(r.changed);
  return r.nodes;
}
const notifyReplaced = (n: number) => notify(t('{n} block(s) used shapes turned off by the administrator and became a plain shape', { n }));

/** The admin turned this library shape off for this user (Admin → Shapes): say so instead of adding. */
function shapeBlocked(type: string) {
  if (shapeAllowed(type)) return false;
  st().notify(t('“{name}” is turned off by the administrator', { name: t(shapeDef(type).name) }));
  return true;
}

export function addShape(type: string, at?: Vec2, extra: Parameters<typeof createNode>[4] = {}) {
  if (shapeBlocked(type)) return undefined;
  const p = page();
  let c = at ?? viewCenter();
  if (!at) { // avoid stacking: nudge until free
    for (let k = 0; k < 20 && p.nodes.some((n) => n.kind !== 'container' && n.kind !== 'swimlane' && Math.abs(n.transform.x + n.transform.width / 2 - c.x) < 30 && Math.abs(n.transform.y + n.transform.height / 2 - c.y) < 30); k++) c = { x: c.x + 30, y: c.y + 30 };
  }
  if (st().settings.snap) c = { x: Math.round(c.x / 10) * 10, y: Math.round(c.y / 10) * 10 };
  const layer = p.layers.find((l) => l.id === p.activeLayerId) ?? p.layers[0];
  if (!layer.visible && !layer.locked) notify(t('Layer “{name}” is hidden — shape added anyway', { name: layer.name }));
  const n = createNode(type, c.x, c.y, layer.id, extra);
  if (!st().run(addNodes(pid(), [n]))) return;
  if (st().settings.autoGrow) st().run(dropIntoCmd([n.id]));
  st().select([n.id]);
  return n;
}
const dropIntoCmd = (ids: Id[]) => dropInto(pid(), ids);

/* Dragging a shape from the library: over the canvas the real shape follows the pointer (in 2D and
 * 3D, at the size and spot it will land, a frame under it lights up); dropping it is one Undo step,
 * leaving the canvas or Esc takes it away again. */
let dragNew: { id: Id; pageId: Id; at: Vec2 } | null = null;
/** the canvas area a library shape can be dropped on (not the bar at its bottom) */
export function overCanvas(x: number, y: number) {
  const r = env.renderer; if (!r) return false;
  const host = r.host.getBoundingClientRect();
  return x >= host.left && x <= host.right && y >= host.top && y <= host.bottom - 44;
}
/** Pointer at (x, y) while dragging `type` from the library. true: the shape is shown on the canvas. */
export function dragNewShape(type: string, x: number, y: number, free = false): boolean {
  const r = env.renderer;
  if (!r || !overCanvas(x, y)) { cancelNewShape(); return false; }
  const raw = r.screenToPlane(x, y); if (!raw) return !!dragNew;
  const at = st().settings.snap && !free ? { x: Math.round(raw.x / 10) * 10, y: Math.round(raw.y / 10) * 10 } : raw;
  const s = st();
  if (dragNew && dragNew.pageId !== s.pageId) cancelNewShape();
  if (!dragNew) {
    if (s.readOnly || s.present || shapeBlocked(type) || isPageFullyLockedHere()) return false;
    const p = page();
    const layer = p.layers.find((l) => l.id === p.activeLayerId) ?? p.layers[0];
    const n = createNode(type, at.x, at.y, layer.id);
    s.begin('Add shape');
    s.preview(addNodes(p.id, [n]));
    dragNew = { id: n.id, pageId: p.id, at };
  } else if (at.x !== dragNew.at.x || at.y !== dragNew.at.y) {
    s.preview(moveNodes(dragNew.pageId, [dragNew.id], at.x - dragNew.at.x, at.y - dragNew.at.y));
    dragNew.at = at;
  }
  const id = dragNew.id;
  const under = r.queryNodes({ x: raw.x, y: raw.y, width: 1, height: 1 }).filter((n) => (n.kind === 'container' || n.kind === 'swimlane') && n.id !== id).pop();
  if (st().dropTarget !== under?.id) st().set({ dropTarget: under?.id });
  return true;
}
/** Release over the canvas: the previewed shape stays (into the frame under it, when that is on). */
export function dropNewShape(): boolean {
  const d = dragNew; if (!d) return false;
  dragNew = null;
  st().set({ dropTarget: undefined });
  if (st().settings.autoGrow) st().preview(dropInto(d.pageId, [d.id]));
  st().commit();
  const layer = page().layers.find((l) => l.id === page().nodes.find((n) => n.id === d.id)?.layerId);
  if (layer && !layer.visible) notify(t('Layer “{name}” is hidden — shape added anyway', { name: layer.name }));
  st().select([d.id]);
  return true;
}
export function cancelNewShape() {
  if (!dragNew) return;
  dragNew = null;
  st().cancel();
  st().set({ dropTarget: undefined });
}
const isPageFullyLockedHere = () => page().locked === true;

export function connect(a: Id, b: Id, ports?: { from?: string; to?: string }) {
  if (a === b) return;
  const p = page();
  if (p.edges.some((e) => e.source.nodeId === a && e.target.nodeId === b && !ports)) { notify(t('These shapes are already connected')); return; }
  const e = createEdge(a, b, p.activeLayerId, { source: { nodeId: a, portId: ports?.from }, target: { nodeId: b, portId: ports?.to } });
  if (st().run(addEdge(pid(), e))) st().select([e.id]);
}

/** Add and connect in one undoable action. */
export function addConnectedShape(type: string, at: Vec2, sourceId: Id, port?: string, copy = false, looseEdgeId?: Id) {
  const s = st(), p = page(), source = p.nodes.find((n) => n.id === sourceId);
  if (!source || s.readOnly || s.present || shapeBlocked(type)) return;
  const { transform: t } = source;
  const loose = looseEdgeId ? p.edges.find((e) => e.id === looseEdgeId && !e.target.nodeId) : undefined;
  const point = s.settings.snap ? { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 } : at;
  const n = createNode(type, point.x, point.y, source.layerId, copy ? {
    transform: { width: t.width, height: t.height, depth: t.depth, z: t.z, rotation: t.rotation },
    style: source.style, textStyle: source.textStyle, icon: source.icon, text: source.text
  } : {});
  if (loose) {
    // the connector was dropped here: put the new shape just beyond its end (near side on the drop
    // point, like draw.io) rather than centred over it
    const cx = t.x + t.width / 2, cy = t.y + t.height / 2, dx = point.x - cx, dy = point.y - cy;
    const w = n.transform.width, h = n.transform.height;
    const c = Math.abs(dx) >= Math.abs(dy) ? { x: point.x + Math.sign(dx || 1) * w / 2, y: point.y } : { x: point.x, y: point.y + Math.sign(dy || 1) * h / 2 };
    n.transform = { ...n.transform, x: c.x - w / 2, y: c.y - h / 2 };
  }
  s.begin('Add connected shape');
  if (loose) {
    s.preview(addNodes(p.id, [n], []));
    s.preview(updateEdges(p.id, [loose.id], (e) => { e.target = { nodeId: n.id }; }, 'Connect to new shape'));
  } else s.preview(addNodes(p.id, [n], [createEdge(sourceId, n.id, source.layerId, { source: { nodeId: sourceId, portId: port } })]));
  if (s.settings.autoGrow) s.preview(dropInto(p.id, [n.id]));
  if (s.commit()) s.select([n.id]);
}

/** draw.io blue-arrow click: clone shape in a direction and connect. */
export function cloneAndConnect(id: Id, dir: Side) {
  const p = page(), n = p.nodes.find((x) => x.id === id); if (!n) return;
  const t = n.transform, gap = 80;
  const off: Record<Side, Vec2> = { e: { x: t.width + gap, y: 0 }, w: { x: -(t.width + gap), y: 0 }, s: { x: 0, y: t.height + gap }, n: { x: 0, y: -(t.height + gap) } };
  let c = { x: t.x + t.width / 2 + off[dir].x, y: t.y + t.height / 2 + off[dir].y };
  for (let k = 0; k < 8 && p.nodes.some((m) => m.kind === 'shape' && Math.abs(m.transform.x + m.transform.width / 2 - c.x) < t.width && Math.abs(m.transform.y + m.transform.height / 2 - c.y) < t.height); k++) c = { x: c.x + off[dir].x, y: c.y + off[dir].y };
  const m = createNode(n.type, c.x, c.y, n.layerId, { transform: { width: t.width, height: t.height, depth: t.depth, z: t.z }, style: n.style, textStyle: n.textStyle, icon: n.icon, text: { title: n.text.title } });
  m.parentId = n.parentId && p.nodes.find((x) => x.id === n.parentId)?.kind !== 'group' ? n.parentId : undefined;
  const opposite: Record<Side, Side> = { e: 'w', w: 'e', n: 's', s: 'n' };
  const e = createEdge(n.id, m.id, n.layerId, { source: { nodeId: n.id, portId: dir }, target: { nodeId: m.id, portId: opposite[dir] } });
  if (st().run(addNodes(pid(), [m], [e], 'Clone and connect'))) st().select([m.id]);
}

export function deleteSelection() {
  const ids = [...st().selection]; if (!ids.length) return;
  const locked = ids.filter((id) => { const n = page().nodes.find((x) => x.id === id); return n && isNodeLocked(page(), n); });
  st().run(deleteItems(pid(), ids));
  if (locked.length) notify(t('Locked shapes were not deleted'));
}

export function copySelection() {
  const ids = [...st().selection]; if (!ids.length) return;
  const frag = copyFragment(page(), ids.map((id) => id));
  if (!frag.nodes.length) return;
  st().set({ clipboard: frag });
  try { void navigator.clipboard?.writeText(JSON.stringify({ isodrawFragment: 1, ...frag })); } catch { /* permissions */ }
  notify(t('Copied {n} shape(s)', { n: frag.nodes.filter((n) => n.kind !== 'group').length }));
}

export function cutSelection() { copySelection(); deleteSelection(); }

export function paste(at?: Vec2) {
  const copied = st().clipboard; if (!copied) return;
  const frag = { ...copied, nodes: allowedNodes(copied.nodes) };
  const b = unionRect(frag.nodes.map(boundsOf));
  const off = at && b ? { x: Math.round((at.x - (b.x + b.width / 2)) / 10) * 10, y: Math.round((at.y - (b.y + b.height / 2)) / 10) * 10 } : { x: 20, y: 20 };
  const { cmd, ids } = pasteFragment(pid(), frag, off, page().activeLayerId);
  st().run(cmd); st().select(ids);
  // keep the next paste offset cascading
  if (!at) st().set({ clipboard: { nodes: frag.nodes.map((n) => ({ ...n, transform: { ...n.transform, x: n.transform.x + 20, y: n.transform.y + 20 } })), edges: frag.edges.map((e) => ({ ...e, waypoints: e.waypoints.map((p) => ({ x: p.x + 20, y: p.y + 20 })) })) } });
}

/** Paste from the system clipboard: our fragments, draw.io XML, Mermaid, CSV or SQL. */
export async function pasteText(text: string, at?: Vec2) {
  const t = text.trim();
  if (!t) return;
  try {
    const raw = JSON.parse(t);
    if (raw?.isodrawFragment) { st().set({ clipboard: { nodes: raw.nodes, edges: raw.edges } }); paste(at); return; }
  } catch { /* not JSON */ }
  const { sniffText } = await import('../core/io/text-import'); // v1.23: text importers are their own chunk
  const kind = sniffText(t);
  // plain notes and bullet lists pasted on the canvas stay text; the Import dialog turns outlines into mind maps
  // plain JSON pasted on the canvas stays text (the Import dialog reads it as MongoDB documents)
  if (kind === 'unknown' || kind === 'markdown' || kind === 'mongo-docs') { addShape('text', at, { text: { title: t.slice(0, 300) } }); return; }
  await importText(t, at);
}

export function duplicateSelection() {
  const ids = [...st().selection]; if (!ids.length) return;
  const { cmd, ids: out } = pasteFragment(pid(), copyFragment(page(), ids), { x: 20, y: 20 });
  st().run(cmd); st().select(out);
}

export const group = () => { const ids = [...st().selection].filter((id) => page().nodes.some((n) => n.id === id)); if (ids.length < 2) { notify(t('Select at least two shapes to group')); return; } const g = uid('g-'); if (st().run(groupNodes(pid(), ids, g))) st().select([g]); };
export const ungroup = () => { const gs = [...st().selection].filter((id) => page().nodes.find((n) => n.id === id)?.kind === 'group'); if (!gs.length) return; const kids = gs.flatMap((g) => page().nodes.filter((n) => n.parentId === g).map((n) => n.id)); st().run(ungroupNodes(pid(), gs)); st().select(kids); };
/** Ctrl+L: lock / unlock the selected blocks; with nothing selected, the whole page. */
export const togglePageLock = () => {
  const p = page(), v = p.locked !== true;
  if (st().run(setPageProps(p.id, { locked: v }))) { if (v) st().select([]); notify(v ? t('Page locked — Ctrl+L to unlock') : t('Page unlocked')); }
};
export const toggleLock = () => { const ids = [...st().selection].filter((id) => page().nodes.some((n) => n.id === id)); if (!ids.length) { togglePageLock(); return; } const v = !ids.every((id) => page().nodes.find((n) => n.id === id)!.locked); st().run(updateNodes(pid(), ids, (n) => { n.locked = v; }, v ? 'Lock' : 'Unlock')); notify(v ? 'Locked' : 'Unlocked'); };
export const zorder = (m: ZMove) => st().run(reorder(pid(), [...st().selection], m));
export const align = (m: AlignMode) => st().run(alignNodes(pid(), [...st().selection], m));
export const distribute = (a: 'h' | 'v') => st().run(distributeNodes(pid(), [...st().selection], a));
export const elevate = (dz: number) => { const ids = [...st().selection].filter((id) => page().nodes.some((n) => n.id === id)); if (!ids.length) return; st().run(updateNodes(pid(), [...ids, ...ids.flatMap((id) => descendantsOf(page(), id).map((d) => d.id))], (n) => { n.transform = { ...n.transform, z: Math.max(0, n.transform.z + dz) }; }, 'Elevation')); if (st().mode === '2d') notify(t('Elevation is visible in 3D mode')); };
export const copyStyle = () => { const p = page(), id = [...st().selection][0]; const n = p.nodes.find((x) => x.id === id), e = p.edges.find((x) => x.id === id); if (!n && !e) return; st().set({ styleClip: pickStyle(n, e) }); notify(t('Style copied')); };
export const pasteStyle = () => { const c = st().styleClip; if (!c) { notify(t('Copy a style first')); return; } st().run(applyStyle(pid(), [...st().selection], c)); };
export const reverse = () => st().run(reverseEdges(pid(), [...st().selection]));
export const resetWaypoints = () => st().run(updateEdges(pid(), [...st().selection], (e) => { e.waypoints = []; if (e.router === 'manual') e.router = 'orthogonal'; }, 'Reset waypoints'));

export function selectAll(kind: 'all' | 'nodes' | 'edges' = 'all') {
  const p = page();
  const nodes = p.nodes.filter((n) => isNodeVisible(p, n) && !isNodeLocked(p, n) && (!n.parentId || p.nodes.find((x) => x.id === n.parentId)?.kind !== 'group')).map((n) => selectionRoot(p, n.id));
  const edges = p.edges.map((e) => e.id);
  st().select(kind === 'nodes' ? [...new Set(nodes)] : kind === 'edges' ? edges : [...new Set([...nodes, ...edges])]);
}

/* ---------------------------------------------------------------- layout (worker) */

let worker: Worker | null = null, workerBroken = false;
type LayoutPayload = { boxes: Parameters<typeof runLayout>[0]; links: Parameters<typeof runLayout>[1]; opts: Parameters<typeof runLayout>[2] };
const layoutInline = (p: LayoutPayload): [Id, Vec2][] => [...runLayout(p.boxes, p.links, p.opts)];
/** Runs the layout in a Web Worker; falls back to the main thread if the worker cannot start or fails. */
async function layoutInWorker(payload: LayoutPayload): Promise<[Id, Vec2][]> {
  if (workerBroken || typeof Worker === 'undefined') return layoutInline(payload);
  try {
    worker ??= new Worker(new URL('../workers/layout.worker.ts', import.meta.url), { type: 'module' });
    const w = worker;
    return await new Promise<[Id, Vec2][]>((res, rej) => {
      const timer = setTimeout(() => rej(Object.assign(new Error(t('Auto layout took too long and was stopped — try a smaller selection or another layout')), { timeout: true })), 30000);
      w.onmessage = (ev) => { clearTimeout(timer); res(ev.data as [Id, Vec2][]); };
      w.onerror = (ev) => { clearTimeout(timer); ev.preventDefault?.(); rej(new Error(ev.message || 'worker error')); };
      w.postMessage(payload);
    });
  } catch (e) {
    // A slow layout must not be retried on the main thread (that would freeze the app): stop it and report.
    if ((e as { timeout?: boolean }).timeout) { worker?.terminate(); worker = null; throw e; }
    console.warn('Layout worker unavailable, running on main thread:', e);
    workerBroken = true; worker?.terminate(); worker = null;
    return layoutInline(payload);
  }
}

export async function autoLayout(kind: LayoutKind = 'hierarchical', direction: 'LR' | 'TB' = 'LR') {
  const p = page(), sel = [...st().selection];
  // scope: selected container → its children; selection of 2+ → those; else top-level shapes
  const container = sel.length === 1 ? p.nodes.find((n) => n.id === sel[0] && (n.kind === 'container' || n.kind === 'swimlane')) : undefined;
  let scope = container ? p.nodes.filter((n) => n.parentId === container.id) : sel.length > 1 ? p.nodes.filter((n) => sel.includes(n.id)) : p.nodes.filter((n) => !n.parentId && n.kind !== 'text');
  scope = scope.filter((n) => !isNodeLocked(p, n) && isNodeVisible(p, n) && n.kind !== 'container' && n.kind !== 'swimlane');
  if (scope.length < 2) { notify(t('Need at least two shapes to lay out')); return; }
  const ids = new Set(scope.map((n) => n.id));
  // edges between descendants count for their top-level ancestors
  const owner = (id: Id): Id | undefined => { let n = p.nodes.find((x) => x.id === id); while (n && !ids.has(n.id)) n = n.parentId ? p.nodes.find((x) => x.id === n!.parentId) : undefined; return n?.id; };
  const links = p.edges.map((e) => ({ from: owner(e.source.nodeId)!, to: owner(e.target.nodeId)! })).filter((l) => l.from && l.to && l.from !== l.to);
  const boxes = scope.map((n) => ({ id: n.id, ...boundsOf(n) }));
  try {
    const pos = new Map(await layoutInWorker({ boxes, links, opts: { kind, direction } }));
    st().run(applyPositions(pid(), pos, `Layout: ${kind}`));
    env.renderer?.fitTo(pageBounds(page()));
  } catch (e) { notify((e as { timeout?: boolean }).timeout ? (e as Error).message : t('Layout failed') + ': ' + (e as Error).message); }
}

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
      notify(tr('Created {n} showcase pages', { n: bundle.pages.length }));
    }
    return;
  }
  // v1.31: a step simulation is read, so its words follow the app's language (names, steps, notes)
  const p = localizeTemplatePage(t.build());
  p.name = t.id === 'blank' ? `Page ${st().doc.pages.length + 1}` : p.simulation ? t2(t.name) : t.name;
  p.nodes = allowedNodes(p.nodes);
  newPage(p); notify(tr('Created page “{name}”', { name: p.name }));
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
  const { orgAssetData, useOrg } = await import('./org');
  const data = await orgAssetData<import('./org').OrgTemplateData>(id);
  mergeAssets(data.assets);
  const p = duplicatePageData(data.page);
  p.name = useOrg.getState().assets.find((a) => a.id === id)?.name ?? data.page.name ?? p.name;
  p.nodes = allowedNodes(p.nodes);
  newPage(p); notify(t('Created page "{name}"', { name: p.name }));
}
/** Drop an item of an organisation library onto the canvas. */
export async function insertOrgLibraryItem(assetId: string, itemId: string, at?: Vec2) {
  const { orgAssetData } = await import('./org');
  const data = await orgAssetData<import('./org').OrgLibraryData>(assetId);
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

/* ---------------------------------------------------------------- import */

export async function importText(text: string, at?: Vec2, name?: string): Promise<number> {
  const { sniffText, fromMermaid, fromCsv } = await import('../core/io/text-import');
  const kind = sniffText(text);
  let pages: DiagramPage[] = [];
  if (kind === 'json') {
    const { fromJson } = await import('../core/io/export');
    const r = fromJson(text);
    if (r.warnings.length) { notify(r.warnings.length + ' issue(s) fixed while importing — see console'); console.warn(r.warnings); }
    // merge assets & pages into the current document
    st().run(command('Import', (doc) => editDoc(doc, (d) => { Object.assign(d.assets, r.doc.assets); })));
    pages = r.doc.pages;
  } else if (kind === 'drawio') pages = await (await import('../core/io/drawio')).fromDrawioXml(text);
  else if (kind === 'mermaid') pages = [fromMermaid(text)];
  else if (kind === 'sequence') pages = [(await import('../core/io/sequence-import')).fromMermaidSequence(text)];
  else if (kind === 'markdown') pages = [(await import('../core/io/mindmap-import')).fromMarkdownMindmap(text, t('Mind map'))];
  // database schemas open as database pages: DBML code beside the canvas, two-way (SQL → DBML)
  else if (kind === 'dbml' || kind === 'sql' || kind === 'prisma' || kind === 'rails' || kind === 'jpa' || kind === 'laravel') { (await import('./dbml')).importDbmlPage(text, kind, name); return 1; }
  // NoSQL schemas and sample documents: database pages too (MongoDB, Cassandra, DynamoDB, Elasticsearch)
  else if (kind === 'mongo-docs' || kind === 'mongo-schema' || kind === 'mongoose' || kind === 'cql' || kind === 'dynamodb' || kind === 'elasticsearch') { (await import('./dbml')).importDbmlPage(text, kind, name); return 1; }
  else if (kind === 'csv') pages = [fromCsv(text)];
  // rarely used importers are loaded on demand (separate chunks)
  else if (kind === 'compose') pages = [(await import('../core/io/infra-import')).fromCompose(text)];
  else if (kind === 'k8s') pages = [(await import('../core/io/infra-import')).fromKubernetes(text)];
  else throw new Error('Unrecognised format. Supported: Iso Draw JSON, draw.io XML, Mermaid flowchart or sequence diagram, Markdown outline (mind map), CSV, SQL DDL, DBML, Prisma schema, Rails schema.rb, JPA entities (Java), Laravel migrations, MongoDB documents / $jsonSchema / Mongoose, Cassandra CQL, DynamoDB tables, Elasticsearch mappings, docker-compose YAML, Kubernetes manifests.');
  void at;
  if (name && pages.length === 1) pages[0].name = name;
  { const tally = { n: 0 }; pages = pages.map((p) => ({ ...p, nodes: allowedNodes(p.nodes, tally) })); if (tally.n) notifyReplaced(tally.n); }
  // fresh ids so a file can be imported twice (and never collides with existing pages/shapes)
  for (const p of pages) { const name = p.name; const fresh = duplicatePageData(p); fresh.name = name; newPage(fresh); }
  const errs = checkIntegrity({ ...st().doc });
  if (errs.length) console.warn('integrity', errs);
  return pages.length;
}

export async function importFile(file: File) {
  if (file.size > 20e6) throw new Error('File too large (20 MB max)');
  if (/^image\//.test(file.type)) return insertImage(file);
  if (/\.vsdx$/i.test(file.name)) {
    const { fromVsdx } = await import('../core/io/visio');
    const pages = fromVsdx(new Uint8Array(await file.arrayBuffer()));
    for (const imported of pages) newPage(duplicatePageData(imported));
    notify(t('Imported {n} Visio page(s) from {file}', { n: pages.length, file: file.name }));
    return;
  }
  if (/\.gliffy$/i.test(file.name)) {
    const { fromGliffy } = await import('../core/io/gliffy');
    const imported = fromGliffy(await file.text(), file.name.replace(/\.gliffy$/i, ''));
    newPage(duplicatePageData(imported));
    notify(t('Imported Gliffy diagram from {file}', { file: file.name }));
    return;
  }
  const text = await file.text();
  const n = await importText(text, undefined, file.name.replace(/\.[^.]+$/, ''));
  notify(t('Imported {n} page(s) from {file}', { n, file: file.name }));
}

export async function insertImage(file: File, at?: Vec2) {
  // an editable PNG (ours or draw.io's) carries the diagram itself: import it instead of a picture
  if (file.type === 'image/png' && file.size < 40e6) {
    const png = new Uint8Array(await file.arrayBuffer());
    const embedded = await import('../core/io/png').then((m) => m.diagramFromPng(png)).catch(() => null);
    if (embedded) { const n = await importText(embedded.text, at, file.name.replace(/\.png$/i, '')); notify(t('Opened the diagram stored in {file} ({n} page(s))', { file: file.name, n })); return; }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Cannot read image')); img.src = url; });
  const k = Math.min(1, 1024 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  const dataUrl = c.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', .88);
  const hash = await sha1(dataUrl);
  const existing = Object.values(st().doc.assets).find((a) => a.hash === hash);
  const id = existing?.id ?? 'a-' + hash.slice(0, 12);
  // stored and synced by key from the start (the picture itself goes to the picture store once)
  const blob = existing ? null : await blobKeyOf(dataUrl);
  if (!existing) st().run(addAsset({ id, mime: file.type, dataUrl, hash, width: c.width, height: c.height, ...(blob ? { blob } : {}) }));
  const w = 200, h = Math.round((200 * c.height) / c.width);
  addShape('image', at, { assetId: id, text: { title: file.name.replace(/\.[^.]+$/, '').slice(0, 60) }, transform: { width: w, height: h } });
}
async function sha1(s: string) {
  try { const b = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }
  catch { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(16) + s.length.toString(16); }
}

/* ---------------------------------------------------------------- export */

export function download(data: Blob | string, name: string, mime = 'application/octet-stream') {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  // a file made from a project on the server is noted in the audit log (v1.22)
  void import('./cloud').then((C) => C.reportExport(name)).catch(() => undefined);
}
const fileBase = () => (st().doc.name || 'diagram').normalize('NFC').replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'diagram';

export async function exportPng(o: { scale: number; transparent: boolean; fit: boolean; editable?: boolean }) {
  await iconsReady();
  const r = env.renderer; if (!r) return;
  const p = page();
  // the colour the stage shows (page colour, else the theme paper): labels were laid out against it
  const stageBg = getComputedStyle(r.host).backgroundColor;
  const bg = p.background.color || (stageBg && !/rgba\([^)]*,\s*0\)$/.test(stageBg) && stageBg !== 'transparent' ? stageBg : '#f4f1e9');
  const res = await r.exportPng({ ...o, background: bg, bounds: pageBounds(p) });
  let blob = res.blob;
  if (o.editable !== false) {
    // editable PNG: the whole project travels inside the image (re-import it, or open it in diagrams.net)
    try {
      const [{ addTextChunks }, { toJson }, { toDrawioXml }] = await Promise.all([import('../core/io/png'), import('../core/io/export'), import('../core/io/drawio')]);
      const bytes = await addTextChunks(new Uint8Array(await blob.arrayBuffer()), [
        { keyword: 'isodraw', text: toJson(st().doc), compress: true },
        { keyword: 'mxfile', text: encodeURIComponent(toDrawioXml(st().doc)) }
      ]);
      blob = new Blob([bytes as BlobPart], { type: 'image/png' });
    } catch (e) { console.warn('could not embed diagram data', e); }
  }
  download(blob, `${fileBase()}-${p.name}.png`);
  return res;
}
export function displayDocument() {
  const state = st(), source = liveSnapshot(state);
  return source ? { ...state.doc, dataSnapshot: source } : state.doc;
}

export async function exportSvg(o: { transparent: boolean; scale: number; dark?: boolean }) {
  const { pageToSvg } = await import('../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const { svg } = pageToSvg(page(), displayDocument(), { transparent: o.transparent, scale: o.scale, flowAnimation: true, dark: o.dark });
  download(svg, `${fileBase()}-${page().name}.svg`, 'image/svg+xml');
}
/** The document cut down to one page (export "this page"): tour stops on other pages go too. */
function onlyPage<D extends { pages: DiagramPage[]; tour?: { pageId: string }[] }>(doc: D, pageId: string): D {
  return { ...doc, pages: doc.pages.filter((p) => p.id === pageId), ...(doc.tour ? { tour: doc.tour.filter((x) => x.pageId === pageId) } : {}) };
}
/** file name: the project, plus the page when only one page goes out */
const exportBase = (whole: boolean) => whole || st().doc.pages.length < 2 ? fileBase()
  : `${fileBase()}-${(page().name || 'page').replace(/[^\p{L}\p{N}\- ]+/gu, '').trim().replace(/\s+/g, '-') || 'page'}`;
/** Export options: `whole` = every page of the project; otherwise only the page on screen. */
export const exportJson = async (o: { whole?: boolean } = {}) => { const { toJson } = await import('../core/io/export'); const d = o.whole ? st().doc : onlyPage(st().doc, st().pageId); download(toJson(d), `${exportBase(!!o.whole)}.isodraw.json`, 'application/json'); };
export const exportDrawio = async (o: { whole?: boolean } = {}) => { const { toDrawioXml } = await import('../core/io/drawio'); const d = o.whole ? st().doc : onlyPage(st().doc, st().pageId); download(toDrawioXml(d), `${exportBase(!!o.whole)}.drawio`, 'application/xml'); };
export const exportHtml = async (o: { dark?: boolean; whole?: boolean } = {}) => { await iconsReady(); const { toHtmlViewer } = await import('../core/io/export'); const d = o.whole ? displayDocument() : onlyPage(displayDocument(), st().pageId); download(toHtmlViewer(d, o), `${exportBase(!!o.whole)}-viewer.html`, 'text/html'); };

/** Print the SVG pages directly so the browser can retain vector paths and text.
 *  A page with a paper size prints one sheet per tile at 100 % (draw.io's page view);
 *  "fit to drawing" prints the whole page scaled onto one A4 landscape sheet as before. */
export async function printVectorPdf(allPages = true, dark = false) {
  const { pageToSvg, cropSvg } = await import('../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const doc = displayDocument(), pages = allPages ? doc.pages : [page()];
  const frame = document.createElement('iframe');
  frame.title = 'Vector PDF print view';
  Object.assign(frame.style, { position: 'fixed', width: '1px', height: '1px', left: '-10px', top: '0', border: '0' });
  const sections: string[] = [], pageCss: string[] = [];
  let n = 0;
  pages.forEach((p, index) => {
    const result = pageToSvg(p, doc, { vectorPrint: true, dark });
    // page-local filter and clip IDs get distinct names in the print document (one copy per sheet)
    const local = (svg: string) => { const id = n++; return { id, svg: svg.replace(/(id="|url\(#|href="#)([\w-]+)/g, (_, prefix, name) => prefix + 'p' + id + '-' + name) }; };
    const tiles = paperTiles(p.paper, pageBounds(p));
    if (!tiles) {
      const { id, svg } = local(result.svg);
      pageCss.push(`section.pg${id} { height: 175mm; }`);
      sections.push(`<section class="pg${id}">${svg}</section>`);
      return;
    }
    const { sheet } = tiles, aw = sheet.w - sheet.margin * 2, ah = sheet.h - sheet.margin * 2;
    pageCss.push(`@page sheet${index} { size: ${sheet.w}mm ${sheet.h}mm; margin: ${sheet.margin}mm; }`);
    for (const r of tileRects(tiles)) {
      const { id, svg } = local(cropSvg(result.svg, result.origin, r, `${aw.toFixed(2)}mm`, `${ah.toFixed(2)}mm`));
      pageCss.push(`section.pg${id} { page: sheet${index}; height: ${(ah - .5).toFixed(2)}mm; place-items: start; }`);
      sections.push(`<section class="pg${id}">${svg}</section>`);
    }
  });
  frame.onload = async () => {
    const target = frame.contentWindow;
    if (!target) { frame.remove(); return; }
    await target.document.fonts.ready;
    target.addEventListener('afterprint', () => frame.remove(), { once: true });
    target.focus();
    target.print();
  };
  frame.srcdoc = `<!doctype html><html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><style>
    @page { size: A4 landscape; margin: 8mm; }
    body { margin: 0; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    section { display: grid; place-items: center; break-after: page; overflow: hidden; }
    ${pageCss.join('\n')}
    section:last-child { break-after: auto; }
    svg { width: 100%; height: 100%; }
    </style><body>${sections.join('')}</body></html>`;
  document.body.append(frame);
}

/** PDF: every page (or, with a paper size, every sheet tile) rendered from its SVG to a JPEG,
 *  then packed by the tiny PDF writer. Tiles print at 100 % on their sheet. */
export async function exportPdf(allPages = true) {
  const { pageToSvg, cropSvg } = await import('../core/io/svg'); // v1.36: not in the start-up download
  await iconsReady();
  const doc = displayDocument(), pages = allPages ? doc.pages : [page()];
  const out: { jpeg: Uint8Array; width: number; height: number; sheetMm?: { w: number; h: number; margin: number } }[] = [];
  const rasterise = async (svg: string, w: number, h: number) => {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('SVG render failed')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    const x = c.getContext('2d')!; x.fillStyle = '#ffffff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', .92));
    return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height };
  };
  for (const p of pages) {
    const tiles = paperTiles(p.paper, pageBounds(p));
    if (!tiles) {
      const { svg, width, height } = pageToSvg(p, doc, { scale: 2 });
      out.push({ ...(await rasterise(svg, width, height)), sheetMm: paperMm(p.paper) ?? undefined });
      continue;
    }
    const full = pageToSvg(p, doc, {});
    // ~200 dpi: sharp on paper without huge files
    const k = 200 / 96;
    for (const r of tileRects(tiles)) {
      const w = r.width * k, h = r.height * k;
      out.push({ ...(await rasterise(cropSvg(full.svg, full.origin, r, w.toFixed(0), h.toFixed(0)), w, h)), sheetMm: tiles.sheet });
    }
  }
  const { jpegsToPdf } = await import('../core/io/export');
  download(new Blob([jpegsToPdf(out) as BlobPart], { type: 'application/pdf' }), `${fileBase()}.pdf`);
}

/* ---------------------------------------------------------------- projects */

export async function newProject(fromTemplate = 'architecture') {
  const doc = createDocument('Untitled diagram');
  // a new project starts from the template only when this user may use it (else a blank page)
  const tpl = templateAllowed(fromTemplate) ? await templateById(fromTemplate) : undefined;
  if (tpl?.buildBundle) { const bundle = tpl.buildBundle(); doc.pages = bundle.pages; bundle.install(doc); doc.name = tpl.name; }
  else if (tpl) { const p = tpl.build(); p.name = tpl.name; doc.pages = [p]; }
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  st().setDoc(doc);
  try { st().set({ saveState: await saveProject(doc) }); } catch { st().set({ saveState: 'error' }); }
}
export async function openProject(id: string) {
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  const r = await loadProject(id);
  st().setDoc(r.doc);
  restoreHistory(r.history, r.doc);
  st().set({ saveState: 'saved', canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel });
  if (r.warnings.length) notify(t('{n} issue(s) fixed while opening', { n: r.warnings.length }));
}
export async function duplicateProject() {
  const d: DiagramDocument = JSON.parse(JSON.stringify(st().doc)); d.id = uid('d-'); d.name = st().doc.name + ' (copy)';
  try { if (await saveProject(st().doc) !== 'saved') throw new Error('IndexedDB unavailable'); } catch { notify(t('Could not save the current project to IndexedDB. It has not been replaced.')); return; }
  st().setDoc(d); notify(t('Project duplicated'));
  try { st().set({ saveState: await saveProject(d) }); } catch { st().set({ saveState: 'error' }); }
}
export const renameProject = (name: string) => st().run(renameDocument(name.trim().slice(0, 120) || st().doc.name));
export async function removeProject(id: string) { await deleteProject(id); if (id === st().doc.id) { const list = await listProjects(); if (list[0]) await openProject(list[0].id); else await newProject('blank'); } }

/* ---------------------------------------------------------------- view */

export const fit = () => {
  const r = env.renderer; if (!r) return;
  r.fitTo(pageBounds(page()), true, 60, r.host ? canvasInsets(r.host) : undefined);
};
export function zoomSelection() { const p = page(); const r = unionRect([...st().selection].map((id) => p.nodes.find((n) => n.id === id)).filter((n): n is NonNullable<typeof n> => !!n).map(boundsOf)); if (r) env.renderer?.fitTo(r); }
export function toggleMode() { const m = st().mode === '3d' ? '2d' : '3d'; st().set({ mode: m }); }

/* ---------------------------------------------------------------- scratchpad (custom library) */

export async function addToScratchpad() {
  const frag = copyFragment(page(), [...st().selection]); if (!frag.nodes.length) { notify(t('Select shapes to add to the scratchpad')); return; }
  const name = frag.nodes.find((n) => n.kind !== 'group')?.text.title || 'Item';
  const { thumbFor } = await import('../core/io/library');
  const item = { id: uid('li-'), name, nodes: frag.nodes, edges: frag.edges, thumb: thumbFor(st().doc, frag) };
  st().run(command('Add to scratchpad', (doc) => editDoc(doc, (d) => {
    if (!d.libraries.some((l) => l.id === 'scratchpad')) d.libraries = [{ id: 'scratchpad', name: 'Scratchpad', items: [] }, ...d.libraries];
    d.libraries = d.libraries.map((l) => (l.id === 'scratchpad' ? { ...l, items: [...l.items, item] } : l));
  })));
  notify(t('Added to scratchpad'));
}
export function insertLibraryItem(libId: string, itemId: string, at?: Vec2) {
  const it = st().doc.libraries.find((l) => l.id === libId)?.items.find((i) => i.id === itemId); if (!it) return;
  const b = unionRect(it.nodes.map(boundsOf)); const c = at ?? viewCenter();
  const { cmd, ids } = pasteFragment(pid(), { nodes: allowedNodes(it.nodes), edges: it.edges }, b ? { x: c.x - (b.x + b.width / 2), y: c.y - (b.y + b.height / 2) } : { x: 0, y: 0 }, page().activeLayerId);
  st().run(cmd); st().select(ids);
}
export function removeLibraryItem(libId: string, itemId: string) {
  st().run(command('Remove from library', (doc) => editDoc(doc, (d) => { d.libraries = d.libraries.map((l) => (l.id === libId ? { ...l, items: l.items.filter((i) => i.id !== itemId) } : l)); })));
}

export function setNodeRect(id: Id, patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number; z: number; depth: number }>) {
  st().run(setTransform(pid(), [id], patch));
}

export { createPage };

/* ---------------------------------------------------------------- selection helpers (context menu) */

const selNodes = () => { const p = page(); return [...st().selection].map((id) => p.nodes.find((n) => n.id === id)).filter((n): n is NonNullable<typeof n> => !!n); };
const selEdges = () => { const p = page(); return [...st().selection].map((id) => p.edges.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e); };

/** Select the children of the selected groups / containers. */
export function selectChildren() {
  const p = page(), ids = selNodes().flatMap((n) => p.nodes.filter((c) => c.parentId === n.id).map((c) => c.id));
  if (!ids.length) { notify(t('No children')); return; }
  st().select(ids);
}
/** Select every visible shape of the same type as the selection (draw.io "Select similar"). */
export function selectSameType() {
  const p = page(), types = new Set(selNodes().map((n) => n.type));
  st().select(p.nodes.filter((n) => types.has(n.type) && n.kind !== 'group' && isNodeVisible(p, n)).map((n) => n.id));
  notify(t('{n} shape(s) selected', { n: st().selection.size }));
}
/** Select shapes with the same fill colour. */
export function selectSameFill() {
  const p = page(), fills = new Set(selNodes().map((n) => n.style.fill.toLowerCase()));
  st().select(p.nodes.filter((n) => fills.has(n.style.fill.toLowerCase()) && n.kind !== 'group' && isNodeVisible(p, n)).map((n) => n.id));
}
/** Add the connectors and direct neighbours of the selected shapes. */
export function selectConnected(mode: 'edges' | 'neighbours' | 'downstream' = 'neighbours') {
  const p = page(), ids = new Set(selNodes().map((n) => n.id));
  if (mode === 'edges') { st().select(p.edges.filter((e) => ids.has(e.source.nodeId) || ids.has(e.target.nodeId)).map((e) => e.id)); return; }
  const out = new Set(ids), queue = [...ids];
  while (queue.length) {
    const id = queue.shift()!;
    for (const e of p.edges) {
      const next = e.source.nodeId === id ? e.target.nodeId : mode === 'neighbours' && e.target.nodeId === id ? e.source.nodeId : undefined;
      if (!next || out.has(next)) continue;
      out.add(next); out.add(e.id); if (mode === 'downstream') queue.push(next);
    }
    if (mode === 'neighbours') { for (const e of p.edges) if (e.source.nodeId === id || e.target.nodeId === id) out.add(e.id); }
  }
  st().select([...out]);
}

/** Sub-page containing only the selection (+ descendants) and the connectors between them. */
function selectionPage(): DiagramPage | null {
  const p = page(), roots = selNodes(); if (!roots.length) return null;
  const ids = new Set(roots.flatMap((n) => [n.id, ...descendantsOf(p, n.id).map((d) => d.id)]));
  return { ...p, nodes: p.nodes.filter((n) => ids.has(n.id)), edges: p.edges.filter((e) => ids.has(e.source.nodeId) && ids.has(e.target.nodeId)) };
}
async function svgToPng(svg: string, w: number, h: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Cannot rasterise SVG')); img.src = url; });
    const c = document.createElement('canvas'); c.width = Math.ceil(w * scale); c.height = Math.ceil(h * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Encoding failed'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
/** Copy the selection to the system clipboard as a PNG (falls back to download). */
export async function copySelectionAsImage() {
  const { pageToSvg } = await import('../core/io/svg');
  await iconsReady();
  const sp = selectionPage(); if (!sp) { notify(t('Select shapes first')); return; }
  const { svg, width, height } = pageToSvg(sp, st().doc, { transparent: false, padding: 16 });
  const blob = await svgToPng(svg, width, height, 2);
  try {
    const CI = (window as unknown as { ClipboardItem?: new (d: Record<string, Blob>) => unknown }).ClipboardItem;
    if (!CI || !navigator.clipboard?.write) throw new Error('no clipboard');
    await navigator.clipboard.write([new CI({ 'image/png': blob }) as ClipboardItem]);
    notify(t('Image copied to clipboard'));
  } catch { download(blob, `${fileBase()}-selection.png`); notify(t('Clipboard unavailable — image downloaded')); }
}
export async function exportSelection(fmt: 'svg' | 'png3d') {
  const { pageToSvg } = await import('../core/io/svg');
  await iconsReady();
  const sp = selectionPage(); if (!sp) { notify(t('Select shapes first')); return; }
  if (fmt === 'svg') { const { svg } = pageToSvg(sp, st().doc, { transparent: true, flowAnimation: true }); download(svg, `${fileBase()}-selection.svg`, 'image/svg+xml'); return; }
  const r = env.renderer; if (!r) return;
  const b = unionRect(sp.nodes.map(boundsOf));
  void r.exportPng({ scale: 2, transparent: true, fit: true, background: '', bounds: b }).then((res) => download(res.blob, `${fileBase()}-selection.png`));
}

/** Insert a bend point on a connector at a canvas point (context menu "Add waypoint"). */
export function addWaypointAt(edgeId: Id, at: Vec2) {
  const r = env.renderer, e = page().edges.find((x) => x.id === edgeId); if (!e) return;
  const route = r?.routeOf(edgeId) ?? [];
  const ctrl = e.waypoints.length ? e.waypoints : route.slice(1, -1);
  // insert after the nearest control segment
  const pts = [route[0] ?? at, ...ctrl, route[route.length - 1] ?? at];
  let best = 0, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1]; const t = Math.max(0, Math.min(1, ((at.x - a.x) * (b.x - a.x) + (at.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2 || 1))); const d = Math.hypot(a.x + t * (b.x - a.x) - at.x, a.y + t * (b.y - a.y) - at.y); if (d < bd) { bd = d; best = i; } }
  const next = [...ctrl]; next.splice(best, 0, { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 });
  st().run(updateEdges(pid(), [edgeId], (x) => { x.waypoints = next; x.router = 'manual'; }, 'Add waypoint'));
}

/** Clone + connect from the selected shape (Alt+Shift+Arrow, like draw.io). */
export function cloneConnectSelected(dir: Side) {
  const n = selNodes().find((x) => x.kind !== 'group' && x.kind !== 'container' && x.kind !== 'swimlane');
  if (n) cloneAndConnect(n.id, dir);
}

/** Jump to a point in history: negative = undo n steps, positive = redo n steps. */
export function jumpHistory(steps: number) {
  for (let i = 0; i < Math.abs(steps); i++) (steps < 0 ? st().undo : st().redo)();
}

/** Turn selected shapes into a container that wraps them (draw.io "Group into container"). */
export function wrapInContainer() {
  const ns = selNodes(); if (!ns.length) return;
  const b = unionRect(ns.map(boundsOf))!, pad = 30;
  const p = page(), layer = ns[0].layerId;
  const c = createNode('container', b.x + b.width / 2, b.y + b.height / 2 - 10, layer, { transform: { width: b.width + pad * 2, height: b.height + pad * 2 + 20 }, text: { title: 'Container' } });
  c.transform = { ...c.transform, x: b.x - pad, y: b.y - pad - 20 };
  const parentOk = new Set(p.nodes.filter((x) => x.kind !== 'group').map((x) => x.id));
  c.parentId = ns[0].parentId && parentOk.has(ns[0].parentId) && ns.every((x) => x.parentId === ns[0].parentId) ? ns[0].parentId : undefined;
  st().run(command('Wrap in container', (doc) => {
    const withC = addNodes(pid(), [c]).apply(doc);
    return updateNodes(pid(), ns.map((x) => x.id), (x) => { x.parentId = c.id; }).apply(withC);
  }));
  st().select([c.id]);
}

/** Paste only the size of the copied style source onto the selection. */
export function matchSize(dim: 'w' | 'h' | 'both') {
  const ns = selNodes(); if (ns.length < 2) { notify(t('Select 2+ shapes; the first one is the reference')); return; }
  const ref = ns[0].transform;
  st().run(updateNodes(pid(), ns.slice(1).map((n) => n.id), (n) => { n.transform = { ...n.transform, ...(dim !== 'h' ? { width: ref.width } : {}), ...(dim !== 'w' ? { height: ref.height } : {}) }; }, 'Match size'));
}

export { selEdges };

/* ---------------------------------------------------------------- comments */

/** Open the comment composer: at a point (comment tool) or on the selected shape (shortcut / menu). */
export function startComment(at?: Vec2, nodeId?: Id) {
  const p = page();
  if (!at) {
    const n = selNodes()[0];
    if (n) { const b = boundsOf(n); at = { x: b.x + b.width - 8, y: b.y + 8 }; nodeId = n.id; }
    else at = viewCenter();
  }
  if (nodeId && !p.nodes.some((n) => n.id === nodeId)) nodeId = undefined;
  if (!st().settings.showComments) st().setSettings({ showComments: true });
  st().set({ commentUi: { draft: { x: at.x, y: at.y, nodeId } } });
}
export function postComment(text: string) {
  const ui = st().commentUi; if (!ui || !('draft' in ui) || !text.trim()) return;
  const p = page(), node = ui.draft.nodeId ? p.nodes.find((n) => n.id === ui.draft.nodeId) : undefined;
  const { cmd, id } = addComment(pid(), { x: ui.draft.x, y: ui.draft.y, text: text.trim(), author: authorName() }, node);
  st().run(cmd);
  // the comment list sat next to Layers before v1.28: switch from Layers to it, but never away from the library
  st().set({ commentUi: { id }, ...(st().leftTab === 'layers' ? { leftTab: 'comments' as const } : {}) });
}
export const authorName = () => st().settings.author.trim() || 'Me';
export function focusComment(id: Id) {
  const p = page(), c = (p.comments ?? []).find((x) => x.id === id); if (!c) return;
  const at = commentPoint(p, c);
  env.renderer?.focus(at);
  st().set({ commentUi: { id } });
}

/* ---------------------------------------------------------------- libraries */

export async function exportLibrary(libId: string, format: 'json' | 'drawio' = 'json') {
  const lib = st().doc.libraries.find((l) => l.id === libId); if (!lib) return;
  const { libraryToDrawio, libraryToJson } = await import('../core/io/library');
  const base = (lib.name || 'library').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'library';
  if (format === 'drawio') download(libraryToDrawio(lib, st().doc), `${base}.xml`, 'application/xml');
  else download(libraryToJson(lib), `${base}.isolib.json`, 'application/json');
}

/** SVG/PNG files → shapes in the "My shapes" library (drag onto the canvas like any shape). */
export async function importShapeFiles(files: File[]) {
  const assets: DiagramDocument['assets'] = {};
  const items: LibraryItem[] = [];
  for (const file of files.slice(0, 50)) {
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 60) || 'Shape';
    const isSvg = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml';
    if (!isSvg && !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) { notify(t('{file}: use SVG, PNG, JPG, WebP or GIF', { file: file.name })); continue; }
    if (file.size > 2e6) { notify(t('{file}: over 2 MB, skipped', { file: file.name })); continue; }
    let dataUrl: string, mime: string, w = 120, h = 120;
    if (isSvg) {
      // light sanitise: no scripts, no event handlers, no external loads via <use>/href="http…"
      const text = (await file.text())
        .replace(/<script[\s\S]*?<\/script\s*>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
        .replace(/(xlink:href|href)\s*=\s*("https?:[^"]*"|'https?:[^']*')/gi, '');
      if (!/<svg[\s>]/i.test(text)) { notify(t('{file}: not an SVG document', { file: file.name })); continue; }
      const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(text);
      const wa = /<svg[^>]*\swidth\s*=\s*["']([\d.]+)/i.exec(text), ha = /<svg[^>]*\sheight\s*=\s*["']([\d.]+)/i.exec(text);
      w = Number(vb?.[1] ?? wa?.[1]) || 120; h = Number(vb?.[2] ?? ha?.[1]) || 120;
      mime = 'image/svg+xml';
      dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
    } else {
      const url = URL.createObjectURL(file);
      const img = new Image();
      try { await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('bad image')); img.src = url; }); }
      catch { URL.revokeObjectURL(url); notify(t('{file}: cannot read this image', { file: file.name })); continue; }
      const k = Math.min(1, 512 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      mime = file.type === 'image/png' || file.type === 'image/gif' ? 'image/png' : 'image/jpeg';
      dataUrl = c.toDataURL(mime, .9); w = c.width; h = c.height;
    }
    const hash = await sha1(dataUrl);
    const existing = Object.values({ ...st().doc.assets, ...assets }).find((a) => a.hash === hash);
    const id = existing?.id ?? 'a-' + hash.slice(0, 12);
    const blob = existing ? null : await blobKeyOf(dataUrl);
    if (!existing) assets[id] = { id, mime, dataUrl, hash, width: Math.round(w), height: Math.round(h), ...(blob ? { blob } : {}) };
    // normalise placement size: longest side 120 canvas px
    const k2 = 120 / Math.max(w, h, 1);
    const node = createNode('image', 0, 0, '', { assetId: id, text: { title: name }, transform: { x: 0, y: 0, width: Math.round(w * k2), height: Math.round(h * k2) } });
    // a small preview for the library panel (not a second copy of the whole picture in the document)
    items.push({ id: uid('li-'), name, nodes: [node], edges: [], thumb: await smallThumb(dataUrl) });
  }
  if (!items.length) return;
  st().run(command('Import custom shapes', (doc) => editDoc(doc, (d) => {
    Object.assign(d.assets, assets);
    if (!d.libraries.some((l) => l.id === 'custom')) d.libraries = [...d.libraries, { id: 'custom', name: 'My shapes', items: [] }];
    d.libraries = d.libraries.map((l) => (l.id === 'custom' ? { ...l, items: [...l.items, ...items] } : l));
  })));
  notify(t('{n} shape(s) added to “My shapes” — drag them from the library panel', { n: items.length }));
}

export async function importLibrary(file: File) {
  if (file.size > 20e6) throw new Error('Library file too large (20 MB max)');
  const assets: DiagramDocument['assets'] = {};
  const { parseLibrary, thumbFor } = await import('../core/io/library');
  const lib = await parseLibrary(await file.text(), file.name, assets);
  lib.items = lib.items.map((it) => ({ ...it, thumb: thumbFor({ ...st().doc, assets: { ...st().doc.assets, ...assets } }, it) }));
  st().run(command('Import library', (doc) => editDoc(doc, (d) => { Object.assign(d.assets, assets); d.libraries = [...d.libraries, lib]; })));
  notify(t('Library “{name}” added ({n} shapes)', { name: lib.name, n: lib.items.length }));
}
export function removeLibrary(libId: string) {
  st().run(command('Remove library', (doc) => editDoc(doc, (d) => { d.libraries = d.libraries.filter((l) => l.id !== libId); })));
}

/** Collapse selected expanded containers, or expand them if all are collapsed. */
export function toggleCollapse() {
  const cs = selNodes().filter((n) => n.kind === 'container' || n.kind === 'swimlane' || n.kind === 'table');
  if (!cs.length) { notify(t('Select a container, swimlane or table')); return; }
  const collapse = cs.some((n) => !n.collapsed);
  st().run(setCollapsed(pid(), cs.map((n) => n.id), collapse));
}


/* ------------------------------------------------------------ links & sub-diagrams */
/** Follow a shape link: "#page:" opens that page (remembering where we came from), web and mail links open outside. */
export function followLink(link: string | undefined) {
  if (!link) return;
  const target = linkedPageId(link, st().doc.pages);
  if (link.startsWith('#page:')) {
    if (!target) { notify(t('The linked page no longer exists')); return; }
    if (target === pid()) return;
    // Going to a page already on the trail (a sub-process's link back to the overview) climbs back up
    // the trail instead of adding to it, so the overview does not offer "Back to <sub-process>".
    const stack = st().pageBack, at = stack.lastIndexOf(target);
    const back = at >= 0 ? stack.slice(0, at) : [...stack, pid()].slice(-20);
    st().setPage(target); st().set({ pageBack: back });
    return;
  }
  if (/^(https?:\/\/|mailto:)/i.test(link)) window.open(link, '_blank', 'noopener,noreferrer');
}
/** Back to the page we followed a link from. */
export function pageBackOne() {
  const back = [...st().pageBack];
  let id = back.pop();
  while (id && !st().doc.pages.some((p) => p.id === id)) id = back.pop();
  st().set({ pageBack: back });
  if (id) st().setPage(id);
}
/** Fold the selected shapes into a new page and leave one linked block in their place. */
export function makeSubDiagramFromSelection(name?: string) {
  const ids = [...st().selection].filter((id) => page().nodes.some((n) => n.id === id));
  if (!ids.length) { notify(t('Select the shapes to move into a sub-diagram first')); return; }
  const title = (name ?? '').trim() || `${page().name} · ${t('detail')} ${st().doc.pages.length}`;
  const r = makeSubDiagram(pid(), ids, title);
  if (!st().run(r.cmd)) return;
  const res = r.result();
  if (res) { st().select([res.blockId]); notify(t('Sub-diagram created — Alt/⌥+click the block (or use “Open link”) to go inside')); }
}
/** Give a shape its own new, empty sub-diagram page and link it. */
export function linkToNewPage(nodeId: Id) {
  const n = page().nodes.find((x) => x.id === nodeId); if (!n) return;
  const p = createPage(n.text.title?.trim() || t('Sub-diagram'));
  const r = addPage(p, st().doc.pages.findIndex((x) => x.id === pid()) + 1);
  st().run(command('Link to new page', (doc) => {
    const withPage = r.cmd.apply(doc);
    return editDoc(withPage, (d) => {
      const i = d.pages.findIndex((x) => x.id === pid()); if (i < 0) return false;
      d.pages[i] = { ...d.pages[i], nodes: d.pages[i].nodes.map((x) => (x.id === nodeId ? { ...x, link: pageLink(p.id), style: { ...x.style, multiple: true } } : x)) };
    });
  }));
}

/** A ≤ 88×80 PNG of a picture, for library thumbnails (undefined if the browser cannot draw it). */
async function smallThumb(src: string): Promise<string | undefined> {
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('bad image')); img.src = src; });
    const w = img.naturalWidth || 88, h = img.naturalHeight || 80, k = Math.min(1, 88 / w, 80 / h);
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } catch { return undefined; }
}

/** v1.38: select blocks / connectors by id (an AI action's objects): on the page that has them, and bring them into view */
export function selectIds(ids: string[]) {
  const s = st(); if (!ids.length) return;
  const page = s.doc.pages.find((p) => p.nodes.some((n) => ids.includes(n.id)) || p.edges.some((e) => ids.includes(e.id)));
  if (!page) { notify(t('Those objects are no longer in the diagram')); return; }
  if (page.id !== s.pageId) s.setPage(page.id);
  const present = ids.filter((id) => page.nodes.some((n) => n.id === id) || page.edges.some((e) => e.id === id));
  st().select(present);
  const nodes = page.nodes.filter((n) => present.includes(n.id));
  if (nodes.length && env.renderer) {
    const x0 = Math.min(...nodes.map((n) => n.transform.x)), x1 = Math.max(...nodes.map((n) => n.transform.x + n.transform.width));
    const y0 = Math.min(...nodes.map((n) => n.transform.y)), y1 = Math.max(...nodes.map((n) => n.transform.y + n.transform.height));
    env.renderer.view.goal = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
}
