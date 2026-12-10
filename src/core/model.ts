import { capTableNode } from './tableLayout';
import { shapeDef } from './shapes';
import type {
  DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, EdgeStyle, Id, Layer, NodeStyle, Port, Rect, Side, TextStyle, Vec2
} from './types';
import { SCHEMA_VERSION } from './types';

let seq = 0;
/** Stable unique id (UUID when available, monotonic fallback for tests/older runtimes). */
export function uid(prefix = ''): Id {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return prefix + c.randomUUID();
  seq += 1;
  return `${prefix}${Date.now().toString(36)}-${seq.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const DEFAULT_STYLE: NodeStyle = {
  fillEnabled: true, fill: '#ffffff', fillOpacity: 1, gradient: false, gradientTo: '#ece6fa',
  strokeEnabled: true, stroke: '#2b2a27', strokeWidth: 1.5, strokeDash: 'solid',
  opacity: 1, radius: 8, shadow: true, shadowBlur: 12, glow: false, glowColor: '#5fae3f'
};

export const DEFAULT_TEXT: TextStyle = {
  fontSize: 13, bold: false, italic: false, color: '#2b2a27', align: 'center', position: 'inside', pill: false
};

export const DEFAULT_EDGE_STYLE: EdgeStyle = {
  color: '#2b2a27', width: 2, dash: 'solid', arrowStart: 'none', arrowEnd: 'arrow', flow: true, flowSpeed: 1, opacity: 1
};

export function createLayer(name = 'Layer 1'): Layer {
  return { id: uid('l-'), name, visible: true, locked: false };
}

export function createPage(name = 'Page 1'): DiagramPage {
  const layer = createLayer('Background');
  return {
    id: uid('p-'), name, layers: [layer], activeLayerId: layer.id, nodes: [], edges: [],
    viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: true, gridSize: 10 }
  };
}

export function createDocument(name = 'Untitled diagram'): DiagramDocument {
  return {
    schemaVersion: SCHEMA_VERSION, id: uid('d-'), name, themeId: 'paper',
    pages: [createPage('Page 1')], assets: {}, libraries: [{ id: 'scratchpad', name: 'Scratchpad', items: [] }], updatedAt: Date.now()
  };
}

export const DEFAULT_PORTS = (): Port[] => (['n', 'e', 's', 'w'] as Side[]).flatMap((side) => [
  { id: `${side}-25`, side, offset: .25 },
  { id: side, side, offset: .5 },
  { id: `${side}-75`, side, offset: .75 }
]);

/** Upgrade only the original four generated midpoints; preserve custom port sets. */
export function expandDefaultPorts(ports: Port[]): Port[] {
  const sides: Side[] = ['n', 'e', 's', 'w'];
  return ports.length === 4 && sides.every((side) => ports.some((port) => port.id === side && port.side === side && port.offset === .5))
    ? DEFAULT_PORTS() : ports;
}

export interface NodeInit extends Partial<Omit<DiagramNode, 'transform' | 'style' | 'textStyle' | 'text'>> {
  transform?: Partial<DiagramNode['transform']>;
  style?: Partial<NodeStyle>;
  textStyle?: Partial<TextStyle>;
  text?: Partial<DiagramNode['text']>;
}

/** Create a node from the shape registry. `x,y` is the CENTER where it should appear. */
export function createNode(type: string, x: number, y: number, layerId: Id, init: NodeInit = {}): DiagramNode {
  const d = shapeDef(type);
  const w = init.transform?.width ?? d.w;
  const h = init.transform?.height ?? d.h;
  const node: DiagramNode = {
    id: init.id ?? uid('n-'),
    type: d.type,
    kind: init.kind ?? d.kind,
    parentId: init.parentId,
    layerId,
    transform: { x: x - w / 2, y: y - h / 2, z: 0, width: w, height: h, depth: d.depth, rotation: 0, ...init.transform },
    style: { ...DEFAULT_STYLE, fill: d.fill, stroke: d.stroke ?? DEFAULT_STYLE.stroke, radius: d.geom === 'box' ? 2 : DEFAULT_STYLE.radius, ...d.style, ...init.style },
    textStyle: { ...DEFAULT_TEXT, position: d.labelPos, pill: !!d.pill, ...(d.kind === 'text' ? { fontSize: 20, bold: true } : {}), ...(d.kind === 'container' || d.kind === 'swimlane' ? { bold: true, align: 'left' as const } : {}), ...d.textStyle, ...init.textStyle },
    text: { title: init.text?.title ?? d.name, subtitle: init.text?.subtitle },
    icon: init.icon ?? d.icon,
    ports: init.ports ?? DEFAULT_PORTS(),
    data: init.data ?? {},
    tags: init.tags ?? [],
    link: init.link,
    tooltip: init.tooltip,
    actions: init.actions ?? [],
    locked: init.locked ?? false,
    hidden: init.hidden ?? false,
    status: init.status ?? 'ok',
    meter: init.meter ?? null,
    columns: init.columns ?? (d.kind === 'table' ? (d.columns ? d.columns.map((c) => ({ ...c })) : [{ name: 'id', type: 'uuid', pk: true }, { name: 'name', type: 'text' }]) : undefined),
    lanes: init.lanes ?? (d.kind === 'swimlane' ? [{ id: uid('ln-'), title: 'Lane 1', size: 150 }, { id: uid('ln-'), title: 'Lane 2', size: 150 }] : undefined),
    lanesVertical: init.lanesVertical,
    assetId: init.assetId,
    detailCount: init.detailCount,
    aspectLocked: init.aspectLocked,
    positionLocked: init.positionLocked,
    sizeLocked: init.sizeLocked,
    animation: init.animation,
    customPoints: init.customPoints,
    collapsed: init.collapsed,
    tableViewportRows: init.tableViewportRows,
    count: init.count ?? (d.geom === 'crowd' ? 24 : undefined)
  };
  return capTableNode(node);
}

export type EdgeInit = Omit<Partial<DiagramEdge>, 'style'> & { style?: Partial<EdgeStyle> };
export function createEdge(source: Id, target: Id, layerId: Id, init: EdgeInit = {}): DiagramEdge {
  return {
    id: init.id ?? uid('e-'),
    layerId,
    source: init.source ?? { nodeId: source },
    target: init.target ?? { nodeId: target },
    router: init.router ?? 'orthogonal',
    waypoints: init.waypoints ?? [],
    style: { ...DEFAULT_EDGE_STYLE, ...init.style },
    label: init.label,
    tooltip: init.tooltip,
    data: init.data ?? {},
    tags: init.tags ?? []
  };
}

/* ------------------------------------------------------------------ queries */

export const pageById = (doc: DiagramDocument, id: Id) => doc.pages.find((p) => p.id === id);
/** id → position, per nodes array. Every hit is checked against the array itself (the same id at
 *  that position), and the index is rebuilt on a miss, so it stays right even when an array is
 *  changed in place; an id that is not there costs one scan, as before. Before 1.32 every lookup was
 *  a scan, which made "is each block visible" (ancestors → lookups) quadratic on large pages. */
const nodeIndex = new WeakMap<DiagramNode[], Map<Id, number>>();
const indexNodes = (nodes: DiagramNode[]) => { const m = new Map<Id, number>(); for (let i = nodes.length - 1; i >= 0; i--) m.set(nodes[i].id, i); nodeIndex.set(nodes, m); return m; };
export const nodeById = (page: DiagramPage, id: Id): DiagramNode | undefined => {
  const nodes = page.nodes;
  if (nodes.length < 32) return nodes.find((n) => n.id === id);
  let i = nodeIndex.get(nodes)?.get(id);
  if (i !== undefined && nodes[i]?.id === id) return nodes[i];
  i = indexNodes(nodes).get(id);
  return i === undefined ? undefined : nodes[i];
};
export const edgeById = (page: DiagramPage, id: Id) => page.edges.find((e) => e.id === id);
export const childrenOf = (page: DiagramPage, id: Id) => page.nodes.filter((n) => n.parentId === id);

export function descendantsOf(page: DiagramPage, id: Id): DiagramNode[] {
  const out: DiagramNode[] = [];
  const walk = (pid: Id) => { for (const c of page.nodes) if (c.parentId === pid) { out.push(c); walk(c.id); } };
  walk(id);
  return out;
}

export function ancestorsOf(page: DiagramPage, id: Id): DiagramNode[] {
  const out: DiagramNode[] = [];
  let n = nodeById(page, id);
  const seen = new Set<Id>();
  while (n?.parentId && !seen.has(n.parentId)) { seen.add(n.parentId); n = nodeById(page, n.parentId); if (n) out.push(n); }
  return out;
}

/** Top-most group ancestor (click on a grouped child selects the group, like draw.io). */
export function selectionRoot(page: DiagramPage, id: Id): Id {
  let root = id;
  for (const a of ancestorsOf(page, id)) if (a.kind === 'group') root = a.id;
  return root;
}

export const layerOf = (page: DiagramPage, n: { layerId: Id }) => page.layers.find((l) => l.id === n.layerId) ?? page.layers[0];

export function isNodeVisible(page: DiagramPage, n: DiagramNode, tagFilter?: string): boolean {
  if (n.hidden || !layerOf(page, n).visible) return false;
  for (const a of ancestorsOf(page, n.id)) if (a.hidden || (a.collapsed && a.kind !== 'group')) return false;
  if (tagFilter && !n.tags.includes(tagFilter) && n.kind !== 'group') return false;
  return true;
}

export const isNodeLocked = (page: DiagramPage, n: DiagramNode) => page.locked === true || n.locked || layerOf(page, n).locked || ancestorsOf(page, n.id).some((a) => a.locked || layerOf(page, a).locked);

export const rectOf = (n: DiagramNode): Rect => ({ x: n.transform.x, y: n.transform.y, width: n.transform.width, height: n.transform.height });
export const centerOf = (n: DiagramNode): Vec2 => ({ x: n.transform.x + n.transform.width / 2, y: n.transform.y + n.transform.height / 2 });

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height); }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export const rectsIntersect = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
export const rectContains = (outer: Rect, inner: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
export const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });

/** Axis-aligned bounds including rotation. */
export function boundsOf(n: DiagramNode): Rect {
  const { x, y, width: w, height: h, rotation } = n.transform;
  if (!rotation || rotation % 180 === 0) return { x, y, width: w, height: h };
  const r = (rotation * Math.PI) / 180, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
  const bw = w * c + h * s, bh = w * s + h * c, cx = x + w / 2, cy = y + h / 2;
  return { x: cx - bw / 2, y: cy - bh / 2, width: bw, height: bh };
}

export function portPosition(n: DiagramNode, side: Side, offset = 0.5): Vec2 {
  const { x, y, width: w, height: h } = n.transform;
  const localX = side === 'w' ? -w / 2 : side === 'e' ? w / 2 : w * (offset - .5);
  const localY = side === 'n' ? -h / 2 : side === 's' ? h / 2 : h * (offset - .5);
  const angle = n.transform.rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  return { x: x + w / 2 + localX * cos - localY * sin, y: y + h / 2 + localX * sin + localY * cos };
}

export function pageBounds(page: DiagramPage): Rect | null {
  const points = page.edges.flatMap((e) => [e.source.point, e.target.point].filter((p): p is Vec2 => !!p));
  return unionRect([...page.nodes.filter((n) => isNodeVisible(page, n) && n.kind !== 'group').map(boundsOf), ...points.map((p) => ({ x: p.x, y: p.y, width: 1, height: 1 }))]);
}

export const clone = <T>(v: T): T => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));

/**
 * View of a page with collapsed containers folded: connectors that end inside a collapsed container
 * are re-attached to the container itself (draw.io behaviour); connectors left inside it disappear.
 * Returns the same page object when nothing is collapsed.
 */
const foldCache = new WeakMap<DiagramPage, DiagramPage>();
export function foldCollapsed(page: DiagramPage): DiagramPage {
  if (!page.nodes.some((n) => n.collapsed && n.kind !== 'group')) return page;
  const hit = foldCache.get(page); if (hit) return hit;
  const byId = new Map(page.nodes.map((n) => [n.id, n]));
  const visibleEnd = (id: Id): Id => {
    let top = id;
    for (let n = byId.get(id); n?.parentId; ) { const p = byId.get(n.parentId); if (!p) break; if (p.collapsed && p.kind !== 'group') top = p.id; n = p; }
    return top;
  };
  const edges: DiagramEdge[] = [];
  for (const e of page.edges) {
    const s = visibleEnd(e.source.nodeId), t = visibleEnd(e.target.nodeId);
    if (s === e.source.nodeId && t === e.target.nodeId) { edges.push(e); continue; }
    if (s === t) continue;
    edges.push({ ...e, source: s === e.source.nodeId ? e.source : { nodeId: s }, target: t === e.target.nodeId ? e.target : { nodeId: t }, waypoints: [], router: e.router === 'manual' ? 'orthogonal' : e.router });
  }
  const out = { ...page, edges };
  foldCache.set(page, out);
  return out;
}
export const COLLAPSED_HEIGHT = 40;
