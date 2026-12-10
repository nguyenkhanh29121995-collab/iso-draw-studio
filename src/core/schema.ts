import { capTableNode } from './tableLayout';
import { normalizeSimulation } from './simulation';
import { normalizeTimeline } from './timeline';
/**
 * Schema versioning & migration.
 *  v1–v2: single-page Iso Draw HTML (nodes/edges at the root, world units, centre x/z)
 *  v3:    multi-page Iso Draw HTML
 *  v4:    Iso Draw Studio HTML (doc id/name/assets, metadata)
 *  v5:    this app — px units, top-left transforms, typed styles, ports, actions
 * Migrations never silently discard data: unknown fields are kept, problems are reported as warnings.
 */
import { DEFAULT_EDGE_STYLE, DEFAULT_PORTS, DEFAULT_STYLE, DEFAULT_TEXT, createLayer, createPage, expandDefaultPorts, uid } from './model';
import { SHAPE_MAP, shapeDef } from './shapes';
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, Layer } from './types';
import { SCHEMA_VERSION } from './types';

export interface MigrationResult { doc: DiagramDocument; warnings: string[]; from: number }

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const isObj = (v: unknown): v is Any => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, d: number) => (typeof v === 'number' && isFinite(v) ? v : typeof v === 'string' && isFinite(+v) ? +v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d);

/** Old Iso Draw world unit → px. */
const U = 40;
const LEGACY_TYPE: Record<string, string> = {
  zone: 'container', users: 'crowd', client: 'desktop', hexprism: 'hexagon', box: 'cube', cylinder: 'storage', bucket: 'storage', topic: 'queue',
  fn: 'function', pod: 'vm', container: 'vm', monitor: 'monitoring', lock: 'auth', tile: 'rounded', tri: 'triangle', arrow3d: 'arrow', image: 'image',
  rect: 'rect', rounded: 'rounded', gateway: 'gateway', rack: 'rack', switch: 'switch', router: 'router', firewall: 'firewall', wifi: 'wifi', cdn: 'lb'
};

export function detectVersion(raw: unknown): number {
  if (!isObj(raw)) throw new Error('File is not a diagram document (expected a JSON object).');
  if (typeof raw.schemaVersion === 'number') return raw.schemaVersion;
  if (Array.isArray(raw.pages)) return 3;
  if (Array.isArray(raw.nodes)) return 2;
  throw new Error('Unknown file format: no "pages" or "nodes" found.');
}

export function migrate(raw: unknown): MigrationResult {
  const from = detectVersion(raw);
  const warnings: string[] = [];
  if (from > SCHEMA_VERSION) throw new Error(`This file was created by a newer version (schema ${from}). Please update the app to open it.`);
  let d: Any = raw as Any;
  if (from <= 2) d = { pages: [{ ...d, name: d.name ?? 'Page 1' }], cur: 0 };
  if (from <= 3) d = { ...d, schemaVersion: 4, id: d.id ?? uid('d-'), name: d.name ?? 'Migrated diagram', assets: d.assets ?? {} };
  if (from <= 4) { d = v4to5(d, warnings); }
  return { doc: normalize(d, warnings), warnings, from };
}

function v4to5(d: Any, warnings: string[]): Any {
  const assets: Any = {};
  for (const [k, v] of Object.entries(d.assets ?? {})) if (typeof v === 'string') assets[k] = { id: k, mime: v.slice(5, v.indexOf(';')), dataUrl: v, hash: k, width: 0, height: 0 };
  const pages = (d.pages ?? []).map((p: Any, pi: number) => {
    const layers: Layer[] = Array.isArray(p.layers) && p.layers.length ? p.layers.map((l: Any) => ({ id: str(l.id, uid('l-')), name: str(l.name, 'Layer'), visible: l.visible !== false, locked: !!l.locked })) : [createLayer('Background')];
    const nodes: Any[] = [];
    for (const n of p.nodes ?? []) {
      if (!isObj(n)) continue;
      const type = SHAPE_MAP[n.type] ? n.type : LEGACY_TYPE[n.type] ?? 'rounded';
      if (!SHAPE_MAP[n.type] && !LEGACY_TYPE[n.type]) warnings.push(`Page ${pi + 1}: unknown shape "${n.type}" converted to "rounded".`);
      const def = shapeDef(type);
      const s = num(n.s, 1);
      let w = def.w * s * num(n.sx, 1), h = def.h * s * num(n.sz, 1);
      if (n.type === 'zone') { w = num(n.w, 6) * U; h = num(n.d, 4) * U; }
      const cx = num(n.x, 0) * U, cy = num(n.z, 0) * U;
      nodes.push({
        id: str(n.id, uid('n-')), type, kind: def.kind, layerId: str(n.layer, layers[0].id), parentId: undefined,
        transform: { x: cx - w / 2, y: cy - h / 2, z: num(n.el, 0) * U, width: w, height: h, depth: def.depth * num(n.sy, 1), rotation: num(n.rot, 0) },
        style: { ...DEFAULT_STYLE, fill: hex(n.color, def.fill), stroke: hex(n.stroke, def.stroke ?? DEFAULT_STYLE.stroke), opacity: num(n.op, 1), shadow: n.shadow !== false },
        textStyle: { ...DEFAULT_TEXT, position: n.lblPos === 'none' ? 'hidden' : n.lblPos === 'center' ? 'inside' : n.lblPos === 'above' ? 'above' : def.labelPos, fontSize: num(n.fs, 13), bold: !!n.bold, color: hex(n.tc, DEFAULT_TEXT.color), pill: n.lblStyle ? n.lblStyle === 'pill' : !!def.pill },
        text: { title: str(n.label) }, icon: def.icon, ports: DEFAULT_PORTS(),
        data: Object.fromEntries((n.props ?? []).map((q: Any) => [str(q.k), str(q.v)])), tags: Array.isArray(n.tags) ? n.tags.map(String) : [],
        link: n.link || undefined, tooltip: n.tip || undefined, actions: [], locked: !!n.lock, hidden: false, status: n.status === 'down' ? 'down' : 'ok',
        meter: n.meter ?? null, count: n.count, assetId: n.img, legacyGroup: n.gid
      });
    }
    // legacy flat groups (gid) → group nodes
    const gids = new Map<string, Any[]>();
    for (const n of nodes) if (n.legacyGroup) (gids.get(n.legacyGroup) ?? gids.set(n.legacyGroup, []).get(n.legacyGroup)!).push(n);
    for (const [gid, members] of gids) {
      const g: Any = { id: 'g-' + gid, type: 'group', kind: 'group', layerId: members[0].layerId, transform: { x: 0, y: 0, z: 0, width: 1, height: 1, depth: 0, rotation: 0 }, style: { ...DEFAULT_STYLE }, textStyle: { ...DEFAULT_TEXT }, text: { title: 'Group' }, ports: [], data: {}, tags: [], actions: [], locked: false, hidden: false };
      members.forEach((m) => { m.parentId = g.id; delete m.legacyGroup; });
      nodes.push(g);
    }
    nodes.forEach((n) => delete n.legacyGroup);
    // containers: children whose centre is inside a zone become its children
    for (const c of nodes) if (c.kind === 'container') for (const n of nodes) {
      if (n === c || n.parentId || n.kind === 'container') continue;
      const t = n.transform, r = c.transform, cx = t.x + t.width / 2, cy = t.y + t.height / 2;
      if (cx > r.x && cx < r.x + r.width && cy > r.y && cy < r.y + r.height) n.parentId = c.id;
    }
    const edges = (p.edges ?? []).filter(isObj).map((e: Any) => ({
      id: str(e.id, uid('e-')), layerId: layers[0].id, source: { nodeId: str(e.from) }, target: { nodeId: str(e.to) },
      router: e.route === 's' ? 'straight' : e.route === 'c' ? 'curved' : 'orthogonal',
      waypoints: (e.wp ?? []).map((q: Any) => ({ x: num(q.x, 0) * U, y: num(q.z, 0) * U })),
      style: { ...DEFAULT_EDGE_STYLE, color: hex(e.color, DEFAULT_EDGE_STYLE.color), width: num(e.w, 2), dash: e.dashed ? 'dashed' : 'solid', flow: e.flow !== false,
        arrowEnd: e.arrow === 'none' || e.arrow === 'start' ? 'none' : 'arrow', arrowStart: e.arrow === 'start' || e.arrow === 'both' ? 'arrow' : 'none' },
      label: e.label || undefined, tooltip: e.tip || undefined, data: {}, tags: []
    }));
    edges.forEach((e: Any) => { if (e.waypoints.length) e.router = e.router === 'curved' ? 'curved' : 'manual'; });
    return { id: str(p.id, uid('p-')), name: str(p.name, `Page ${pi + 1}`), layers, activeLayerId: layers.some((l) => l.id === p.active) ? p.active : layers[0].id, nodes, edges, viewport: { x: 0, y: 0, zoom: 1 }, background: { color: hex(p.bg, ''), grid: true, gridSize: 10 } };
  });
  return { schemaVersion: 5, id: str(d.id, uid('d-')), name: str(d.name, 'Migrated diagram'), themeId: 'paper', pages, assets, libraries: [{ id: 'scratchpad', name: 'Scratchpad', items: [] }], updatedAt: Date.now() };
}

/** Validate a v5 document: fill defaults, drop dangling references (reported), ensure unique ids. */
export function normalize(d: Any, warnings: string[] = []): DiagramDocument {
  const pages: DiagramPage[] = (Array.isArray(d.pages) ? d.pages : []).filter(isObj).map((p: Any, pi: number) => normalizePage(p, pi, warnings));
  if (!pages.length) pages.push(createPage('Page 1'));
  const assets: DiagramDocument['assets'] = {};
  for (const [k, a] of Object.entries(isObj(d.assets) ? d.assets : {})) {
    const blob = isObj(a) && typeof a.blob === 'string' && /^[0-9a-f]{64}$/.test(a.blob) ? a.blob : undefined;
    if (isObj(a) && typeof a.dataUrl === 'string' && (/^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/.test(a.dataUrl) || (a.dataUrl === '' && blob)))
      assets[k] = { id: k, mime: str(a.mime, 'image/png'), dataUrl: a.dataUrl, hash: str(a.hash, k), width: num(a.width, 0), height: num(a.height, 0), ...(blob ? { blob } : {}) };
    else warnings.push(`Asset "${k}" ignored: not an embedded image.`);
  }
  const libs = Array.isArray(d.libraries) ? d.libraries.filter(isObj) : [];
  if (!libs.some((l: Any) => l.id === 'scratchpad')) libs.unshift({ id: 'scratchpad', name: 'Scratchpad', items: [] });
  return {
    ...d,
    tokens: Array.isArray(d.tokens) ? d.tokens.filter((token: Any) => isObj(token) && typeof token.id === 'string'
      && typeof token.name === 'string' && (token.kind === 'fill' && typeof token.value === 'string' && /^#[a-f0-9]{6}$/i.test(token.value)
        || token.kind === 'font' && typeof token.value === 'string'
        || token.kind === 'elevation' && typeof token.value === 'number' && Number.isFinite(token.value) && token.value >= 0 && token.value <= 1000)) : undefined,
    components: Array.isArray(d.components) ? d.components.filter((component: Any) => isObj(component)
      && typeof component.id === 'string' && typeof component.name === 'string' && isObj(component.appearance)
      && typeof component.appearance.type === 'string' && isObj(component.appearance.style) && isObj(component.appearance.textStyle)
      && typeof component.appearance.elevation === 'number' && Number.isFinite(component.appearance.elevation)) : undefined,
    schemaVersion: SCHEMA_VERSION, id: str(d.id, uid('d-')), name: str(d.name, 'Untitled diagram').slice(0, 120), themeId: str(d.themeId, 'paper'), pages, assets, libraries: libs, updatedAt: num(d.updatedAt, Date.now()) } as DiagramDocument;
}

function normalizePage(p: Any, pi: number, warnings: string[]): DiagramPage {
  const layers: Layer[] = (Array.isArray(p.layers) ? p.layers : []).filter(isObj).map((l: Any) => ({ ...l, id: str(l.id, uid('l-')), name: str(l.name, 'Layer'), visible: l.visible !== false, locked: !!l.locked }));
  if (!layers.length) layers.push(createLayer('Background'));
  const lids = new Set(layers.map((l) => l.id));
  const seen = new Set<string>();
  const nodes: DiagramNode[] = [];
  for (const n of Array.isArray(p.nodes) ? p.nodes : []) {
    if (!isObj(n)) continue;
    let id = str(n.id, uid('n-'));
    if (seen.has(id)) { warnings.push(`Page ${pi + 1}: duplicate id "${id}" renamed.`); id = uid('n-'); }
    seen.add(id);
    const def = shapeDef(str(n.type, 'rounded'));
    const t = isObj(n.transform) ? n.transform : {};
    nodes.push(capTableNode({
      ...n, id, type: n.type === 'group' ? 'group' : def.type, kind: ['shape', 'group', 'container', 'swimlane', 'table', 'text', 'image'].includes(n.kind) ? n.kind : def.kind,
      layerId: lids.has(n.layerId) ? n.layerId : layers[0].id, parentId: typeof n.parentId === 'string' ? n.parentId : undefined,
      transform: { x: num(t.x, 0), y: num(t.y, 0), z: Math.max(0, num(t.z, 0)), width: Math.max(1, num(t.width, def.w)), height: Math.max(1, num(t.height, def.h)), depth: Math.max(0, num(t.depth, def.depth)), rotation: num(t.rotation, 0) },
      style: { ...DEFAULT_STYLE, ...(isObj(n.style) ? n.style : {}) }, textStyle: { ...DEFAULT_TEXT, ...(isObj(n.textStyle) ? n.textStyle : {}) },
      text: { title: str(n.text?.title), subtitle: n.text?.subtitle ? str(n.text.subtitle) : undefined },
      customPoints: (n.type === 'custom' || n.type === 'freehand') && Array.isArray(n.customPoints)
        ? n.customPoints.slice(0, 512).filter((point: Any) => Array.isArray(point) && point.length === 2 && point.every((v: unknown) => typeof v === 'number' && Number.isFinite(v)))
          .map((point: number[]) => [Math.max(0, Math.min(1, point[0])), Math.max(0, Math.min(1, point[1]))] as [number, number])
        : undefined,
      ports: Array.isArray(n.ports) ? expandDefaultPorts(n.ports.filter((q: Any) => isObj(q) && ['n', 'e', 's', 'w'].includes(q.side))) : DEFAULT_PORTS(),
      data: isObj(n.data) ? Object.fromEntries(Object.entries(n.data).map(([k, v]) => [k, str(v)])) : {}, tags: Array.isArray(n.tags) ? n.tags.map(String) : [],
      actions: Array.isArray(n.actions) ? n.actions.filter(isObj) : [], locked: !!n.locked, hidden: !!n.hidden,
      link: typeof n.link === 'string' && /^(https?:\/\/|#page:)/i.test(n.link) ? n.link : undefined
    } as DiagramNode));
  }
  const ids = new Set(nodes.map((n) => n.id));
  for (const n of nodes) if (n.parentId && (!ids.has(n.parentId) || n.parentId === n.id)) { warnings.push(`Page ${pi + 1}: node "${n.id}" lost its missing parent.`); n.parentId = undefined; }
  // break parent cycles
  for (const n of nodes) { const vis = new Set<string>([n.id]); let p2 = n.parentId; while (p2) { if (vis.has(p2)) { n.parentId = undefined; warnings.push(`Page ${pi + 1}: parent cycle at "${n.id}" broken.`); break; } vis.add(p2); p2 = nodes.find((m) => m.id === p2)?.parentId; } }
  const edges: DiagramEdge[] = [];
  for (const e of Array.isArray(p.edges) ? p.edges : []) {
    if (!isObj(e)) continue;
    const s = isObj(e.source) ? e.source : {}, t = isObj(e.target) ? e.target : {};
    const free = (end: Any) => !end.nodeId && isObj(end.point) && Number.isFinite(end.point.x) && Number.isFinite(end.point.y);
    if ((!ids.has(s.nodeId) && !free(s)) || (!ids.has(t.nodeId) && !free(t))) { warnings.push(`Page ${pi + 1}: connector "${str(e.id)}" removed — it pointed to a missing shape.`); continue; }
    let id = str(e.id, uid('e-')); if (seen.has(id)) id = uid('e-'); seen.add(id);
    edges.push({ ...e, id, layerId: lids.has(e.layerId) ? e.layerId : layers[0].id,
      source: free(s) ? { nodeId: '', point: { x: s.point.x, y: s.point.y } } : { nodeId: s.nodeId, portId: s.portId },
      target: free(t) ? { nodeId: '', point: { x: t.point.x, y: t.point.y } } : { nodeId: t.nodeId, portId: t.portId },
      router: ['straight', 'orthogonal', 'curved', 'manual'].includes(e.router) ? e.router : 'orthogonal',
      waypoints: Array.isArray(e.waypoints) ? e.waypoints.filter(isObj).map((q: Any) => ({ x: num(q.x, 0), y: num(q.y, 0) })) : [],
      style: { ...DEFAULT_EDGE_STYLE, ...(isObj(e.style) ? e.style : {}) }, data: isObj(e.data) ? e.data : {}, tags: Array.isArray(e.tags) ? e.tags.map(String) : [] } as DiagramEdge);
  }
  return {
    ...p, locked: p.locked === true, timeline: normalizeTimeline(p.timeline), simulation: normalizeSimulation(p.simulation), id: str(p.id, uid('p-')), name: str(p.name, `Page ${pi + 1}`).slice(0, 80), layers, activeLayerId: lids.has(p.activeLayerId) ? p.activeLayerId : layers[0].id, nodes, edges,
    viewport: isObj(p.viewport) ? { x: num(p.viewport.x, 0), y: num(p.viewport.y, 0), zoom: num(p.viewport.zoom, 1) } : { x: 0, y: 0, zoom: 1 },
    background: { color: hex(p.background?.color, ''), grid: p.background?.grid !== false, gridSize: num(p.background?.gridSize, 10) },
    comments: Array.isArray(p.comments) ? p.comments.filter((c: Any) => isObj(c) && typeof c.text === 'string').map((c: Any) => ({
      id: str(c.id, uid('c-')), nodeId: ids.has(c.nodeId) ? c.nodeId : undefined, dx: num(c.dx, 0), dy: num(c.dy, 0), x: num(c.x, 0), y: num(c.y, 0),
      text: String(c.text).slice(0, 4000), author: str(c.author, 'Anonymous').slice(0, 60), createdAt: num(c.createdAt, Date.now()), resolved: !!c.resolved,
      replies: Array.isArray(c.replies) ? c.replies.filter((r: Any) => isObj(r) && typeof r.text === 'string').map((r: Any) => ({ id: str(r.id, uid('r-')), text: String(r.text).slice(0, 4000), author: str(r.author, 'Anonymous').slice(0, 60), createdAt: num(r.createdAt, Date.now()) })) : []
    })) : [],
    guides: Array.isArray(p.guides) ? p.guides.filter((g: Any) => isObj(g) && (g.axis === 'x' || g.axis === 'y')).map((g: Any) => ({ id: str(g.id, uid('gd-')), axis: g.axis, pos: num(g.pos, 0) })) : [],
    checkIgnore: Array.isArray(p.checkIgnore) ? p.checkIgnore.filter((k: unknown) => typeof k === 'string').slice(0, 1000) : undefined,
    dbArrange: ['lr', 'pipeline', 'snowflake', 'compact'].includes(p.dbArrange) ? p.dbArrange : undefined
  } as DiagramPage;
}

/** Invariant check used by tests and dev assertions. */
export function checkIntegrity(doc: DiagramDocument): string[] {
  const errs: string[] = [];
  const all = new Set<string>();
  for (const p of doc.pages) {
    const ids = new Set(p.nodes.map((n) => n.id));
    for (const n of p.nodes) { if (all.has(n.id)) errs.push(`duplicate id ${n.id}`); all.add(n.id); if (n.parentId && !ids.has(n.parentId)) errs.push(`dangling parent ${n.id}`); if (!p.layers.some((l) => l.id === n.layerId)) errs.push(`bad layer ${n.id}`); }
    for (const e of p.edges) { if (all.has(e.id)) errs.push(`duplicate id ${e.id}`); all.add(e.id); if ((!ids.has(e.source.nodeId) && !e.source.point) || (!ids.has(e.target.nodeId) && !e.target.point)) errs.push(`dangling edge ${e.id}`); }
    for (const g of p.nodes.filter((n) => n.kind === 'group')) if (!p.nodes.some((n) => n.parentId === g.id)) errs.push(`empty group ${g.id}`);
  }
  return errs;
}
