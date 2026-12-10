/** Editor actions: adding, connecting, dragging in, copying / pasting and arranging shapes. */
import { t } from '../../i18n';
import { boundsOf, createEdge, createNode, descendantsOf, isNodeLocked, isNodeVisible, selectionRoot, uid, unionRect } from '../../core/model';
import { addEdge, addNodes, dropInto, alignNodes, applyStyle, copyFragment, deleteItems, distributeNodes, groupNodes, moveNodes, pasteFragment, pickStyle, reorder, reverseEdges, setPageProps, setTransform, ungroupNodes, updateEdges, updateNodes, type AlignMode, type ZMove } from '../../core/ops';
import type { Id, Side, Vec2 } from '../../core/types';
import { allowedNodes, env, notify, page, pid, shapeBlocked, st, viewCenter } from './base';
import { importText } from './importing';

/* ---------------------------------------------------------------- shapes & connectors */


export function addShape(type: string, at?: Vec2, extra: Parameters<typeof createNode>[4] = {}) {
  if (shapeBlocked(type)) return undefined;
  const p = page();
  let c = at ?? viewCenter();
  if (!at) { // avoid stacking: nudge until free
    for (let k = 0; k < 20 && p.nodes.some((n) => n.kind !== 'container' && n.kind !== 'swimlane' && Math.abs(n.transform.x + n.transform.width / 2 - c.x) < 30 && Math.abs(n.transform.y + n.transform.height / 2 - c.y) < 30); k++) c = { x: c.x + 30, y: c.y + 30 };
  }
  if (st().settings.snap) c = { x: Math.round(c.x / 10) * 10, y: Math.round(c.y / 10) * 10 };
  const layer = p.layers.find((l) => l.id === p.activeLayerId) ?? p.layers[0];
  if (!layer.visible && !layer.locked) notify(`Layer "${layer.name}" is hidden — shape added anyway`);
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
  if (layer && !layer.visible) notify(`Layer "${layer.name}" is hidden — shape added anyway`);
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
  notify(`Copied ${frag.nodes.filter((n) => n.kind !== 'group').length} shape(s)`);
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
  const { sniffText } = await import('../../core/io/text-import'); // v1.23: text importers are their own chunk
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

export function setNodeRect(id: Id, patch: Partial<{ x: number; y: number; width: number; height: number; rotation: number; z: number; depth: number }>) {
  st().run(setTransform(pid(), [id], patch));
}
