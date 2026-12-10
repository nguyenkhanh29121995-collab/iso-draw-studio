/** v1.38 — what each MCP tool does to a diagram document. Pure functions over the document JSON:
 *  the document is READ-ONLY (it is the live room's cached view) and every change is made copy-on-write,
 *  so whatever a tool does not touch keeps its identity and costs nothing in the Yjs diff.
 *
 *  Each write returns the new document, the result Claude gets back, the blocks / connectors it touched
 *  (highlighted on the canvas), and their state before and after (undo, redo, and the conflict check:
 *  an undo only restores what nobody changed since). */
import { createEdge, createNode, createPage, resolveType, uid, type J } from './nodeFactory.js';
import { SHAPE_DEFAULTS } from '../shapeDefaults.js';
import { normalizeSimulation } from '../shared/simulation.js';
import { normalizeTimeline } from '../shared/timeline.js';

export class ToolError extends Error { constructor(message: string, readonly code = 'invalid') { super(message); } }

type Doc = J & { pages: Page[] };
type Page = J & { id: string; name: string; nodes: Node[]; edges: Edge[]; layers?: { id: string }[]; activeLayerId?: string };
type Node = J & { id: string; type: string; kind: string; parentId?: string; transform: { x: number; y: number; width: number; height: number } & J; text: { title?: string; subtitle?: string } & J; style: J; data: Record<string, string>; tags: string[] };
type Edge = J & { id: string; source: { nodeId?: string } & J; target: { nodeId?: string } & J; label?: string; style: J };

/** what one change replaced and what it wrote, per id (null = absent) */
export interface Change { pageId: string; nodes: Record<string, { before: J | null; after: J | null }>; edges: Record<string, { before: J | null; after: J | null }>;
  /** a whole page added / removed (null side), or its own fields (name…) changed; `index`: where it stood */
  page?: { before: J | null; after: J | null; index?: number };
  /** v1.39.3: the project's own fields (name) */
  meta?: { before: J; after: J };
  /** v1.39.3: more changes made by the same call (extract_subprocess: the new page) — undone in reverse order */
  also?: Change[] }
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
/** v1.39.3: a page's simulation and timeline as stored (to change them: set_simulation / set_timeline) */
export function getSimulation(doc: Doc, args: J): ReadResult {
  const page = pageOf(doc, args.pageId);
  return { pageId: page.id, result: { page: { id: page.id, name: page.name }, simulation: page.simulation ?? null, timeline: page.timeline ?? null } };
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

/** v1.39.3: delete a page (asks the person first when it has blocks; undo puts it back where it stood) */
export function deletePage(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  if (doc.pages.length < 2) throw new ToolError('A project keeps at least one page');
  const index = doc.pages.indexOf(page);
  return { doc: { ...doc, pages: doc.pages.filter((p) => p !== page) }, pageId: page.id, targets: [], result: { deletedPage: page.id, name: page.name, blocks: page.nodes.length },
    change: { ...emptyChange(page.id), page: { before: page, after: null, index } } };
}

/** fresh ids for a set of blocks and the connectors among them (parents and ends follow) */
function copyContent(nodes: Node[], edges: Edge[]) {
  const map = new Map(nodes.map((n) => [n.id, uid('n-')]));
  const ns = nodes.map((n) => ({ ...n, id: map.get(n.id)!, ...(n.parentId ? { parentId: map.get(n.parentId) ?? undefined } : {}) }) as Node);
  const es = edges.filter((e) => map.has(e.source?.nodeId as string) && map.has(e.target?.nodeId as string))
    .map((e) => ({ ...e, id: uid('e-'), source: { ...e.source, nodeId: map.get(e.source.nodeId as string) }, target: { ...e.target, nodeId: map.get(e.target.nodeId as string) } }) as Edge);
  return { nodes: ns, edges: es, map };
}

/** v1.39.3: copy a page (new ids), placed right after it */
export function duplicatePage(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  const name = (optStr(args.name, 'name', 120)?.trim()) || `${page.name} (copy)`;
  const { nodes, edges } = copyContent(page.nodes, page.edges);
  const copy = { ...page, id: uid('p-'), name, nodes, edges } as Page;
  const index = doc.pages.indexOf(page) + 1;
  const pages = [...doc.pages]; pages.splice(index, 0, copy);
  return { doc: { ...doc, pages }, pageId: copy.id, targets: [], result: { pageId: copy.id, name, blocks: nodes.length },
    change: { ...emptyChange(copy.id), page: { before: null, after: copy, index } } };
}

/** v1.39.3: the project's name (the room saves it to the project list) */
export function renameProject(doc: Doc, args: J): WriteResult {
  const name = str(args.name, 'name', 120).trim();
  if (!name) throw new ToolError('name is required');
  const before = { name: doc.name ?? '' }, page = doc.pages[0];
  return { doc: { ...doc, name }, pageId: page.id, targets: [], result: { name },
    change: { ...emptyChange(page.id), meta: { before, after: { name } } } };
}

/** v1.39.3: move some blocks (with their children and the connectors among them) to a new page, and put one
 *  sub-process block in their place that links to it. Connectors from outside now end at that block. */
export function extractSubprocess(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  const want = new Set(list<unknown>(args.ids, 'ids').map(String));
  for (const id of want) if (!page.nodes.some((n) => n.id === id)) throw new ToolError(`No block "${id}" on page "${page.name}"`, 'not_found');
  // children come along (a container's content)
  let grew = true;
  while (grew) { grew = false; for (const n of page.nodes) if (n.parentId && want.has(n.parentId) && !want.has(n.id)) { want.add(n.id); grew = true; } }
  const moving = page.nodes.filter((n) => want.has(n.id));
  if (moving.length < 2) throw new ToolError('Pick at least two blocks to turn into a sub-process');
  const name = (optStr(args.name, 'name', 120)?.trim()) || 'Sub-process';
  const title = (optStr(args.title, 'title', 200)?.trim()) || name;
  // the new page: the blocks keep their ids (they leave this page), moved so the group starts near the origin
  const x0 = Math.min(...moving.map((n) => n.transform.x)), y0 = Math.min(...moving.map((n) => n.transform.y));
  const fresh = createPage(name) as Page, layer = layerOf(fresh);
  const inner = page.edges.filter((e) => want.has(e.source?.nodeId as string) && want.has(e.target?.nodeId as string));
  const target = { ...fresh,
    nodes: moving.map((n) => ({ ...n, layerId: layer, transform: { ...n.transform, x: n.transform.x - x0 + 120, y: n.transform.y - y0 + 120 } }) as Node),
    edges: inner.map((e) => ({ ...e, layerId: layer, waypoints: [] }) as Edge) } as Page;
  // the block that stands for them, where they were (the middle of the group), linked to the new page
  const xs = moving.map(centre), cx = xs.reduce((s, p) => s + p.x, 0) / xs.length, cy = xs.reduce((s, p) => s + p.y, 0) / xs.length;
  const sub = createNode('subprocess', Math.round(cx), Math.round(cy), layerOf(page), { text: { title, ...(args.subtitle ? { subtitle: str(args.subtitle, 'subtitle', 200) } : {}) }, link: '#page:' + fresh.id }) as Node;
  const change = emptyChange(page.id);
  for (const n of moving) change.nodes[n.id] = { before: n, after: null };
  change.nodes[sub.id] = { before: null, after: sub };
  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const e of page.edges) {
    const a = want.has(e.source?.nodeId as string), b = want.has(e.target?.nodeId as string);
    if (a && b) { change.edges[e.id] = { before: e, after: null }; continue; }
    if (!a && !b) { edges.push(e); continue; }
    // one end inside: it now ends at the sub-process block (one connector per outside block and direction)
    const key = (a ? 'out:' + e.target.nodeId : 'in:' + e.source.nodeId) + ':' + (e.label ?? '');
    if (seen.has(key)) { change.edges[e.id] = { before: e, after: null }; continue; }
    seen.add(key);
    const m = { ...e, waypoints: [], ...(a ? { source: { nodeId: sub.id } } : { target: { nodeId: sub.id } }) } as Edge;
    change.edges[e.id] = { before: e, after: m };
    edges.push(m);
  }
  const nodes = [...page.nodes.filter((n) => !want.has(n.id)), sub];
  const index = doc.pages.indexOf(page) + 1;
  const pages = doc.pages.map((p) => (p.id === page.id ? { ...page, nodes, edges } : p));
  pages.splice(index, 0, target);
  return { doc: { ...doc, pages }, pageId: page.id, targets: [sub.id], focus: { x: cx, y: cy },
    result: { pageId: page.id, subprocessBlock: sub.id, newPageId: fresh.id, newPageName: name, moved: moving.length },
    change: { ...change, also: [{ ...emptyChange(fresh.id), page: { before: null, after: target, index } }] } };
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

interface NodePatch { id: string; title?: string; subtitle?: string | null; type?: string; fill?: string; stroke?: string; status?: 'ok' | 'down'; meter?: number | null; tags?: string[]; data?: Record<string, string>; width?: number; height?: number; icon?: string; link?: string | null; effect?: string; animation?: { preset?: string; duration?: number; delay?: number; easing?: string; loop?: boolean } | null; x?: number; y?: number; dx?: number; dy?: number }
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
  style: { ...n.style, ...(color(p.fill, 'fill') ? { fill: p.fill } : {}), ...(color(p.stroke, 'stroke') ? { stroke: p.stroke } : {}), ...(p.effect !== undefined ? { effect: effectOf(p.effect, `updates[${i}].effect`) } : {}) },
  ...(p.animation !== undefined ? { animation: animationOf(p.animation, `updates[${i}].animation`) } : {}),
  transform: { ...n.transform, ...(p.width !== undefined ? { width: Math.max(10, num(p.width, 'width')) } : {}), ...(p.height !== undefined ? { height: Math.max(10, num(p.height, 'height')) } : {}) },
  ...(p.status !== undefined ? { status: p.status === 'down' ? 'down' : 'ok' } : {}),
  ...(p.meter !== undefined ? { meter: p.meter === null ? null : Math.max(0, Math.min(100, num(p.meter, 'meter'))) } : {}),
  ...(p.icon !== undefined ? { icon: str(p.icon, 'icon', 60) } : {}),
  ...(Array.isArray(p.tags) ? { tags: p.tags.map(String).slice(0, 20) } : {}),
  ...(p.data && typeof p.data === 'object' ? { data: { ...n.data, ...Object.fromEntries(Object.entries(p.data).map(([k, v]) => [String(k).slice(0, 60), String(v).slice(0, 500)])) } } : {})
}), allowType);
/** v1.39.3: a block's looping effect (as Style → Effect in the editor) */
const EFFECTS = ['none', 'float', 'pulse', 'spin', 'sway', 'bounce', 'alert'];
function effectOf(v: unknown, where: string): string {
  const s = str(v, where, 20);
  if (!EFFECTS.includes(s)) throw new ToolError(`${where} must be one of ${EFFECTS.join(', ')}`);
  return s;
}
/** v1.39.3: a block's one-off entrance animation (pulse / bounce); null removes it */
function animationOf(v: unknown, where: string): J | undefined {
  if (v === null) return undefined;
  if (!v || typeof v !== 'object') throw new ToolError(`${where} must be an object or null`);
  const a = v as J;
  const preset = a.preset === 'bounce' ? 'bounce' : a.preset === undefined || a.preset === 'pulse' ? 'pulse' : null;
  if (!preset) throw new ToolError(`${where}.preset must be pulse or bounce`);
  const ms = (x: unknown, d: number, name: string) => (x === undefined ? d : Math.max(0, Math.min(20_000, Math.round(num(x, `${where}.${name}`)))));
  return { preset, duration: Math.max(100, ms(a.duration, 600, 'duration')), delay: ms(a.delay, 0, 'delay'), easing: a.easing === 'linear' ? 'linear' : 'easeInOut', loop: a.loop === true };
}

/** v1.39.3: the page's step-by-step simulation, replaced as a whole (null removes it). Cleaned by the editor's own
 *  reader; what points at a block or connector that is not on the page is refused, so Claude hears about it. */
export function setSimulation(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  let sim: J | undefined;
  if (args.simulation !== null) {
    sim = normalizeSimulation(args.simulation) as J | undefined;
    if (!sim) throw new ToolError('simulation needs at least one step: { steps: [{ title, durationMs, changes?, flows?, focusIds?, … }] }');
    const nodes = new Set(page.nodes.map((n) => n.id)), edges = new Set(page.edges.map((e) => e.id)), bad: string[] = [];
    for (const [si, s] of (sim.steps as J[]).entries()) {
      for (const c of (s.changes as J[] | undefined) ?? []) if (!nodes.has(c.targetId as string) && !edges.has(c.targetId as string)) bad.push(`steps[${si}].changes: ${c.targetId}`);
      for (const f of (s.flows as J[] | undefined) ?? []) for (const id of f.route as string[]) if (!edges.has(id)) bad.push(`steps[${si}].flows route: connector ${id}`);
      for (const id of (s.focusIds as string[] | undefined) ?? []) if (!nodes.has(id) && !edges.has(id)) bad.push(`steps[${si}].focusIds: ${id}`);
    }
    if (bad.length) throw new ToolError(`Not on page "${page.name}": ${bad.slice(0, 12).join('; ')}${bad.length > 12 ? ` (+${bad.length - 12} more)` : ''}. Use the ids get_page gives (flows walk connector ids).`, 'not_found');
  }
  const next = { ...page, simulation: sim } as Page;
  if (!sim) delete (next as J).simulation;
  return { doc: withPage(doc, next), pageId: page.id, targets: [], result: { pageId: page.id, steps: sim ? (sim.steps as J[]).length : 0 },
    change: { ...emptyChange(page.id), page: { before: page, after: next } } };
}

/** v1.39.3: the page's keyframe timeline (shape / connector / spotlight opacity, camera), replaced as a whole */
export function setTimeline(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId);
  let tl: J | undefined;
  if (args.timeline !== null) {
    tl = normalizeTimeline(args.timeline) as J | undefined;
    if (!tl) throw new ToolError('timeline needs { duration (ms), tracks: [...] }');
    const ids = new Set([...page.nodes.map((n) => n.id), ...page.edges.map((e) => e.id)]);
    const bad = (tl.tracks as J[]).filter((t) => t.kind !== 'camera' && !ids.has(t.target as string)).map((t) => String(t.target));
    if (bad.length) throw new ToolError(`Not on page "${page.name}": ${bad.slice(0, 12).join(', ')}`, 'not_found');
  }
  const next = { ...page, timeline: tl } as Page;
  if (!tl) delete (next as J).timeline;
  return { doc: withPage(doc, next), pageId: page.id, targets: [], result: { pageId: page.id, tracks: tl ? (tl.tracks as J[]).length : 0, duration: tl?.duration ?? 0 },
    change: { ...emptyChange(page.id), page: { before: page, after: next } } };
}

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
interface EdgePatch { id: string; label?: string | null; dashed?: boolean; color?: string; flow?: boolean; flowIcon?: string | null; flowColor?: string | null }
export function updateConnectors(doc: Doc, args: J): WriteResult {
  const page = pageOf(doc, args.pageId), patches = new Map(list<EdgePatch>(args.updates, 'updates').map((p) => [String(p.id), p]));
  for (const id of patches.keys()) if (!page.edges.some((e) => e.id === id)) throw new ToolError(`No connector "${id}" on page "${page.name}"`, 'not_found');
  const change = emptyChange(page.id);
  const edges = page.edges.map((e) => {
    const p = patches.get(e.id); if (!p) return e;
    const m: Edge = { ...e, ...(p.label !== undefined ? { label: p.label === null ? undefined : str(p.label, 'label', 200) } : {}),
      style: { ...e.style, ...(p.dashed !== undefined ? { dash: p.dashed ? 'dashed' : 'solid' } : {}), ...(color(p.color, 'color') ? { color: p.color } : {}), ...(p.flow !== undefined ? { flow: !!p.flow } : {}),
        ...(p.flowIcon ? { flowIcon: str(p.flowIcon, 'flowIcon', 80), flow: p.flow ?? true } : {}),
        ...(p.flowColor && color(p.flowColor, 'flowColor') ? { flowColor: p.flowColor } : {}) } };
    if (p.flowColor === null) delete (m.style as { flowColor?: string }).flowColor;
    if (m.label === undefined) delete m.label;
    if (p.flowIcon === null) delete (m.style as { flowIcon?: string }).flowIcon;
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
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const all: [string, string][] = [];
  for (const e of page.edges) { const a = e.source?.nodeId as string, b = e.target?.nodeId as string; if (ids.has(a) && ids.has(b) && a !== b) all.push([a, b]); }
  // v1.39.3: cycles ("missing documents → ask again → resubmit") no longer pile up in layer 0 — a depth-first walk
  // from the starts marks the connectors that go back; the layout runs on the rest (back connectors still draw)
  const succ = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const indeg0 = new Map<string, number>(nodes.map((n) => [n.id, 0]));
  for (const [a, b] of all) { succ.get(a)!.push(b); indeg0.set(b, indeg0.get(b)! + 1); }
  const state = new Map<string, 1 | 2>(), back = new Set<string>();
  const walk = (root: string) => {
    const stack: [string, number][] = [[root, 0]]; state.set(root, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], next = succ.get(top[0])![top[1]++];
      if (next === undefined) { state.set(top[0], 2); stack.pop(); continue; }
      const s = state.get(next);
      if (s === 1) back.add(top[0] + '>' + next);
      else if (!s) { state.set(next, 1); stack.push([next, 0]); }
    }
  };
  for (const n of nodes) if (!indeg0.get(n.id) && !state.has(n.id)) walk(n.id);
  for (const n of nodes) if (!state.has(n.id)) walk(n.id);
  const out = new Map<string, string[]>(nodes.map((n) => [n.id, []])), ins = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const [a, b] of all) if (!back.has(a + '>' + b)) { out.get(a)!.push(b); ins.get(b)!.push(a); }
  // layers: longest path from the starts
  const layer = new Map<string, number>(), deg = new Map(nodes.map((n) => [n.id, ins.get(n.id)!.length]));
  const queue = nodes.filter((n) => !deg.get(n.id)).map((n) => n.id);
  for (const id of queue) layer.set(id, 0);
  while (queue.length) { const id = queue.shift()!; for (const t of out.get(id)!) { layer.set(t, Math.max(layer.get(t) ?? 0, layer.get(id)! + 1)); deg.set(t, deg.get(t)! - 1); if (!deg.get(t)) queue.push(t); } }
  for (const n of nodes) if (!layer.has(n.id)) layer.set(n.id, 0);
  const layers: string[][] = [];
  for (const n of nodes) (layers[layer.get(n.id)!] ??= []).push(n.id);
  for (let li = 0; li < layers.length; li++) layers[li] ??= [];
  // order inside a layer: barycentre sweeps, down (by predecessors) and up (by successors)
  const pos = new Map<string, number>(); layers.forEach((l) => l.forEach((id, i) => pos.set(id, i)));
  const bary = (id: string, by: Map<string, string[]>) => { const p = by.get(id)!; return p.length ? p.reduce((s, x) => s + pos.get(x)!, 0) / p.length : pos.get(id)!; };
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0;
    for (let k = 1; k < layers.length; k++) {
      const li = down ? k : layers.length - 1 - k;
      layers[li].sort((a, b) => bary(a, down ? ins : out) - bary(b, down ? ins : out) || order.get(a)! - order.get(b)!);
      layers[li].forEach((id, i) => pos.set(id, i));
    }
  }
  const maxW = Math.max(...nodes.map((n) => n.transform.width)), maxH = Math.max(...nodes.map((n) => n.transform.height));
  const gapMain = (dir === 'LR' ? maxW : maxH) + 110, gapCross = (dir === 'LR' ? maxH : maxW) + 70;
  const x0 = Math.min(...nodes.map((n) => n.transform.x)), y0 = Math.min(...nodes.map((n) => n.transform.y));
  // cross position: a block lines up with its predecessors (the main flow runs straight), then blocks of a layer
  // are pushed apart to keep the gap, and the layer is shifted back so it stays balanced around what it wanted
  const cross = new Map<string, number>();
  layers.forEach((l, li) => {
    const want = l.map((id, i) => {
      const p = ins.get(id)!.filter((x) => cross.has(x));
      return li && p.length ? p.reduce((s, x) => s + cross.get(x)!, 0) / p.length : (i - (l.length - 1) / 2) * gapCross;
    });
    const c = [...want];
    for (let i = 1; i < c.length; i++) c[i] = Math.max(c[i], c[i - 1] + gapCross);
    const shift = c.length ? want.reduce((s, w, i) => s + (w - c[i]), 0) / c.length : 0;
    l.forEach((id, i) => cross.set(id, c[i] + shift));
  });
  const lo = Math.min(...cross.values());
  const target = new Map<string, { x: number; y: number }>();
  layers.forEach((l, li) => l.forEach((id) => {
    const k = cross.get(id)! - lo;
    target.set(id, dir === 'LR' ? { x: x0 + maxW / 2 + li * gapMain, y: y0 + maxH / 2 + k } : { x: x0 + maxW / 2 + k, y: y0 + maxH / 2 + li * gapMain });
  }));  const change = emptyChange(page.id);
  const moved = page.nodes.map((n) => {
    const t = target.get(n.id); if (!t) return n;
    const m = { ...n, transform: { ...n.transform, x: Math.round(t.x - n.transform.width / 2), y: Math.round(t.y - n.transform.height / 2) } };
    if (m.transform.x !== n.transform.x || m.transform.y !== n.transform.y) change.nodes[n.id] = { before: n, after: m };
    return m;
  });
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
  // v1.39.3: one call can change several things (extract_subprocess): redo in order, undo in reverse
  const parts = [{ ...change, also: undefined }, ...(change.also ?? [])];
  if (to === 'before') parts.reverse();
  const restored: string[] = [], skipped: string[] = [];
  for (const part of parts) { const r = applyOne(doc, part, to); doc = r.doc; restored.push(...r.restored); skipped.push(...r.skipped); }
  return { doc, restored, skipped };
}
/** the page's own fields: everything but its content */
const pageFields = (p: J | null) => { if (!p) return null; const { nodes: _n, edges: _e, ...rest } = p as Page; void _n; void _e; return rest; };
function applyOne(doc: Doc, change: Change, to: 'before' | 'after'): { doc: Doc; restored: string[]; skipped: string[] } {
  const from = to === 'before' ? 'after' : 'before';
  const restored: string[] = [], skipped: string[] = [];
  if (change.meta) {
    const want = change.meta[to], was = change.meta[from];
    if (Object.keys(was).some((k) => !same(doc[k] ?? '', was[k]))) return { doc, restored, skipped: ['project'] };
    doc = { ...doc, ...want };
    restored.push('project');
  }
  if (change.page) {
    const cur = doc.pages.find((p) => p.id === change.pageId) ?? null;
    const want = change.page[to] as Page | null;
    if (!want) {
      // removing a page (undo an add, redo a delete): only while it is still as it was made or as it ended
      if (!cur) return { doc, restored, skipped };
      if (cur.nodes.length && !same(cur, change.page[from])) return { doc, restored, skipped: [change.pageId] };
      if (doc.pages.length < 2) return { doc, restored, skipped: [change.pageId] };
      return { doc: { ...doc, pages: doc.pages.filter((p) => p.id !== change.pageId) }, restored: [...restored, change.pageId], skipped };
    }
    if (!cur) {
      // putting a page back: where it stood
      const pages = [...doc.pages], at = typeof change.page.index === 'number' ? Math.min(Math.max(0, change.page.index), pages.length) : pages.length;
      pages.splice(at, 0, want);
      return { doc: { ...doc, pages }, restored: [...restored, change.pageId], skipped };
    }
    // the page's own fields (rename): only when nobody renamed it since; its content is not touched
    if (!same(pageFields(cur), pageFields(change.page[from] as J))) return { doc, restored, skipped: [change.pageId] };
    // (the wanted side's fields exactly — one it lacks, like a simulation just added, goes — with today's content)
    return { doc: withPage(doc, { ...pageFields(want), nodes: cur.nodes, edges: cur.edges } as Page), restored: [...restored, change.pageId], skipped };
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
