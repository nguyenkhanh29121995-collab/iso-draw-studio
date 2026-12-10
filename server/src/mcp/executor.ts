/** v1.38 — what each MCP tool does to a diagram document. Pure functions over the document JSON:
 *  the document is READ-ONLY (it is the live room's cached view) and every change is made copy-on-write,
 *  so whatever a tool does not touch keeps its identity and costs nothing in the Yjs diff.
 *
 *  Each write returns the new document, the result Claude gets back, the blocks / connectors it touched
 *  (highlighted on the canvas), and their state before and after (undo, redo, and the conflict check:
 *  an undo only restores what nobody changed since). */
import { createEdge, createNode, createPage, resolveType, type J } from './nodeFactory.js';
import { SHAPE_DEFAULTS } from '../shapeDefaults.js';

export class ToolError extends Error { constructor(message: string, readonly code = 'invalid') { super(message); } }

type Doc = J & { pages: Page[] };
type Page = J & { id: string; name: string; nodes: Node[]; edges: Edge[]; layers?: { id: string }[]; activeLayerId?: string };
type Node = J & { id: string; type: string; kind: string; parentId?: string; transform: { x: number; y: number; width: number; height: number } & J; text: { title?: string; subtitle?: string } & J; style: J; data: Record<string, string>; tags: string[] };
type Edge = J & { id: string; source: { nodeId?: string } & J; target: { nodeId?: string } & J; label?: string; style: J };

/** what one change replaced and what it wrote, per id (null = absent) */
export interface Change { pageId: string; nodes: Record<string, { before: J | null; after: J | null }>; edges: Record<string, { before: J | null; after: J | null }>;
  page?: { before: J | null; after: J | null } }
export interface WriteResult { doc: Doc; result: J; pageId: string; targets: string[]; change: Change; focus?: { x: number; y: number } }
export interface ReadResult { result: J; pageId?: string; targets?: string[] }

const MAX_BATCH = 200;
const num = (v: unknown, name: string): number => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`${name} must be a number`); return v; };
const optNum = (v: unknown, name: string) => (v === undefined || v === null ? undefined : num(v, name));
const str = (v: unknown, name: string, max = 500): string => { if (typeof v !== 'string') throw new ToolError(`${name} must be text`); return v.slice(0, max); };
const optStr = (v: unknown, name: string, max = 500) => (v === undefined || v === null ? undefined : str(v, name, max));
const color = (v: unknown, name: string) => { const c = optStr(v, name, 32); if (c !== undefined && !/^#[0-9a-f]{3,8}$/i.test(c)) throw new ToolError(`${name} must be a hex colour like #4f8bd6`); return c; };
const list = <T>(v: unknown, name: string): T[] => { if (!Array.isArray(v) || !v.length) throw new ToolError(`${name} must be a non-empty list`); if (v.length > MAX_BATCH) throw new ToolError(`at most ${MAX_BATCH} items in ${name}`); return v as T[]; };

export function pageOf(doc: Doc, pageId?: unknown): Page {
  if (!Array.isArray(doc.pages) || !doc.pages.length) throw new ToolError('This project has no pages', 'not_found');
  if (pageId === undefined || pageId === null || pageId === '') return doc.pages[0];
  const p = doc.pages.find((x) => x.id === pageId || x.name === pageId);
  if (!p) throw new ToolError(`No page "${String(pageId)}" in this project. Pages: ${doc.pages.map((x) => `${x.name} (${x.id})`).join(', ')}`, 'not_found');
  return p;
}
const withPage = (doc: Doc, page: Page): Doc => ({ ...doc, pages: doc.pages.map((p) => (p.id === page.id ? page : p)) });
const layerOf = (page: Page) => page.activeLayerId ?? page.layers?.[0]?.id ?? 'l-default';
const centre = (n: Node) => ({ x: n.transform.x + n.transform.width / 2, y: n.transform.y + n.transform.height / 2 });
const brief = (n: Node) => ({ id: n.id, type: n.type, title: n.text?.title ?? '', ...(n.text?.subtitle ? { subtitle: n.text.subtitle } : {}),
  x: Math.round(centre(n).x), y: Math.round(centre(n).y), width: n.transform.width, height: n.transform.height,
  ...(n.parentId ? { parent: n.parentId } : {}), ...(n.status === 'down' ? { status: 'down' } : {}), ...(n.tags?.length ? { tags: n.tags } : {}) });
const briefEdge = (e: Edge) => ({ id: e.id, source: e.source?.nodeId, target: e.target?.nodeId, ...(e.label ? { label: e.label } : {}) });

/* ---------------------------------------------------------------- reads */

export function getProject(doc: Doc, name: string): ReadResult {
  return { result: { name, pages: doc.pages.map((p) => ({ id: p.id, name: p.name, blocks: p.nodes.length, connectors: p.edges.length })) } };
}
/** v1.39: compact for Claude's context — a table (columns once, then one row per block) and pages of 300
 *  blocks: a 1,000-block page was 165 KB of JSON in one answer. `offset` / `limit` read the rest. */
export const BLOCK_COLUMNS = ['id', 'type', 'title', 'x', 'y', 'width', 'height', 'parent', 'subtitle'] as const;
export function getPage(doc: Doc, args: J): ReadResult {
  const page = pageOf(doc, args.pageId);
  const nodes = page.nodes.filter((n) => n.kind !== 'group');
  const limit = Math.max(1, Math.min(1000, Math.floor(optNum(args.limit, 'limit') ?? 300)));
  const offset = Math.max(0, Math.floor(optNum(args.offset, 'offset') ?? 0));
  const part = nodes.slice(offset, offset + limit);
  const ids = new Set(part.map((n) => n.id));
  // connectors: those that touch a block of this part (all of them when the whole page fits)
  const edges = offset === 0 && part.length === nodes.length ? page.edges : page.edges.filter((e) => ids.has(e.source?.nodeId as string) || ids.has(e.target?.nodeId as string));
  const row = (n: Node) => { const c = centre(n); const r: unknown[] = [n.id, n.type, n.text?.title ?? '', Math.round(c.x), Math.round(c.y), Math.round(n.transform.width), Math.round(n.transform.height), n.parentId ?? null, n.text?.subtitle ?? null];
    while (r.length > 7 && r[r.length - 1] === null) r.pop(); return r; };
  return { pageId: page.id, result: {
    page: { id: page.id, name: page.name }, totalBlocks: nodes.length, totalConnectors: page.edges.length,
    blocks: { columns: BLOCK_COLUMNS, rows: part.map(row) },
    connectors: { columns: ['id', 'source', 'target', 'label'], rows: edges.slice(0, 4000).map((e) => (e.label ? [e.id, e.source?.nodeId, e.target?.nodeId, e.label] : [e.id, e.source?.nodeId, e.target?.nodeId])) },
    ...(offset + part.length < nodes.length ? { next: { offset: offset + part.length, limit } } : {}) } };
}
export function findBlocks(doc: Doc, args: J): ReadResult {
  const q = str(args.query, 'query', 200).toLowerCase().trim();
  if (!q) throw new ToolError('query must not be empty');
  const pages = args.pageId ? [pageOf(doc, args.pageId)] : doc.pages;
  const hits: J[] = [];
  for (const p of pages) for (const n of p.nodes) {
    const hay = [n.text?.title, n.text?.subtitle, n.type, ...(n.tags ?? []), ...Object.values(n.data ?? {})].join(' ').toLowerCase();
    if (hay.includes(q)) hits.push({ page: p.id, ...brief(n) });
    if (hits.length >= 100) break;
  }
  return { result: { matches: hits }, targets: hits.map((h) => h.id as string) };
}
export function listShapeTypes(args: J): ReadResult {
  const q = optStr(args.query, 'query', 100)?.toLowerCase();
  const all = Object.entries(SHAPE_DEFAULTS).filter(([k, d]) => !q || k.includes(q) || d.name.toLowerCase().includes(q) || d.group.toLowerCase().includes(q));
  return { result: { types: all.slice(0, 80).map(([k, d]) => ({ type: k, name: d.name, group: d.group })), total: all.length } };
}

/* ---------------------------------------------------------------- writes */

const emptyChange = (pageId: string): Change => ({ pageId, nodes: {}, edges: {} });

/** where blocks without coordinates go: a grid to the right of what is already on the page */
function placer(page: Page) {
  const ns = page.nodes;
  const maxX = ns.length ? Math.max(...ns.map((n) => n.transform.x + n.transform.width)) : 0, minY = ns.length ? Math.min(...ns.map((n) => n.transform.y)) : 0;
  let i = 0;
  return () => { const col = i % 4, row = Math.floor(i / 4); i++; return { x: (ns.length ? maxX + 140 : 120) + col * 200, y: (ns.length ? minY : 120) + 60 + row * 160 }; };
}

export function addPage(doc: Doc, args: J): WriteResult {
  const name = str(args.name ?? 'Page', 'name', 120).trim() || 'Page';
  const page = createPage(name) as Page;
  return { doc: { ...doc, pages: [...doc.pages, page] }, pageId: page.id, targets: [], result: { pageId: page.id, name },
    change: { ...emptyChange(page.id), page: { before: null, after: page } } };
}

/** v1.39.3: rename a page (the page's own undo entry, like add_page) */
export function renamePage(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  const name = str(args.name, 'name', 120).trim();
  if (!name) throw new ToolError('name is required');
  const next = { ...page, name };
  return { doc: withPage(doc, next), pageId: page.id, targets: [], result: { pageId: page.id, name },
    change: { ...emptyChange(page.id), page: { before: page, after: next } } };
}

interface NodeSpec { ref?: string; type?: string; title?: string; subtitle?: string; x?: number; y?: number; width?: number; height?: number; fill?: string; stroke?: string; icon?: string; parent?: string; tags?: string[]; data?: Record<string, string>; status?: 'ok' | 'down' }
export function addBlocks(doc: Doc, args: J, allowType: (type: string) => boolean = () => true): WriteResult {
  const page = pageOf(doc, args.pageId), specs = list<NodeSpec>(args.blocks, 'blocks');
  const place = placer(page), layer = layerOf(page), refs: Record<string, string> = {}, made: Node[] = [];
  const ids = new Set(page.nodes.map((n) => n.id));
  for (const [i, s] of specs.entries()) {
    const type = resolveType(s.type ?? 'rounded');
    if (!type) throw new ToolError(`blocks[${i}].type "${s.type}" is not a shape type (list_shape_types shows them)`);
    if (!allowType(type)) throw new ToolError(`The shape "${type}" is turned off by the administrator`, 'forbidden');
    const p = s.x === undefined || s.y === undefined ? place() : { x: num(s.x, `blocks[${i}].x`), y: num(s.y, `blocks[${i}].y`) };
    const parent = s.parent ? (refs[s.parent] ?? s.parent) : undefined;
    if (parent && !ids.has(parent) && !made.some((m) => m.id === parent)) throw new ToolError(`blocks[${i}].parent "${s.parent}" is not a block on this page`, 'not_found');
    const n = createNode(type, p.x, p.y, layer, {
      parentId: parent, text: { title: optStr(s.title, 'title', 300), subtitle: optStr(s.subtitle, 'subtitle', 300) },
      transform: { ...(s.width !== undefined ? { width: Math.max(10, num(s.width, 'width')) } : {}), ...(s.height !== undefined ? { height: Math.max(10, num(s.height, 'height')) } : {}) },
      style: { ...(color(s.fill, 'fill') ? { fill: s.fill } : {}), ...(color(s.stroke, 'stroke') ? { stroke: s.stroke } : {}) },
      icon: optStr(s.icon, 'icon', 60), tags: Array.isArray(s.tags) ? s.tags.map(String).slice(0, 20) : undefined,
      data: s.data && typeof s.data === 'object' ? Object.fromEntries(Object.entries(s.data).slice(0, 50).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 500)])) : undefined,
      status: s.status === 'down' ? 'down' : undefined
    }) as Node;
    made.push(n);
    if (s.ref) refs[s.ref] = n.id;
  }
  const next = { ...page, nodes: [...page.nodes, ...made] };
  const change = emptyChange(page.id);
  for (const n of made) change.nodes[n.id] = { before: null, after: n };
  return { doc: withPage(doc, next), pageId: page.id, targets: made.map((n) => n.id), change, focus: centre(made[made.length - 1]),
    result: { pageId: page.id, created: made.map((n) => ({ id: n.id, ...(Object.entries(refs).find(([, v]) => v === n.id) ? { ref: Object.entries(refs).find(([, v]) => v === n.id)![0] } : {}), type: n.type, title: n.text.title })) } };
}

interface NodePatch { id: string; title?: string; subtitle?: string | null; type?: string; fill?: string; stroke?: string; status?: 'ok' | 'down'; meter?: number | null; tags?: string[]; data?: Record<string, string>; width?: number; height?: number; icon?: string; link?: string | null; x?: number; y?: number; dx?: number; dy?: number }
function patchBlocks(doc: Doc, args: J, field: string, apply: (n: Node, p: NodePatch, i: number) => Node, allowType: (t: string) => boolean = () => true): WriteResult {
  const page = pageOf(doc, args.pageId), patches = list<NodePatch>(args[field], field);
  const byId = new Map(patches.map((p, i) => { if (typeof p?.id !== 'string') throw new ToolError(`${field}[${i}].id is required`); return [p.id, [p, i] as const]; }));
  for (const id of byId.keys()) if (!page.nodes.some((n) => n.id === id)) throw new ToolError(`No block "${id}" on page "${page.name}"`, 'not_found');
  const change = emptyChange(page.id);
  const nodes = page.nodes.map((n) => {
    const hit = byId.get(n.id); if (!hit) return n;
    if (hit[0].type !== undefined) { const t = resolveType(hit[0].type); if (!t) throw new ToolError(`"${hit[0].type}" is not a shape type`); if (!allowType(t)) throw new ToolError(`The shape "${t}" is turned off by the administrator`, 'forbidden'); }
    const m = apply(n, hit[0], hit[1]);
    if (!same(m, n)) change.nodes[n.id] = { before: n, after: m };
    return m;
  });
  const touched = Object.keys(change.nodes);
  const last = nodes.find((n) => n.id === touched[touched.length - 1]);
  return { doc: withPage(doc, { ...page, nodes }), pageId: page.id, targets: touched, change, focus: last ? centre(last) : undefined, result: { pageId: page.id, changed: touched } };
}
/** v1.39.3: a block's link: another page of the project (its id or name: opens it, as a sub-process does), or a web address; null clears it */
function linkOf(doc: Doc, v: unknown, where: string): string | undefined {
  if (v === null || v === '') return undefined;
  const s = str(v, where, 500).trim();
  if (/^https?:\/\//i.test(s)) return s;
  const key = s.replace(/^#page:/, '');
  const page = (doc as unknown as { pages: { id: string; name: string }[] }).pages.find((x) => x.id === key) ?? (doc as unknown as { pages: { id: string; name: string }[] }).pages.find((x) => x.name === key);
  if (!page) throw new ToolError(`${where}: no page "${key}" in this project (give a page id or name, or an http(s) address)`, 'not_found');
  return '#page:' + page.id;
}
export const updateBlocks = (doc: Doc, args: J, allowType?: (t: string) => boolean) => patchBlocks(doc, args, 'updates', (n, p, i) => ({
  ...n,
  ...(p.link !== undefined ? { link: linkOf(doc, p.link, `updates[${i}].link`) } : {}),
  ...(p.type !== undefined ? { type: resolveType(p.type)! } : {}),
  text: { ...n.text, ...(p.title !== undefined ? { title: str(p.title, `updates[${i}].title`, 300) } : {}), ...(p.subtitle !== undefined ? { subtitle: p.subtitle === null ? undefined : str(p.subtitle, 'subtitle', 300) } : {}) },
  style: { ...n.style, ...(color(p.fill, 'fill') ? { fill: p.fill } : {}), ...(color(p.stroke, 'stroke') ? { stroke: p.stroke } : {}) },
  transform: { ...n.transform, ...(p.width !== undefined ? { width: Math.max(10, num(p.width, 'width')) } : {}), ...(p.height !== undefined ? { height: Math.max(10, num(p.height, 'height')) } : {}) },
  ...(p.status !== undefined ? { status: p.status === 'down' ? 'down' : 'ok' } : {}),
  ...(p.meter !== undefined ? { meter: p.meter === null ? null : Math.max(0, Math.min(100, num(p.meter, 'meter'))) } : {}),
  ...(p.icon !== undefined ? { icon: str(p.icon, 'icon', 60) } : {}),
  ...(Array.isArray(p.tags) ? { tags: p.tags.map(String).slice(0, 20) } : {}),
  ...(p.data && typeof p.data === 'object' ? { data: { ...n.data, ...Object.fromEntries(Object.entries(p.data).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 500)])) } } : {})
}), allowType);
export const moveBlocks = (doc: Doc, args: J) => patchBlocks(doc, args, 'moves', (n, p, i) => {
  const c = centre(n);
  const x = p.x !== undefined ? num(p.x, `moves[${i}].x`) : c.x + (optNum(p.dx, 'dx') ?? 0), y = p.y !== undefined ? num(p.y, `moves[${i}].y`) : c.y + (optNum(p.dy, 'dy') ?? 0);
  return { ...n, transform: { ...n.transform, x: x - n.transform.width / 2, y: y - n.transform.height / 2 } };
});

export function deleteBlocks(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId), ids = new Set(list<string>(args.ids, 'ids').map(String));
  for (const id of ids) if (!page.nodes.some((n) => n.id === id)) throw new ToolError(`No block "${id}" on page "${page.name}"`, 'not_found');
  // what sits inside a deleted container goes with it
  for (let grew = true; grew;) { grew = false; for (const n of page.nodes) if (n.parentId && ids.has(n.parentId) && !ids.has(n.id)) { ids.add(n.id); grew = true; } }
  const change = emptyChange(page.id);
  const nodes = page.nodes.filter((n) => { if (!ids.has(n.id)) return true; change.nodes[n.id] = { before: n, after: null }; return false; });
  const edges = page.edges.filter((e) => { if (!ids.has(e.source?.nodeId as string) && !ids.has(e.target?.nodeId as string)) return true; change.edges[e.id] = { before: e, after: null }; return false; });
  return { doc: withPage(doc, { ...page, nodes, edges }), pageId: page.id, targets: [...ids], change, result: { pageId: page.id, deletedBlocks: [...ids], deletedConnectors: Object.keys(change.edges) } };
}

interface EdgeSpec { source: string; target: string; label?: string; sourcePort?: string; targetPort?: string; dashed?: boolean; color?: string; router?: 'orthogonal' | 'straight' | 'curved' }
export function addConnectors(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId), specs = list<EdgeSpec>(args.connectors, 'connectors'), layer = layerOf(page);
  const has = new Set(page.nodes.map((n) => n.id));
  const made = specs.map((s, i) => {
    for (const end of ['source', 'target'] as const) if (!has.has(s[end])) throw new ToolError(`connectors[${i}].${end} "${s[end]}" is not a block on page "${page.name}"`, 'not_found');
    if (s.router !== undefined && !['orthogonal', 'straight', 'curved'].includes(s.router)) throw new ToolError(`connectors[${i}].router must be orthogonal, straight or curved`);
    return createEdge(s.source, s.target, layer, { label: optStr(s.label, 'label', 200), sourcePort: optStr(s.sourcePort, 'sourcePort', 20), targetPort: optStr(s.targetPort, 'targetPort', 20),
      router: s.router, style: { ...(s.dashed ? { dash: 'dashed' } : {}), ...(color(s.color, 'color') ? { color: s.color } : {}) } }) as Edge;
  });
  const change = emptyChange(page.id);
  for (const e of made) change.edges[e.id] = { before: null, after: e };
  const lastTarget = page.nodes.find((n) => n.id === made[made.length - 1].target.nodeId);
  return { doc: withPage(doc, { ...page, edges: [...page.edges, ...made] }), pageId: page.id, targets: made.map((e) => e.id), change, focus: lastTarget ? centre(lastTarget) : undefined,
    result: { pageId: page.id, created: made.map(briefEdge) } };
}
interface EdgePatch { id: string; label?: string | null; dashed?: boolean; color?: string; flow?: boolean }
export function updateConnectors(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId), patches = new Map(list<EdgePatch>(args.updates, 'updates').map((p) => [String(p.id), p]));
  for (const id of patches.keys()) if (!page.edges.some((e) => e.id === id)) throw new ToolError(`No connector "${id}" on page "${page.name}"`, 'not_found');
  const change = emptyChange(page.id);
  const edges = page.edges.map((e) => {
    const p = patches.get(e.id); if (!p) return e;
    const m: Edge = { ...e, ...(p.label !== undefined ? { label: p.label === null ? undefined : str(p.label, 'label', 200) } : {}),
      style: { ...e.style, ...(p.dashed !== undefined ? { dash: p.dashed ? 'dashed' : 'solid' } : {}), ...(color(p.color, 'color') ? { color: p.color } : {}), ...(p.flow !== undefined ? { flow: !!p.flow } : {}) } };
    if (m.label === undefined) delete m.label;
    change.edges[e.id] = { before: e, after: m };
    return m;
  });
  return { doc: withPage(doc, { ...page, edges }), pageId: page.id, targets: Object.keys(change.edges), change, result: { pageId: page.id, changed: Object.keys(change.edges) } };
}
export function deleteConnectors(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId), ids = new Set(list<string>(args.ids, 'ids').map(String));
  for (const id of ids) if (!page.edges.some((e) => e.id === id)) throw new ToolError(`No connector "${id}" on page "${page.name}"`, 'not_found');
  const change = emptyChange(page.id);
  const edges = page.edges.filter((e) => { if (!ids.has(e.id)) return true; change.edges[e.id] = { before: e, after: null }; return false; });
  return { doc: withPage(doc, { ...page, edges }), pageId: page.id, targets: [...ids], change, result: { pageId: page.id, deleted: [...ids] } };
}

/** Layered layout (left → right or top → bottom) of some or all blocks of a page, by their connectors:
 *  longest-path layers, then two barycentre sweeps to reduce crossings. Containers keep their place. */
export function autoLayout(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  const dir = args.direction === 'TB' ? 'TB' : 'LR';
  const pick = Array.isArray(args.ids) && args.ids.length ? new Set((args.ids as unknown[]).map(String)) : null;
  const nodes = page.nodes.filter((n) => (pick ? pick.has(n.id) : !n.parentId) && n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'group' && n.kind !== 'text');
  if (nodes.length < 2) throw new ToolError('Nothing to lay out: fewer than two blocks');
  const ids = new Set(nodes.map((n) => n.id));
  const out = new Map<string, string[]>(), indeg = new Map<string, number>();
  for (const n of nodes) { out.set(n.id, []); indeg.set(n.id, 0); }
  for (const e of page.edges) { const a = e.source?.nodeId as string, b = e.target?.nodeId as string; if (ids.has(a) && ids.has(b) && a !== b) { out.get(a)!.push(b); indeg.set(b, indeg.get(b)! + 1); } }
  // layers: longest path from the sources; what is left in a cycle starts at layer 0
  const layer = new Map<string, number>(), queue = nodes.filter((n) => !indeg.get(n.id)).map((n) => n.id), deg = new Map(indeg);
  for (const id of queue) layer.set(id, 0);
  while (queue.length) { const id = queue.shift()!; for (const t of out.get(id)!) { layer.set(t, Math.max(layer.get(t) ?? 0, layer.get(id)! + 1)); deg.set(t, deg.get(t)! - 1); if (!deg.get(t)) queue.push(t); } }
  for (const n of nodes) if (!layer.has(n.id)) layer.set(n.id, 0);
  const layers: string[][] = [];
  for (const n of nodes) (layers[layer.get(n.id)!] ??= []).push(n.id);
  const ins = new Map<string, string[]>(); for (const [a, bs] of out) for (const b of bs) (ins.get(b) ?? ins.set(b, []).get(b)!).push(a);
  const pos = new Map<string, number>(); layers.forEach((l) => l.forEach((id, i) => pos.set(id, i)));
  for (let sweep = 0; sweep < 2; sweep++) for (let li = 1; li < layers.length; li++) {
    const bary = (id: string) => { const p = ins.get(id) ?? []; return p.length ? p.reduce((s, x) => s + pos.get(x)!, 0) / p.length : pos.get(id)!; };
    layers[li].sort((a, b) => bary(a) - bary(b)); layers[li].forEach((id, i) => pos.set(id, i));
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const maxW = Math.max(...nodes.map((n) => n.transform.width)), maxH = Math.max(...nodes.map((n) => n.transform.height));
  const gapMain = (dir === 'LR' ? maxW : maxH) + 110, gapCross = (dir === 'LR' ? maxH : maxW) + 70;
  const x0 = Math.min(...nodes.map((n) => n.transform.x)), y0 = Math.min(...nodes.map((n) => n.transform.y));
  const widest = Math.max(...layers.map((l) => l.length));
  const target = new Map<string, { x: number; y: number }>();
  layers.forEach((l, li) => l.forEach((id, i) => {
    const cross = (i - (l.length - 1) / 2 + (widest - 1) / 2) * gapCross;
    const c = dir === 'LR' ? { x: x0 + maxW / 2 + li * gapMain, y: y0 + maxH / 2 + cross } : { x: x0 + maxW / 2 + cross, y: y0 + maxH / 2 + li * gapMain };
    target.set(id, c);
  }));
  const change = emptyChange(page.id);
  const moved = page.nodes.map((n) => {
    const t = target.get(n.id); if (!t) return n;
    const m = { ...n, transform: { ...n.transform, x: Math.round(t.x - n.transform.width / 2), y: Math.round(t.y - n.transform.height / 2) } };
    if (m.transform.x !== n.transform.x || m.transform.y !== n.transform.y) change.nodes[n.id] = { before: n, after: m };
    return m;
  });
  void byId;
  // connectors between moved blocks lose their old bends
  const edges = page.edges.map((e) => {
    if (!(target.has(e.source?.nodeId as string) && target.has(e.target?.nodeId as string)) || !Array.isArray(e.waypoints) || !(e.waypoints as unknown[]).length) return e;
    const m = { ...e, waypoints: [] }; change.edges[e.id] = { before: e, after: m }; return m;
  });
  return { doc: withPage(doc, { ...page, nodes: moved, edges }), pageId: page.id, targets: Object.keys(change.nodes), change,
    result: { pageId: page.id, direction: dir, layers: layers.length, moved: Object.keys(change.nodes).length } };
}

/* ---------------------------------------------------------------- undo / redo */

/** deep equality that ignores key order (PostgreSQL's jsonb reorders keys) and absent-vs-undefined */
/** v1.39: several kinds of change in ONE call — one round trip for Claude, one action in the panel, one undo.
 *  Order: deletions, new blocks (with `ref`s), updates and moves, new connectors, layout. Anywhere an id is
 *  expected, a `ref` of a block made in the same call works too. All or nothing: an error changes nothing. */
export function editDiagram(doc: Doc, args: J, allowType: (type: string) => boolean = () => true): WriteResult {
  const page0 = pageOf(doc, args.pageId), pageId = page0.id;
  const has = (k: string) => Array.isArray(args[k]) && (args[k] as unknown[]).length > 0;
  if (!['deleteConnectors', 'deleteBlocks', 'blocks', 'updates', 'moves', 'connectors', 'updateConnectors'].some(has) && !args.layout)
    throw new ToolError('Nothing to do: give blocks, connectors, updates, moves, updateConnectors, deleteBlocks, deleteConnectors or layout');
  const merged = emptyChange(pageId), targets = new Set<string>(), result: J = { pageId };
  const refs: Record<string, string> = {};
  const id = (v: unknown) => (typeof v === 'string' && refs[v]) || v;
  let cur = doc, focus: { x: number; y: number } | undefined;
  const step = (r: WriteResult, key: string) => {
    for (const kind of ['nodes', 'edges'] as const) for (const [k, v] of Object.entries(r.change[kind])) {
      const prev = merged[kind][k];
      merged[kind][k] = { before: prev ? prev.before : v.before, after: v.after };
      if (merged[kind][k].before === null && merged[kind][k].after === null) delete merged[kind][k];
    }
    for (const t of r.targets) targets.add(t);
    result[key] = (r.result as J)[key === 'blocks' || key === 'connectors' ? 'created' : key === 'deletedBlocks' ? 'deletedBlocks' : 'changed'] ?? r.result;
    if (r.focus) focus = r.focus;
    cur = r.doc;
  };
  if (has('deleteConnectors')) { const r = deleteConnectors(cur, { pageId, ids: args.deleteConnectors }); step(r, 'deletedConnectors'); result.deletedConnectors = (r.result as J).deleted; }
  if (has('deleteBlocks')) { const r = deleteBlocks(cur, { pageId, ids: args.deleteBlocks }); step(r, 'deletedBlocks'); }
  if (has('blocks')) {
    const r = addBlocks(cur, { pageId, blocks: args.blocks }, allowType);
    for (const c of (r.result as { created: { id: string; ref?: string }[] }).created) if (c.ref) refs[c.ref] = c.id;
    step(r, 'blocks');
  }
  const withRefs = (k: string) => (args[k] as J[]).map((x) => (x && typeof x === 'object' ? { ...x, id: id(x.id) } : x));
  if (has('updates')) step(updateBlocks(cur, { pageId, updates: withRefs('updates') }, allowType), 'updated');
  if (has('moves')) step(moveBlocks(cur, { pageId, moves: withRefs('moves') }), 'moved');
  if (has('connectors')) step(addConnectors(cur, { pageId, connectors: (args.connectors as J[]).map((c) => ({ ...c, source: id(c?.source), target: id(c?.target) })) }), 'connectors');
  if (has('updateConnectors')) step(updateConnectors(cur, { pageId, updates: args.updateConnectors }), 'updatedConnectors');
  if (args.layout) {
    const L = (typeof args.layout === 'object' ? args.layout : { direction: args.layout }) as J;
    const ids = Array.isArray(L.ids) ? (L.ids as unknown[]).map(id) : undefined;
    const r = autoLayout(cur, { pageId, direction: L.direction, ...(ids ? { ids } : {}) });
    step(r, 'laidOut'); result.laidOut = r.targets;
  }
  // what Claude needs back: the new ids by ref, counts for the rest
  const out: J = { pageId };
  if (result.blocks) out.created = result.blocks;
  if (result.connectors) out.connectors = (result.connectors as J[]).map((e) => e.id);
  for (const k of ['updated', 'moved', 'updatedConnectors', 'laidOut', 'deletedBlocks', 'deletedConnectors']) if (Array.isArray(result[k])) out[k] = (result[k] as unknown[]).length;
  return { doc: cur, pageId, targets: [...targets].slice(0, 400), change: merged, focus, result: out };
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b || (a == null && b == null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) { const bb = b as unknown[]; return a.length === bb.length && a.every((x, i) => same(x, bb[i])); }
  const ka = Object.keys(a as object).filter((k) => (a as J)[k] !== undefined), kb = Object.keys(b as object).filter((k) => (b as J)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as J)[k], (b as J)[k]));
}
/** Puts back one side of a change (`to`: 'before' = undo, 'after' = redo) for every block / connector that
 *  still holds the other side. Ones changed since by someone else are left alone and reported. */
export function applyChange(doc: Doc, change: Change, to: 'before' | 'after'): { doc: Doc; restored: string[]; skipped: string[] } {
  const from = to === 'before' ? 'after' : 'before';
  const restored: string[] = [], skipped: string[] = [];
  if (change.page) {
    const cur = doc.pages.find((p) => p.id === change.pageId) ?? null;
    const want = change.page[to] as Page | null;
    if (!want) {
      // undoing a page that was added: only while it is still as it was made (empty) or as it ended
      if (!cur) return { doc, restored, skipped };
      if (cur.nodes.length && !same(cur, change.page[from])) return { doc, restored, skipped: [change.pageId] };
      if (doc.pages.length < 2) return { doc, restored, skipped: [change.pageId] };
      return { doc: { ...doc, pages: doc.pages.filter((p) => p.id !== change.pageId) }, restored: [change.pageId], skipped };
    }
    if (!cur) return { doc: { ...doc, pages: [...doc.pages, want] }, restored: [change.pageId], skipped };
    return { doc, restored, skipped };
  }
  const page = doc.pages.find((p) => p.id === change.pageId);
  if (!page) return { doc, restored, skipped: [...Object.keys(change.nodes), ...Object.keys(change.edges)] };
  const fix = <T extends { id: string }>(items: T[], ch: Record<string, { before: J | null; after: J | null }>): T[] => {
    let out = items;
    for (const [id, side] of Object.entries(ch)) {
      const i = out.findIndex((x) => x.id === id), cur = i >= 0 ? out[i] : null;
      if (!same(cur, side[from])) { skipped.push(id); continue; }
      const want = side[to] as T | null;
      if (want && i >= 0) out = out.map((x, k) => (k === i ? want : x));
      else if (want) out = [...out, want];
      else if (i >= 0) out = out.filter((_, k) => k !== i);
      restored.push(id);
    }
    return out;
  };
  // blocks before connectors, so a restored connector finds its ends
  const nodes = fix(page.nodes, change.nodes), edges = fix(page.edges, change.edges);
  return { doc: withPage(doc, { ...page, nodes, edges }), restored, skipped };
}
