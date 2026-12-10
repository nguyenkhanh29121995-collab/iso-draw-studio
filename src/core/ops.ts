/**
 * Document operations. Each export returns a Command; nothing here touches the DOM or three.js.
 * Graph integrity rules enforced here:
 *  - deleting a node deletes its descendants and every edge attached to any of them
 *  - edges always reference existing node ids (+ optional port id)
 *  - group bounds are recomputed bottom-up after every geometric change
 *  - copy/paste/duplicate remap ids of nodes, parents, edges, ports and action targets
 */
import { command, editDoc, editPage, type Command, type PageDraft } from './history';
import {
  boundsOf, centerOf, clone, COLLAPSED_HEIGHT, createEdge, createLayer, createNode, createPage, descendantsOf, inflate, isNodeLocked, rectContains, uid, unionRect
} from './model';
import { shownColumns, tableRowsHeight, tableCapacity, resizeTableHeight, TABLE_HEADER, TABLE_ROW } from './tableLayout';
import { ER_HEADS } from './types';
import { remapSimulation } from './simulation';
import type {
  CommentReply, DiagramComment, DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, EdgeStyle, Guide, Id, Layer, NodeStyle, Rect, TextStyle, Transform, Vec2
} from './types';

const snap = (v: number, g: number) => (g > 0 ? Math.round(v / g) * g : v);

/* ---------------------------------------------------------------- helpers */

/** Recompute bounds of every group from its children (deepest first). */
export function refreshGroups(d: PageDraft) {
  const groups = d.page.nodes.filter((n) => n.kind === 'group');
  const depth = (n: DiagramNode) => { let k = 0, p = n.parentId; while (p && k < 64) { k++; p = d.get(p)?.parentId; } return k; };
  groups.sort((a, b) => depth(b) - depth(a));
  for (const g of groups) {
    const kids = d.page.nodes.filter((n) => n.parentId === g.id);
    if (!kids.length) { d.removeNodes(new Set([g.id])); continue; }
    const r = unionRect(kids.map(boundsOf))!;
    const cur = g.transform;
    if (cur.x !== r.x || cur.y !== r.y || cur.width !== r.width || cur.height !== r.height) {
      const m = d.node(g.id)!;
      m.transform = { ...m.transform, x: r.x, y: r.y, width: r.width, height: r.height, z: Math.min(...kids.map((k) => k.transform.z)) };
    }
  }
}

/** Nodes plus all their descendants, without duplicates. */
export function withDescendants(page: DiagramPage, ids: Iterable<Id>): Set<Id> {
  const out = new Set<Id>();
  for (const id of ids) { out.add(id); for (const c of descendantsOf(page, id)) out.add(c.id); }
  return out;
}

/** Grow containers so that their children fit (draw.io "extend parent"). */
export function growContainers(d: PageDraft, pad = 16, only?: Id) {
  for (const c of d.page.nodes) {
    if ((only && c.id !== only) || (c.kind !== 'container' && c.kind !== 'swimlane') || c.collapsed) continue;
    const kids = d.page.nodes.filter((n) => n.parentId === c.id);
    if (!kids.length) continue;
    const head = c.kind === 'swimlane' ? 0 : 28;
    const r = unionRect([{ x: c.transform.x, y: c.transform.y, width: c.transform.width, height: c.transform.height }, ...kids.map((k) => {
      const b = boundsOf(k); return { x: b.x - pad, y: b.y - pad - head, width: b.width + 2 * pad, height: b.height + 2 * pad + head };
    })])!;
    const t = c.transform;
    if (r.x < t.x || r.y < t.y || r.width > t.width + 0.01 || r.height > t.height + 0.01) {
      const m = d.node(c.id)!;
      m.transform = { ...t, x: r.x, y: r.y, width: r.width, height: r.height };
    }
  }
}

/* ---------------------------------------------------------------- nodes */

export const addNodes = (pageId: Id, nodes: DiagramNode[], edges: DiagramEdge[] = [], label = 'Add shape'): Command =>
  command(label, (doc) => editPage(doc, pageId, (d) => {
    const zones = nodes.filter((n) => n.kind === 'container' || n.kind === 'swimlane');
    const rest = nodes.filter((n) => !zones.includes(n));
    if (zones.length) d.addNodes(zones, firstNonBackground(d.page));
    if (rest.length) d.addNodes(rest);
    if (edges.length) d.addEdges(edges.filter((e) => (d.has(e.source.nodeId) || e.source.point) && (d.has(e.target.nodeId) || e.target.point)));
    reparent(d, nodes.map((n) => n.id));
    growContainers(d); refreshGroups(d);
  }));

function firstNonBackground(page: DiagramPage) {
  const i = page.nodes.findIndex((n) => n.kind !== 'container' && n.kind !== 'swimlane');
  return i < 0 ? page.nodes.length : i;
}

export const updateNodes = (pageId: Id, ids: Id[], fn: (n: DiagramNode) => void, label = 'Edit'): Command =>
  command(label, (doc) => editPage(doc, pageId, (d) => {
    let any = false;
    for (const id of ids) { const n = d.node(id); if (n) { fn(n); any = true; } }
    if (!any) return false;
    refreshGroups(d);
  }));

/** Styling a group styles its leaf shapes (draw.io behaviour). */
function styleTargets(d: PageDraft, ids: Id[]): Id[] {
  const out: Id[] = [];
  for (const id of withDescendants(d.page, ids)) { const n = d.get(id); if (n && n.kind !== 'group') out.push(id); }
  return out;
}
export const setStyle = (pageId: Id, ids: Id[], patch: Partial<NodeStyle>): Command =>
  command('Change style', (doc) => editPage(doc, pageId, (d) => {
    const t = styleTargets(d, ids); if (!t.length) return false;
    for (const id of t) { const n = d.node(id)!; n.style = { ...n.style, ...patch }; }
  }));
export const setTextStyle = (pageId: Id, ids: Id[], patch: Partial<TextStyle>): Command =>
  command('Change text', (doc) => editPage(doc, pageId, (d) => {
    const t = styleTargets(d, ids); if (!t.length) return false;
    for (const id of t) { const n = d.node(id)!; n.textStyle = { ...n.textStyle, ...patch }; }
  }));

/**
 * Move nodes (and descendants) by dx/dy. Manual waypoints of edges whose BOTH ends move are shifted too.
 * Containers being moved carry their children.
 */
export const moveNodes = (pageId: Id, ids: Id[], dx: number, dy: number, dz = 0): Command =>
  command('Move', (doc) => editPage(doc, pageId, (d) => {
    if (!dx && !dy && !dz) return false;
    const all = withDescendants(d.page, ids);
    for (const id of all) {
      const n = d.node(id); if (!n || n.locked) continue;
      n.transform = { ...n.transform, x: n.transform.x + dx, y: n.transform.y + dy, z: Math.max(0, n.transform.z + dz) };
    }
    for (const e of d.page.edges) {
      if (e.waypoints.length && all.has(e.source.nodeId) && all.has(e.target.nodeId)) {
        const m = d.edge(e.id)!; m.waypoints = m.waypoints.map((p) => ({ x: p.x + dx, y: p.y + dy }));
      }
    }
    refreshGroups(d);
  }));

/** Called when a drag ends: drop nodes into the container under them / out of it, then grow containers. */
export const dropInto = (pageId: Id, ids: Id[]): Command =>
  command('Move', (doc) => editPage(doc, pageId, (d) => { reparent(d, ids); growContainers(d); refreshGroups(d); }));

function reparent(d: PageDraft, ids: Id[]) {
  for (const id of ids) {
    const n = d.get(id); if (!n) continue;
    const cur = n.parentId ? d.get(n.parentId) : undefined;
    if (cur?.kind === 'group') continue; // grouped children stay in their group
    const b = boundsOf(n);
    const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const own = withDescendants(d.page, [id]);
    let best: DiagramNode | undefined;
    for (const c of d.page.nodes) {
      if ((c.kind !== 'container' && c.kind !== 'swimlane') || own.has(c.id) || c.layerId !== n.layerId) continue;
      const r = c.transform;
      if (cx > r.x && cx < r.x + r.width && cy > r.y && cy < r.y + r.height) {
        if (!best || r.width * r.height < best.transform.width * best.transform.height) best = c;
      }
    }
    const pid = best?.id;
    if (pid !== n.parentId) d.node(id)!.parentId = pid;
  }
}

/** Resize to an absolute rect. Groups scale their children proportionally (draw.io behaviour). */
export const resizeNode = (pageId: Id, id: Id, rect: Rect, minSize = 10): Command =>
  command('Resize', (doc) => editPage(doc, pageId, (d) => {
    const n = d.get(id); if (!n || n.locked) return false;
    const w = Math.max(minSize, rect.width), h = n.kind === 'table' && rect.height !== n.transform.height ? resizeTableHeight(n, rect.height) : Math.max(minSize, rect.height);
    const old = n.transform;
    if (n.kind === 'group') {
      const sx = w / (old.width || 1), sy = h / (old.height || 1);
      for (const c of descendantsOf(d.page, id)) {
        const m = d.node(c.id)!; const t = m.transform;
        m.transform = { ...t, x: rect.x + (t.x - old.x) * sx, y: rect.y + (t.y - old.y) * sy, width: Math.max(minSize, t.width * sx), height: Math.max(minSize, t.height * sy) };
      }
    }
    if (n.kind === 'swimlane' && n.lanes?.length) {
      const m = d.node(id)!; const total = n.lanesVertical ? old.width : old.height; const k = (n.lanesVertical ? w : h) / (total || 1);
      m.lanes = n.lanes.map((l) => ({ ...l, size: l.size * k }));
    }
    const target = d.node(id)!;
    if (n.kind === 'table' && rect.height !== old.height && shownColumns(n).length) target.tableViewportRows = Math.max(1, Math.round((h - TABLE_HEADER) / TABLE_ROW));
    target.transform = { ...old, x: rect.x, y: rect.y, width: w, height: h };
    refreshGroups(d);
  }));

export const setTransform = (pageId: Id, ids: Id[], patch: Partial<Transform>): Command =>
  command('Arrange', (doc) => editPage(doc, pageId, (d) => {
    for (const id of ids) {
      const n = d.get(id); if (!n || n.locked) continue;
      if (n.kind === 'group' && (patch.x !== undefined || patch.y !== undefined)) {
        const dx = (patch.x ?? n.transform.x) - n.transform.x, dy = (patch.y ?? n.transform.y) - n.transform.y;
        for (const c of descendantsOf(d.page, id)) { const m = d.node(c.id)!; m.transform = { ...m.transform, x: m.transform.x + dx, y: m.transform.y + dy }; }
      }
      const target = d.node(id)!;
      const height = n.kind === 'table' && patch.height !== undefined && patch.height !== n.transform.height ? resizeTableHeight(n, patch.height) : patch.height;
      if (n.kind === 'table' && height !== undefined && patch.height !== n.transform.height && shownColumns(n).length) target.tableViewportRows = Math.max(1, Math.round((height - TABLE_HEADER) / TABLE_ROW));
      target.transform = { ...n.transform, ...patch, ...(height !== undefined ? { height } : {}) };
    }
    refreshGroups(d);
  }));

export const rotateNodes = (pageId: Id, ids: Id[], degrees: number): Command =>
  command('Rotate', (doc) => editPage(doc, pageId, (d) => {
    for (const id of ids) { const n = d.node(id); if (n && !n.locked) n.transform = { ...n.transform, rotation: ((degrees % 360) + 360) % 360 }; }
    refreshGroups(d);
  }));

export const deleteItems = (pageId: Id, ids: Id[]): Command =>
  command('Delete', (doc) => editPage(doc, pageId, (d) => {
    const nodeIds = ids.filter((id) => d.has(id) && !d.get(id)!.locked);
    const edgeIds = new Set(ids.filter((id) => d.getEdge(id)));
    if (!nodeIds.length && !edgeIds.size) return false;
    const all = withDescendants(d.page, nodeIds);
    // children of a deleted container are kept only if the container itself is a plain frame? draw.io deletes them — we follow draw.io.
    d.removeNodes(all);
    d.removeEdges(edgeIds);
    refreshGroups(d);
  }));

/* ---------------------------------------------------------------- grouping */

export const groupNodes = (pageId: Id, ids: Id[], groupId = uid('g-')): Command =>
  command('Group', (doc) => editPage(doc, pageId, (d) => {
    const members = ids.map((id) => d.get(id)).filter((n): n is DiagramNode => !!n);
    if (members.length < 2) return false;
    // all members must share a parent; otherwise group under the common nearest parent (top-level)
    const parent = members.every((m) => m.parentId === members[0].parentId) ? members[0].parentId : undefined;
    const r = unionRect(members.map(boundsOf))!;
    const g = createNode('rect', 0, 0, members[0].layerId, { id: groupId, kind: 'group', parentId: parent, text: { title: 'Group' } });
    g.type = 'group';
    g.transform = { x: r.x, y: r.y, z: Math.min(...members.map((m) => m.transform.z)), width: r.width, height: r.height, depth: 0, rotation: 0 };
    g.icon = undefined; g.ports = [];
    const top = Math.max(...members.map((m) => d.page.nodes.indexOf(m)));
    d.addNodes([g], top + 1);
    for (const m of members) d.node(m.id)!.parentId = groupId;
    refreshGroups(d);
  }));

export const ungroupNodes = (pageId: Id, ids: Id[]): Command =>
  command('Ungroup', (doc) => editPage(doc, pageId, (d) => {
    const groups = ids.map((id) => d.get(id)).filter((n): n is DiagramNode => !!n && n.kind === 'group');
    if (!groups.length) return false;
    for (const g of groups) {
      for (const c of d.page.nodes.filter((n) => n.parentId === g.id)) d.node(c.id)!.parentId = g.parentId;
      // edges attached to the group itself are re-attached to nothing → removed
    }
    d.removeNodes(new Set(groups.map((g) => g.id)));
    refreshGroups(d);
  }));

/* ---------------------------------------------------------------- z-order */

export type ZMove = 'front' | 'back' | 'forward' | 'backward';
export const reorder = (pageId: Id, ids: Id[], move: ZMove): Command =>
  command('Reorder', (doc) => editPage(doc, pageId, (d) => {
    const set = withDescendants(d.page, ids);
    let arr = [...d.page.nodes];
    if (!arr.some((n) => set.has(n.id))) return false;
    if (move === 'front') arr = [...arr.filter((n) => !set.has(n.id)), ...arr.filter((n) => set.has(n.id))];
    else if (move === 'back') arr = [...arr.filter((n) => set.has(n.id)), ...arr.filter((n) => !set.has(n.id))];
    else if (move === 'forward') { for (let i = arr.length - 2; i >= 0; i--) if (set.has(arr[i].id) && !set.has(arr[i + 1].id)) [arr[i], arr[i + 1]] = [arr[i + 1], arr[i]]; }
    else { for (let i = 1; i < arr.length; i++) if (set.has(arr[i].id) && !set.has(arr[i - 1].id)) [arr[i], arr[i - 1]] = [arr[i - 1], arr[i]]; }
    d.setNodeOrder(arr);
  }));

/* ---------------------------------------------------------------- align & distribute */

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export const alignNodes = (pageId: Id, ids: Id[], mode: AlignMode): Command =>
  command('Align', (doc) => editPage(doc, pageId, (d) => {
    const ns = ids.map((id) => d.get(id)).filter((n): n is DiagramNode => !!n && !n.locked);
    if (ns.length < 2) return false;
    const r = unionRect(ns.map(boundsOf))!;
    for (const n of ns) {
      const b = boundsOf(n);
      let dx = 0, dy = 0;
      if (mode === 'left') dx = r.x - b.x;
      if (mode === 'right') dx = r.x + r.width - (b.x + b.width);
      if (mode === 'center') dx = r.x + r.width / 2 - (b.x + b.width / 2);
      if (mode === 'top') dy = r.y - b.y;
      if (mode === 'bottom') dy = r.y + r.height - (b.y + b.height);
      if (mode === 'middle') dy = r.y + r.height / 2 - (b.y + b.height / 2);
      shiftTree(d, n.id, dx, dy);
    }
    refreshGroups(d);
  }));

/** Equal gaps between neighbours along an axis (draw.io "Distribute"). */
export const distributeNodes = (pageId: Id, ids: Id[], axis: 'h' | 'v'): Command =>
  command('Distribute', (doc) => editPage(doc, pageId, (d) => {
    const ns = ids.map((id) => d.get(id)).filter((n): n is DiagramNode => !!n && !n.locked);
    if (ns.length < 3) return false;
    const B = ns.map((n) => ({ n, b: boundsOf(n) }));
    const k = axis === 'h' ? 'x' : 'y', s = axis === 'h' ? 'width' : 'height';
    B.sort((a, z) => a.b[k] - z.b[k]);
    const start = B[0].b[k], end = B[B.length - 1].b[k] + B[B.length - 1].b[s];
    const gap = (end - start - B.reduce((t, x) => t + x.b[s], 0)) / (B.length - 1);
    let p = start;
    for (const { n, b } of B) { const delta = p - b[k]; shiftTree(d, n.id, axis === 'h' ? delta : 0, axis === 'v' ? delta : 0); p += b[s] + gap; }
    refreshGroups(d);
  }));

function shiftTree(d: PageDraft, id: Id, dx: number, dy: number) {
  if (!dx && !dy) return;
  for (const nid of withDescendants(d.page, [id])) { const m = d.node(nid)!; m.transform = { ...m.transform, x: m.transform.x + dx, y: m.transform.y + dy }; }
}

/* ---------------------------------------------------------------- edges */

export const addEdge = (pageId: Id, edge: DiagramEdge): Command =>
  command('Connect', (doc) => editPage(doc, pageId, (d) => {
    if ((!d.has(edge.source.nodeId) && !edge.source.point) || (!d.has(edge.target.nodeId) && !edge.target.point) || edge.source.nodeId && edge.source.nodeId === edge.target.nodeId) return false;
    d.addEdges([edge]);
  }));

export const updateEdges = (pageId: Id, ids: Id[], fn: (e: DiagramEdge) => void, label = 'Edit connector'): Command =>
  command(label, (doc) => editPage(doc, pageId, (d) => {
    let any = false;
    for (const id of ids) { const e = d.edge(id); if (e) { fn(e); any = true; } }
    if (!any) return false;
  }));

export const setEdgeStyle = (pageId: Id, ids: Id[], patch: Partial<EdgeStyle>) => updateEdges(pageId, ids, (e) => { e.style = { ...e.style, ...patch }; }, 'Connector style');

export const reconnectEdge = (pageId: Id, id: Id, end: 'source' | 'target', nodeId: Id, portId?: string): Command =>
  command('Reconnect', (doc) => editPage(doc, pageId, (d) => {
    const e = d.getEdge(id); if (!e || !d.has(nodeId)) return false;
    const other = end === 'source' ? e.target.nodeId : e.source.nodeId;
    if (other === nodeId) return false;
    const m = d.edge(id)!; m[end] = { nodeId, portId }; m.waypoints = [];
  }));

export const reverseEdges = (pageId: Id, ids: Id[]) => updateEdges(pageId, ids, (e) => {
  [e.source, e.target] = [e.target, e.source];
  e.waypoints = [...e.waypoints].reverse();
  // For ordinary arrows, keep the head on the same relative end so Reverse
  // actually flips the visible arrow as well as the travel direction.
  // ER cardinality belongs to a particular entity, so preserve those ends.
  if (ER_HEADS.has(e.style.arrowStart) || ER_HEADS.has(e.style.arrowEnd)) {
    [e.style.arrowStart, e.style.arrowEnd] = [e.style.arrowEnd, e.style.arrowStart];
  }
}, 'Reverse');

// A bend edits the geometry of the current router. Switching an orthogonal edge
// to manual here moves its endpoints and unrelated bends on the first drag frame.
export const setWaypoints = (pageId: Id, id: Id, pts: Vec2[]) => updateEdges(pageId, [id], (e) => { e.waypoints = pts; }, 'Edit waypoints');

/* ---------------------------------------------------------------- clipboard */

export interface Fragment { nodes: DiagramNode[]; edges: DiagramEdge[] }

export function copyFragment(page: DiagramPage, ids: Id[]): Fragment {
  const set = withDescendants(page, ids.filter((id) => page.nodes.some((n) => n.id === id)));
  const nodes = page.nodes.filter((n) => set.has(n.id)).map(clone);
  const edgeSel = new Set(ids);
  const edges = page.edges.filter((e) => (set.has(e.source.nodeId) || !!e.source.point) && (set.has(e.target.nodeId) || !!e.target.point) &&
    (set.has(e.source.nodeId) || set.has(e.target.nodeId) || edgeSel.has(e.id))).map(clone);
  for (const n of nodes) if (n.parentId && !set.has(n.parentId)) n.parentId = undefined;
  return { nodes, edges };
}

/** Remap every id inside a fragment so it can be pasted (graph integrity preserved). */
export function remapFragment(f: Fragment, offset: Vec2, layerId?: Id): Fragment & { idMap: Map<Id, Id> } {
  const map = new Map<Id, Id>();
  for (const n of f.nodes) map.set(n.id, uid(n.kind === 'group' ? 'g-' : 'n-'));
  for (const e of f.edges) map.set(e.id, uid('e-'));
  const nodes = f.nodes.map((n) => {
    const c = clone(n);
    c.id = map.get(n.id)!;
    c.parentId = n.parentId ? map.get(n.parentId) : undefined;
    c.transform = { ...c.transform, x: c.transform.x + offset.x, y: c.transform.y + offset.y };
    c.locked = false;
    if (layerId) c.layerId = layerId;
    c.actions = c.actions.map((a) => ({ ...a, id: uid('a-'), target: a.target && map.has(a.target) ? map.get(a.target) : a.target }));
    return c;
  });
  const edges = f.edges.map((e) => {
    const c = clone(e);
    c.id = map.get(e.id)!;
    c.source = e.source.point ? { nodeId: '', point: { x: e.source.point.x + offset.x, y: e.source.point.y + offset.y } } : { ...e.source, nodeId: map.get(e.source.nodeId)! };
    c.target = e.target.point ? { nodeId: '', point: { x: e.target.point.x + offset.x, y: e.target.point.y + offset.y } } : { ...e.target, nodeId: map.get(e.target.nodeId)! };
    c.waypoints = e.waypoints.map((p) => ({ x: p.x + offset.x, y: p.y + offset.y }));
    if (layerId) c.layerId = layerId;
    return c;
  });
  return { nodes, edges, idMap: map };
}

export const pasteFragment = (pageId: Id, f: Fragment, offset: Vec2, layerId?: Id): { cmd: Command; ids: Id[] } => {
  const r = remapFragment(f, offset, layerId);
  // A pasted object is a new entity, not another instance of the source declaration.
  for (const n of r.nodes) delete n.dbml;
  for (const e of r.edges) delete e.dbml;
  return { cmd: addNodes(pageId, r.nodes, r.edges, 'Paste'), ids: r.nodes.filter((n) => !n.parentId || !r.nodes.some((m) => m.id === n.parentId)).map((n) => n.id) };
};

/* ---------------------------------------------------------------- style clipboard */

export interface StyleClip { node?: { style: NodeStyle; textStyle: TextStyle; depth: number }; edge?: EdgeStyle }
export const pickStyle = (n?: DiagramNode, e?: DiagramEdge): StyleClip => ({
  node: n ? { style: clone(n.style), textStyle: clone(n.textStyle), depth: n.transform.depth } : undefined,
  edge: e ? clone(e.style) : undefined
});
export const applyStyle = (pageId: Id, ids: Id[], clip: StyleClip): Command =>
  command('Paste style', (doc) => editPage(doc, pageId, (d) => {
    let any = false;
    for (const id of ids) {
      const n = d.get(id);
      if (n && clip.node && n.kind !== 'group') { const m = d.node(id)!; m.style = clone(clip.node.style); m.textStyle = clone(clip.node.textStyle); m.transform = { ...m.transform, depth: clip.node.depth }; any = true; }
      const e = d.getEdge(id);
      if (e && clip.edge) { d.edge(id)!.style = clone(clip.edge); any = true; }
    }
    if (!any) return false;
  }));

/* ---------------------------------------------------------------- layers */

export const addLayer = (pageId: Id, name?: string): { cmd: Command; id: Id } => {
  const l = createLayer(name);
  return { id: l.id, cmd: command('Add layer', (doc) => editPage(doc, pageId, (d) => { l.name = name ?? `Layer ${d.page.layers.length + 1}`; d.page.layers.push(l); d.page.activeLayerId = l.id; })) };
};
export const updateLayer = (pageId: Id, layerId: Id, patch: Partial<Layer>): Command =>
  command('Edit layer', (doc) => editPage(doc, pageId, (d) => {
    const l = d.page.layers.find((x) => x.id === layerId); if (!l) return false;
    Object.assign(l, patch);
    if (patch.locked !== undefined) d.page.locked = d.page.layers.every((layer) => layer.locked);
  }));
export const setActiveLayer = (pageId: Id, layerId: Id): Command =>
  command('Active layer', (doc) => editPage(doc, pageId, (d) => { if (d.page.activeLayerId === layerId) return false; d.page.activeLayerId = layerId; }));
export const removeLayer = (pageId: Id, layerId: Id): Command =>
  command('Delete layer', (doc) => editPage(doc, pageId, (d) => {
    if (d.page.layers.length < 2) return false;
    const ids = new Set(d.page.nodes.filter((n) => n.layerId === layerId).map((n) => n.id));
    d.removeNodes(ids);
    d.page.edges = d.page.edges.filter((e) => e.layerId !== layerId); d.reindex();
    d.page.layers = d.page.layers.filter((l) => l.id !== layerId);
    if (d.page.activeLayerId === layerId) d.page.activeLayerId = d.page.layers[0].id;
  }));
export const moveLayer = (pageId: Id, layerId: Id, dir: 1 | -1): Command =>
  command('Reorder layer', (doc) => editPage(doc, pageId, (d) => {
    const i = d.page.layers.findIndex((l) => l.id === layerId), j = i + dir;
    if (i < 0 || j < 0 || j >= d.page.layers.length) return false;
    [d.page.layers[i], d.page.layers[j]] = [d.page.layers[j], d.page.layers[i]];
  }));
export const duplicateLayer = (pageId: Id, layerId: Id): Command =>
  command('Duplicate layer', (doc) => editPage(doc, pageId, (d) => {
    const src = d.page.layers.find((l) => l.id === layerId); if (!src) return false;
    const l = { ...createLayer(src.name + ' copy') };
    d.page.layers.splice(d.page.layers.indexOf(src) + 1, 0, l);
    const f = copyFragment(d.page, d.page.nodes.filter((n) => n.layerId === layerId).map((n) => n.id));
    const r = remapFragment(f, { x: 0, y: 0 }, l.id);
    for (const n of r.nodes) delete n.dbml;
    for (const e of r.edges) delete e.dbml;
    d.addNodes(r.nodes); d.addEdges(r.edges);
  }));
export const moveToLayer = (pageId: Id, ids: Id[], layerId: Id): Command =>
  command('Move to layer', (doc) => editPage(doc, pageId, (d) => {
    const all = withDescendants(d.page, ids);
    for (const id of all) { const n = d.node(id); if (n) { n.layerId = layerId; if (n.parentId && !all.has(n.parentId)) n.parentId = undefined; } }
    for (const e of d.page.edges) if (all.has(e.source.nodeId) && all.has(e.target.nodeId)) d.edge(e.id)!.layerId = layerId;
  }));

export type OutlineDrop =
  | { kind: 'before' | 'after' | 'inside'; id: Id }
  | { kind: 'layer'; id: Id };

export function outlineDestination(page: DiagramPage, id: Id, drop: OutlineDrop) {
  const node = page.nodes.find((n) => n.id === id);
  if (!node || isNodeLocked(page, node)) return;
  const subtree = withDescendants(page, [id]);
  if (page.nodes.some((n) => subtree.has(n.id) && isNodeLocked(page, n))) return;
  if (drop.kind === 'layer') {
    const layer = page.layers.find((l) => l.id === drop.id && !l.locked);
    if (layer) return { layerId: layer.id, parentId: undefined, subtree };
    return;
  }
  const target = page.nodes.find((n) => n.id === drop.id);
  if (!target || subtree.has(target.id) || isNodeLocked(page, target)) return;
  if (drop.kind === 'inside' && !['container', 'swimlane', 'group'].includes(target.kind)) return;
  return { layerId: target.layerId, parentId: drop.kind === 'inside' ? target.id : target.parentId, subtree };
}

function outlineOffset(page: DiagramPage, node: DiagramNode, parentId: Id | undefined, subtree: Set<Id>): Vec2 {
  if (node.parentId === parentId) return { x: 0, y: 0 };
  const branch = unionRect(page.nodes.filter((n) => subtree.has(n.id)).map(boundsOf))!;
  const parent = page.nodes.find((n) => n.id === parentId);
  const oldParent = page.nodes.find((n) => n.id === node.parentId);
  if (!parent && !oldParent) return { x: 0, y: 0 };
  const gap = 20;
  if (!parent) {
    const old = boundsOf(oldParent!);
    return { x: old.x + old.width + gap - branch.x, y: 0 };
  }
  const box = boundsOf(parent);
  const siblings = page.nodes.filter((n) => n.parentId === parent.id && !subtree.has(n.id)).map(boundsOf);
  const top = box.y + (parent.kind === 'container' ? 32 : gap);
  const left = box.x + gap;
  const content = { x: left, y: top, width: Math.max(0, box.width - gap * 2), height: Math.max(0, box.y + box.height - gap - top) };
  const free = (r: Rect) => siblings.every((o) => r.x + r.width + gap <= o.x || o.x + o.width + gap <= r.x || r.y + r.height + gap <= o.y || o.y + o.height + gap <= r.y);
  if (rectContains(content, branch) && free(branch)) return { x: 0, y: 0 };
  const xs = [left, ...siblings.map((r) => r.x + r.width + gap)].sort((a, b) => a - b);
  const ys = [top, ...siblings.map((r) => r.y + r.height + gap)].sort((a, b) => a - b);
  for (const y of ys) for (const x of xs) {
    const candidate = { ...branch, x, y };
    if (rectContains(content, candidate) && free(candidate)) return { x: x - branch.x, y: y - branch.y };
  }
  const occupiedRight = Math.max(left - gap, ...siblings.map((r) => r.x + r.width));
  return { x: occupiedRight + gap - branch.x, y: top - branch.y };
}

function expandContainer(node: DiagramNode) {
  const size = node.expandedSize;
  node.collapsed = false;
  node.expandedSize = undefined;
  if (size) node.transform = { ...node.transform, height: Math.max(size.height, COLLAPSED_HEIGHT) };
}

/** Move a tree branch. The outline lists the drawing order in reverse. */
export const moveOutlineNode = (pageId: Id, id: Id, drop: OutlineDrop): Command =>
  command('Reorder object', (doc) => editPage(doc, pageId, (d) => {
    const destination = outlineDestination(d.page, id, drop);
    if (!destination) return false;
    const { layerId, parentId, subtree } = destination;
    const parent = parentId ? d.get(parentId) : undefined;
    if (parent?.collapsed && d.get(id)!.parentId !== parentId) expandContainer(d.node(parent.id)!);
    const offset = outlineOffset(d.page, d.get(id)!, parentId, subtree);
    for (const member of subtree) {
      const node = d.node(member)!;
      node.layerId = layerId;
      node.transform = { ...node.transform, x: node.transform.x + offset.x, y: node.transform.y + offset.y };
      if (member === id) node.parentId = parentId;
    }
    for (const edge of d.page.edges) {
      if (!subtree.has(edge.source.nodeId) || !subtree.has(edge.target.nodeId)) continue;
      if (edge.layerId !== layerId || (edge.waypoints.length && (offset.x || offset.y))) {
        const moved = d.edge(edge.id)!;
        moved.layerId = layerId;
        moved.waypoints = moved.waypoints.map((p) => ({ x: p.x + offset.x, y: p.y + offset.y }));
      }
    }
    const branch = d.page.nodes.filter((n) => subtree.has(n.id));
    const rest = d.page.nodes.filter((n) => !subtree.has(n.id));
    const index = drop.kind === 'before' || drop.kind === 'after'
      ? rest.findIndex((n) => n.id === drop.id) + (drop.kind === 'before' ? 1 : 0)
      : rest.length;
    rest.splice(index, 0, ...branch);
    d.setNodeOrder(rest);
    if (parentId && (offset.x || offset.y)) growContainers(d, 16, parentId);
    refreshGroups(d);
  }));

/* ---------------------------------------------------------------- pages */

export const addPage = (page?: DiagramPage, index?: number): { cmd: Command; id: Id } => {
  const p = page ?? createPage();
  return { id: p.id, cmd: command('Add page', (doc) => editDoc(doc, (d) => { if (!page) p.name = `Page ${d.pages.length + 1}`; d.pages.splice(index ?? d.pages.length, 0, p); })) };
};
export const renamePage = (pageId: Id, name: string): Command =>
  command('Rename page', (doc) => editDoc(doc, (d) => { const i = d.pages.findIndex((p) => p.id === pageId); if (i < 0) return false; d.pages[i] = { ...d.pages[i], name }; }));
export const removePage = (pageId: Id): Command =>
  command('Delete page', (doc) => editDoc(doc, (d) => { if (d.pages.length < 2) return false; d.pages = d.pages.filter((p) => p.id !== pageId); }));
export const movePage = (pageId: Id, dir: 1 | -1): Command =>
  command('Move page', (doc) => editDoc(doc, (d) => { const i = d.pages.findIndex((p) => p.id === pageId), j = i + dir; if (i < 0 || j < 0 || j >= d.pages.length) return false; [d.pages[i], d.pages[j]] = [d.pages[j], d.pages[i]]; }));
/** Insert a page before or after another page, without changing either page's identity. */
export const movePageRelative = (pageId: Id, targetId: Id, side: 'before' | 'after'): Command =>
  command('Move page', (doc) => editDoc(doc, (d) => {
    const from = d.pages.findIndex((p) => p.id === pageId), target = d.pages.findIndex((p) => p.id === targetId);
    if (from < 0 || target < 0 || from === target) return false;
    const to = target + (side === 'after' ? 1 : 0) - (from < target ? 1 : 0);
    if (from === to) return false;
    const [page] = d.pages.splice(from, 1);
    d.pages.splice(to, 0, page);
  }));
export function duplicatePageData(page: DiagramPage): DiagramPage {
  const f = copyFragment(page, page.nodes.map((n) => n.id));
  const lmap = new Map(page.layers.map((l) => [l.id, uid('l-')]));
  const r = remapFragment(f, { x: 0, y: 0 });
  // keep original parent links (copyFragment drops none here because all nodes are included)
  r.nodes.forEach((n) => { n.layerId = lmap.get(n.layerId) ?? n.layerId; });
  r.edges.forEach((e) => { e.layerId = lmap.get(e.layerId) ?? e.layerId; });
  return { ...clone(page), id: uid('p-'), name: page.name + ' (copy)', layers: page.layers.map((l) => ({ ...l, id: lmap.get(l.id)! })), activeLayerId: lmap.get(page.activeLayerId) ?? lmap.values().next().value!, nodes: r.nodes, edges: r.edges,
    timeline: page.timeline ? { ...clone(page.timeline), tracks: page.timeline.tracks.flatMap((track): NonNullable<DiagramPage['timeline']>['tracks'] => {
      if (track.kind === 'camera') return [clone(track)];
      const target = r.idMap.get(track.target);
      return target ? [{ ...clone(track), target }] : [];
    }) } : undefined,
    simulation: remapSimulation(page.simulation, r.idMap),
    comments: (page.comments ?? []).map((c) => ({ ...clone(c), id: uid('c-'), nodeId: c.nodeId ? r.idMap.get(c.nodeId) : undefined })),
    guides: (page.guides ?? []).map((g) => ({ ...g, id: uid('gd-') })) };
}
export const setPageProps = (pageId: Id, patch: Partial<Pick<DiagramPage, 'background' | 'viewport' | 'name' | 'locked' | 'paper' | 'checkIgnore'>>): Command =>
  command(patch.checkIgnore !== undefined ? 'Hide check' : patch.paper !== undefined ? 'Paper size' : patch.locked === undefined ? 'Page settings' : patch.locked ? 'Lock page' : 'Unlock page', (doc) => editDoc(doc, (d) => {
    const i = d.pages.findIndex((p) => p.id === pageId); if (i < 0) return false;
    const page = d.pages[i];
    d.pages[i] = { ...page, ...patch,
      ...(patch.locked === undefined ? {} : {
        layers: page.layers.map((layer) => ({ ...layer, locked: patch.locked! })),
        // Unlocking the entire page also clears per-shape locks if the user
        // locked every shape through Select all → Lock.
        nodes: patch.locked ? page.nodes : page.nodes.map((node) => ({ ...node, locked: false }))
      }) };
  }));

/* ---------------------------------------------------------------- layout application */

export const applyPositions = (pageId: Id, pos: Map<Id, Vec2>, label = 'Auto layout', resetRouting = true): Command =>
  command(label, (doc) => editPage(doc, pageId, (d) => {
    if (!pos.size) return false;
    for (const [id, p] of pos) {
      const n = d.get(id); if (!n || n.locked) continue;
      const dx = p.x - n.transform.x, dy = p.y - n.transform.y;
      shiftTree(d, id, dx, dy);
    }
    if (resetRouting) for (const e of d.page.edges) if (pos.has(e.source.nodeId) || pos.has(e.target.nodeId)) { const m = d.edge(e.id)!; m.waypoints = []; if (m.router === 'manual') m.router = 'orthogonal'; }
    growContainers(d); refreshGroups(d);
  }));

/* ---------------------------------------------------------------- document */

export const renameDocument = (name: string): Command => command('Rename', (doc) => (doc.name === name ? doc : { ...doc, name, updatedAt: Date.now() }));
export const addAsset = (asset: DiagramDocument['assets'][string]): Command =>
  command('Add image', (doc) => (doc.assets[asset.id] ? doc : { ...doc, assets: { ...doc.assets, [asset.id]: asset } }));

/** Snap helper exposed for the interaction layer. */
export const snapPoint = (p: Vec2, grid: number): Vec2 => ({ x: snap(p.x, grid), y: snap(p.y, grid) });
export const nodeCenter = centerOf;
export const containsRect = rectContains;
export const inflateRect = inflate;
export { createEdge, createNode };

/* ---------------------------------------------------------------- comments */

const editComments = (pageId: Id, label: string, fn: (list: DiagramComment[]) => DiagramComment[]): Command =>
  command(label, (doc) => {
    const i = doc.pages.findIndex((p) => p.id === pageId); if (i < 0) return doc;
    const page = doc.pages[i], cur = page.comments ?? [], next = fn(cur);
    if (next === cur) return doc;
    const pages = doc.pages.slice(); pages[i] = { ...page, comments: next };
    return { ...doc, pages };
  });

/** Pin a comment on a shape (offset kept so it follows the shape) or on a free point. */
export function addComment(pageId: Id, c: Omit<DiagramComment, 'id' | 'replies' | 'resolved' | 'createdAt'> & { id?: Id }, node?: DiagramNode): { cmd: Command; id: Id } {
  const id = c.id ?? uid('c-');
  const full: DiagramComment = { ...c, id, replies: [], resolved: false, createdAt: Date.now(),
    ...(node ? { nodeId: node.id, dx: c.x - node.transform.x, dy: c.y - node.transform.y } : { nodeId: undefined }) };
  return { cmd: editComments(pageId, 'Add comment', (l) => [...l, full]), id };
}
export const updateComment = (pageId: Id, id: Id, patch: Partial<Pick<DiagramComment, 'text' | 'resolved' | 'x' | 'y' | 'dx' | 'dy' | 'nodeId'>>, label = 'Edit comment'): Command =>
  editComments(pageId, label, (l) => (l.some((c) => c.id === id) ? l.map((c) => (c.id === id ? { ...c, ...patch } : c)) : l));
export const replyComment = (pageId: Id, id: Id, reply: Omit<CommentReply, 'id' | 'createdAt'>): Command =>
  editComments(pageId, 'Reply', (l) => l.map((c) => (c.id === id ? { ...c, resolved: false, replies: [...c.replies, { ...reply, id: uid('r-'), createdAt: Date.now() }] } : c)));
export const deleteComment = (pageId: Id, id: Id): Command => editComments(pageId, 'Delete comment', (l) => (l.some((c) => c.id === id) ? l.filter((c) => c.id !== id) : l));
export const deleteReply = (pageId: Id, id: Id, replyId: Id): Command =>
  editComments(pageId, 'Delete reply', (l) => l.map((c) => (c.id === id ? { ...c, replies: c.replies.filter((r) => r.id !== replyId) } : c)));

/** Where a comment pin sits now (follows its shape; falls back to its stored point). */
export function commentPoint(page: DiagramPage, c: DiagramComment): Vec2 & { nodeId?: Id } {
  const n = c.nodeId ? page.nodes.find((x) => x.id === c.nodeId) : undefined;
  return n ? { x: n.transform.x + (c.dx ?? 0), y: n.transform.y + (c.dy ?? 0), nodeId: n.id } : { x: c.x, y: c.y };
}

/* ---------------------------------------------------------------- ruler guides */

const editGuides = (pageId: Id, label: string, fn: (list: Guide[]) => Guide[]): Command =>
  command(label, (doc) => {
    const i = doc.pages.findIndex((p) => p.id === pageId); if (i < 0) return doc;
    const page = doc.pages[i], cur = page.guides ?? [], next = fn(cur);
    if (next === cur) return doc;
    const pages = doc.pages.slice(); pages[i] = { ...page, guides: next };
    return { ...doc, pages };
  });
export const addGuide = (pageId: Id, axis: Guide['axis'], pos: number, id = uid('gd-')): Command => editGuides(pageId, 'Add guide', (l) => [...l, { id, axis, pos: Math.round(pos) }]);
export const moveGuide = (pageId: Id, id: Id, pos: number): Command => editGuides(pageId, 'Move guide', (l) => (l.some((g) => g.id === id && g.pos !== Math.round(pos)) ? l.map((g) => (g.id === id ? { ...g, pos: Math.round(pos) } : g)) : l));
export const removeGuide = (pageId: Id, id: Id): Command => editGuides(pageId, 'Delete guide', (l) => (l.some((g) => g.id === id) ? l.filter((g) => g.id !== id) : l));
export const clearGuides = (pageId: Id): Command => editGuides(pageId, 'Clear guides', (l) => (l.length ? [] : l));

/* ---------------------------------------------------------------- collapse / expand containers */

/** Collapse or expand containers & swimlanes (children are hidden, connectors re-attach to the
 *  container) and tables (just the header row stays; relationships attach to it). */
export const setCollapsed = (pageId: Id, ids: Id[], collapsed: boolean): Command =>
  command(collapsed ? 'Collapse' : 'Expand', (doc) => editPage(doc, pageId, (d) => {
    let changed = false;
    for (const id of ids) {
      const n0 = d.page.nodes.find((x) => x.id === id);
      if (!n0 || !!n0.collapsed === collapsed) continue;
      if (n0.kind === 'table') {
        const n = d.node(id)!; changed = true;
        if (collapsed) { n.expandedSize = { width: n.transform.width, height: n.transform.height }; n.collapsed = true; }
        else { n.collapsed = false; n.expandedSize = undefined; }
        // the height follows the rows it shows (a table drawn by hand gets its old height back)
        const rows = shownColumns(n).length, open = tableRowsHeight(Math.max(1, rows), tableCapacity(n));
        n.transform = { ...n.transform, height: collapsed ? tableRowsHeight(0) : n0.dbml || n0.tableViewportRows !== undefined || !n0.expandedSize ? open : Math.max(n0.expandedSize.height, open) };
        continue;
      }
      if (n0.kind !== 'container' && n0.kind !== 'swimlane') continue;
      const n = d.node(id)!; changed = true;
      if (collapsed) { n.expandedSize = { width: n.transform.width, height: n.transform.height }; n.collapsed = true; n.transform = { ...n.transform, height: Math.min(n.transform.height, COLLAPSED_HEIGHT) }; }
      else expandContainer(n);
    }
    if (!changed) return false;
    refreshGroups(d);
  }));

/* ---------------------------------------------------------------- find & replace */

export interface ReplaceOpts { pageIds?: Id[]; matchCase?: boolean; wholeWord?: boolean; includeData?: boolean }
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function replaceRegex(find: string, o: ReplaceOpts = {}) {
  return new RegExp((o.wholeWord ? '\\b' : '') + escRe(find) + (o.wholeWord ? '\\b' : ''), o.matchCase ? 'g' : 'gi');
}
/** Count matches in labels (and data values when includeData). */
export function countMatches(doc: DiagramDocument, find: string, o: ReplaceOpts = {}): number {
  if (!find) return 0;
  const re = replaceRegex(find, o); let n = 0;
  const c = (t?: string) => { if (t) n += (t.match(re) ?? []).length; };
  for (const p of doc.pages) {
    if (o.pageIds && !o.pageIds.includes(p.id)) continue;
    for (const x of p.nodes) { c(x.text.title); c(x.text.subtitle); if (o.includeData) Object.values(x.data).forEach(c); }
    for (const e of p.edges) { c(e.label); if (o.includeData) Object.values(e.data).forEach(c); }
  }
  return n;
}
/** Replace text in shape titles/subtitles and connector labels (optionally data values) — one undo step. */
export const replaceAllText = (find: string, replacement: string, o: ReplaceOpts = {}): Command =>
  command('Replace all', (doc) => {
    if (!find) return doc;
    const re = replaceRegex(find, o);
    let changed = false;
    const rep = (t: string | undefined) => { if (!t) return t; const r = t.replace(re, () => replacement); if (r !== t) changed = true; return r; };
    const pages = doc.pages.map((p) => {
      if (o.pageIds && !o.pageIds.includes(p.id)) return p;
      return {
        ...p,
        nodes: p.nodes.map((x) => {
          const title = rep(x.text.title)!, subtitle = rep(x.text.subtitle);
          const data = o.includeData ? Object.fromEntries(Object.entries(x.data).map(([k, v]) => [k, rep(v)!])) : x.data;
          return title === x.text.title && subtitle === x.text.subtitle && data === x.data ? x : { ...x, text: { ...x.text, title, subtitle }, data };
        }),
        edges: p.edges.map((e) => { const label = rep(e.label); const data = o.includeData ? Object.fromEntries(Object.entries(e.data).map(([k, v]) => [k, rep(v)!])) : e.data; return label === e.label && data === e.data ? e : { ...e, label, data }; })
      };
    });
    return changed ? { ...doc, pages, updatedAt: Date.now() } : doc;
  });
