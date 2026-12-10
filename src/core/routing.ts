/**
 * Connector routing (pure, worker-safe).
 *  - straight: floating endpoints on the shape perimeter
 *  - orthogonal: A* on an orthogonal visibility grid that avoids obstacle shapes, bend penalty
 *  - curved: cubic Bézier following port directions (Catmull-Rom through waypoints)
 *  - manual: polyline through user waypoints
 * Edges reference node id + optional port id; floating ends pick the best side automatically.
 */
import { ancestorsOf, boundsOf, isNodeVisible, portPosition } from './model';
import { columnPortOffset, isColumnPort } from './tableLayout';
import { SpatialIndex } from './spatial';
import type { DiagramEdge, DiagramNode, DiagramPage, Rect, Side, Vec2 } from './types';

export interface Anchor { p: Vec2; dir: Vec2; side: Side }
const DIR: Record<Side, Vec2> = { n: { x: 0, y: -1 }, s: { x: 0, y: 1 }, e: { x: 1, y: 0 }, w: { x: -1, y: 0 } };
const center = (r: Rect): Vec2 => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** A virtual port encodes a relative perimeter position, so it survives moving,
 * rotating, resizing, JSON round trips and collaboration without modifying the shape. */
export function parsePerimeterPort(id?: string): { side: Side; offset: number } | undefined {
  const match = /^@([nesw]):(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(id ?? '');
  return match ? { side: match[1] as Side, offset: Number(match[2]) } : undefined;
}

export function perimeterPort(n: DiagramNode, point: Vec2): string {
  const r = n.transform, c = center(r), a = r.rotation * Math.PI / 180;
  const x = (point.x - c.x) * Math.cos(a) + (point.y - c.y) * Math.sin(a);
  const y = -(point.x - c.x) * Math.sin(a) + (point.y - c.y) * Math.cos(a);
  const w = Math.max(1, r.width), h = Math.max(1, r.height);
  const candidates: { side: Side; distance: number; offset: number }[] = [
    { side: 'n', distance: Math.hypot(x - Math.max(-w / 2, Math.min(w / 2, x)), y + h / 2), offset: x / w + .5 },
    { side: 's', distance: Math.hypot(x - Math.max(-w / 2, Math.min(w / 2, x)), y - h / 2), offset: x / w + .5 },
    { side: 'w', distance: Math.hypot(x + w / 2, y - Math.max(-h / 2, Math.min(h / 2, y))), offset: y / h + .5 },
    { side: 'e', distance: Math.hypot(x - w / 2, y - Math.max(-h / 2, Math.min(h / 2, y))), offset: y / h + .5 }
  ];
  candidates.sort((a, b) => a.distance - b.distance);
  const best = candidates[0];
  return `@${best.side}:${Math.max(0, Math.min(1, Math.round(best.offset * 10000) / 10000))}`;
}

/** A table-row port: the row's height on the side facing `toward` (left or right). Tables stacked
 *  one above the other both use their right side, so the line does not cut through either. */
export function columnPort(n: DiagramNode, portId: string | undefined, toward: Vec2): { side: Side; offset: number } | undefined {
  if (!isColumnPort(portId)) return undefined;
  const offset = columnPortOffset(n, portId!);
  if (offset === undefined) return undefined;
  const r = n.transform, a = r.rotation * Math.PI / 180;
  const dx = toward.x - (r.x + r.width / 2), dy = toward.y - (r.y + r.height / 2);
  const lx = dx * Math.cos(a) + dy * Math.sin(a);
  return { side: lx >= -r.width * .75 ? 'e' : 'w', offset };
}

/** Side of `r` that faces point `q`, normalised by the rectangle's aspect. */
export function facingSide(r: Rect, q: Vec2): Side {
  const c = center(r), dx = (q.x - c.x) / Math.max(1, r.width), dy = (q.y - c.y) / Math.max(1, r.height);
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'e' : 'w') : dy >= 0 ? 's' : 'n';
}

/** Anchor point for an edge end. Uses the explicit port if present, else the facing side's midpoint. */
export function anchorFor(n: DiagramNode, toward: Vec2, portId?: string, floating = false): Anchor {
  const r = n.transform, c = center(r);
  const angle = r.rotation * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = toward.x - c.x, dy = toward.y - c.y;
  const local = { x: dx * cos + dy * sin, y: dy * cos - dx * sin };
  const port = portId ? n.ports.find((p) => p.id === portId) ?? parsePerimeterPort(portId) ?? columnPort(n, portId, toward) : undefined;
  const side = port?.side ?? facingSide(r, { x: c.x + local.x, y: c.y + local.y });
  const normal = DIR[side];
  const direction = { x: normal.x * cos - normal.y * sin, y: normal.x * sin + normal.y * cos };
  if (floating && !port && (local.x || local.y)) {
    const factor = Math.min(local.x ? r.width / (2 * Math.abs(local.x)) : Infinity, local.y ? r.height / (2 * Math.abs(local.y)) : Infinity);
    return { p: { x: c.x + dx * factor, y: c.y + dy * factor }, dir: direction, side };
  }
  return { p: portPosition(n, side, port?.offset), dir: direction, side };
}

const add = (a: Vec2, b: Vec2, k = 1): Vec2 => ({ x: a.x + b.x * k, y: a.y + b.y * k });

function inside(p: Vec2, r: Rect) { return p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height; }
function segHits(a: Vec2, b: Vec2, r: Rect) {
  if (a.y === b.y) return a.y > r.y && a.y < r.y + r.height && Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width;
  return a.x > r.x && a.x < r.x + r.width && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height;
}

export function simplify(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 0.01 && Math.abs(q.y - p.y) < 0.01) continue;
    out.push({ ...p });
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3);
      const col = (Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01);
      if (col) out.splice(out.length - 2, 1); else break;
    }
  }
  return out;
}

/* Scratch buffers reused across searches (grown on demand). A generation stamp marks
 * which cells were touched by the current search, so nothing has to be cleared. */
let SG = new Float64Array(0), SPREV = new Int32Array(0), SSTAMP = new Int32Array(0), gen = 0;
let HF = new Float64Array(0), HI = new Int32Array(0);
function ensureScratch(n: number) {
  if (SG.length < n) { const m = Math.max(n, SG.length * 2, 1024); SG = new Float64Array(m); SPREV = new Int32Array(m); SSTAMP = new Int32Array(m); gen = 0; }
}
function ensureHeap(n: number) {
  if (HF.length < n) { const m = Math.max(n, HF.length * 2, 1024); const f = new Float64Array(m), k = new Int32Array(m); f.set(HF); k.set(HI); HF = f; HI = k; }
}
/** first index with arr[idx] > v (arr sorted ascending) */
function upper(arr: number[], v: number) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m + 1; else hi = m; } return lo; }
/** first index with arr[idx] >= v */
function lower(arr: number[], v: number) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo; }

/** Orthogonal A* between two anchors avoiding obstacles (already inflated by `margin`).
 *  The grid's blocked cells and blocked steps are precomputed once per search (instead of
 *  testing every obstacle for every neighbour), and the open set lives in typed arrays. */
export function orthogonalRoute(a: Anchor, b: Anchor, obstacles: Rect[], margin = 16, bendPenalty = 24): Vec2[] {
  const s = add(a.p, a.dir, margin), t = add(b.p, b.dir, margin);
  const obs = obstacles.map((r) => ({ x: r.x - margin + 1, y: r.y - margin + 1, width: r.width + 2 * margin - 2, height: r.height + 2 * margin - 2 }));
  const xsSet = new Set([s.x, t.x, (s.x + t.x) / 2]), ysSet = new Set([s.y, t.y, (s.y + t.y) / 2]);
  for (const r of obstacles) { xsSet.add(r.x - margin); xsSet.add(r.x + r.width + margin); ysSet.add(r.y - margin); ysSet.add(r.y + r.height + margin); }
  const xs = [...xsSet].sort((p, q) => p - q), ys = [...ysSet].sort((p, q) => p - q);
  const W = xs.length, H = ys.length, N = W * H;
  if (N > 40000) return fallbackRoute(a, b, margin);
  // blocked[c]: grid point strictly inside an obstacle; hBlock[c]: step (i,j)→(i+1,j) crosses one; vBlock[c]: (i,j)→(i,j+1)
  const blocked = new Uint8Array(N), hBlock = new Uint8Array(N), vBlock = new Uint8Array(N);
  for (const r of obs) {
    const x0 = r.x, x1 = r.x + r.width, y0 = r.y, y1 = r.y + r.height;
    const iIn0 = upper(xs, x0), iIn1 = lower(xs, x1); // xs[i] strictly inside (x0, x1)
    const jIn0 = upper(ys, y0), jIn1 = lower(ys, y1);
    for (let i = iIn0; i < iIn1; i++) for (let j = jIn0; j < jIn1; j++) blocked[i * H + j] = 1;
    // horizontal step at row j (y strictly inside) between xs[i], xs[i+1]: blocked if xs[i+1] > x0 && xs[i] < x1
    const iS0 = Math.max(0, upper(xs, x0) - 1), iS1 = Math.min(W - 1, lower(xs, x1));
    for (let j = jIn0; j < jIn1; j++) for (let i = iS0; i < iS1; i++) hBlock[i * H + j] = 1;
    const jS0 = Math.max(0, upper(ys, y0) - 1), jS1 = Math.min(H - 1, lower(ys, y1));
    for (let i = iIn0; i < iIn1; i++) for (let j = jS0; j < jS1; j++) vBlock[i * H + j] = 1;
  }
  const si = xs.indexOf(s.x), sj = ys.indexOf(s.y), ti = xs.indexOf(t.x), tj = ys.indexOf(t.y);
  const target = ti * H + tj;
  ensureScratch(N * 2);
  if (++gen > 2e9) { SSTAMP.fill(0); gen = 1; }
  const G = gen;
  // binary heap of (f, key) — same ordering rules as before so routes are identical
  let hn = 0;
  const push = (f: number, k: number) => {
    ensureHeap(hn + 1);
    let c = hn++; HF[c] = f; HI[c] = k;
    while (c > 0) { const p = (c - 1) >> 1; if (HF[p] <= HF[c]) break; const tf = HF[p], tk = HI[p]; HF[p] = HF[c]; HI[p] = HI[c]; HF[c] = tf; HI[c] = tk; c = p; }
  };
  const pop = () => {
    const top = HI[0]; hn--;
    if (hn > 0) {
      HF[0] = HF[hn]; HI[0] = HI[hn];
      let c = 0;
      for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < hn && HF[l] < HF[m]) m = l; if (r < hn && HF[r] < HF[m]) m = r; if (m === c) break; const tf = HF[m], tk = HI[m]; HF[m] = HF[c]; HI[m] = HI[c]; HF[c] = tf; HI[c] = tk; c = m; }
    }
    return top;
  };
  const h = (i: number, j: number) => Math.abs(xs[i] - t.x) + Math.abs(ys[j] - t.y);
  const startDir = a.side === 'e' || a.side === 'w' ? 0 : 1; // 0 = horizontal movement, 1 = vertical
  const k0 = (si * H + sj) * 2 + startDir;
  SG[k0] = 0; SPREV[k0] = -1; SSTAMP[k0] = G; push(h(si, sj), k0);
  let found = -1, guard = 0;
  const relax = (kk: number, gc: number, d: number, ni: number, nj: number, nd: number, stepLen: number) => {
    const cost = gc + stepLen + (nd !== d ? bendPenalty : 0);
    const nk = (ni * H + nj) * 2 + nd;
    if (SSTAMP[nk] !== G || cost < SG[nk]) { SSTAMP[nk] = G; SG[nk] = cost; SPREV[nk] = kk; push(cost + h(ni, nj), nk); }
  };
  while (hn && guard++ < 200000) {
    const kk = pop(), cell = kk >> 1, d = kk & 1, i = (cell / H) | 0, j = cell - i * H, gc = SG[kk];
    if (cell === target) { found = kk; break; }
    // neighbours in the same order as before: +x, -x, +y, -y
    if (i + 1 < W) { const nc = cell + H; if ((!blocked[nc] || nc === target) && !hBlock[cell]) relax(kk, gc, d, i + 1, j, 0, xs[i + 1] - xs[i]); }
    if (i > 0) { const nc = cell - H; if ((!blocked[nc] || nc === target) && !hBlock[nc]) relax(kk, gc, d, i - 1, j, 0, xs[i] - xs[i - 1]); }
    if (j + 1 < H) { const nc = cell + 1; if ((!blocked[nc] || nc === target) && !vBlock[cell]) relax(kk, gc, d, i, j + 1, 1, ys[j + 1] - ys[j]); }
    if (j > 0) { const nc = cell - 1; if ((!blocked[nc] || nc === target) && !vBlock[nc]) relax(kk, gc, d, i, j - 1, 1, ys[j] - ys[j - 1]); }
  }
  if (found < 0) return fallbackRoute(a, b, margin);
  const pts: Vec2[] = [];
  for (let k = found; k !== -1; k = SPREV[k]) { const cell = k >> 1; pts.push({ x: xs[(cell / H) | 0], y: ys[cell % H] }); }
  pts.reverse();
  return simplify([a.p, ...pts, b.p]);
}

/** L / Z shaped route without obstacle avoidance. */
export function fallbackRoute(a: Anchor, b: Anchor, margin = 16): Vec2[] {
  const s = add(a.p, a.dir, margin), t = add(b.p, b.dir, margin);
  const horiz = a.side === 'e' || a.side === 'w';
  const mid = horiz ? [{ x: (s.x + t.x) / 2, y: s.y }, { x: (s.x + t.x) / 2, y: t.y }] : [{ x: s.x, y: (s.y + t.y) / 2 }, { x: t.x, y: (s.y + t.y) / 2 }];
  return simplify([a.p, s, ...mid, t, b.p]);
}

function orthoThrough(pts: Vec2[]): Vec2[] {
  const out: Vec2[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) { const p = out[out.length - 1], q = pts[i]; if (p.x !== q.x && p.y !== q.y) out.push({ x: q.x, y: p.y }); out.push(q); }
  return simplify(out);
}

export function bezier(p0: Vec2, c0: Vec2, c1: Vec2, p1: Vec2, n = 24): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push({ x: u * u * u * p0.x + 3 * u * u * t * c0.x + 3 * u * t * t * c1.x + t * t * t * p1.x, y: u * u * u * p0.y + 3 * u * u * t * c0.y + 3 * u * t * t * c1.y + t * t * t * p1.y });
  }
  return out;
}

export function catmullRom(pts: Vec2[], seg = 12): Vec2[] {
  if (pts.length < 3) return pts;
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
      });
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Memo of obstacle-avoiding routes keyed by everything the A* search reads,
 *  so unchanged connectors are not re-routed on every edit (big diagrams). */
export interface RouteCacheEntry { key: string; pts: Vec2[]; edge?: DiagramEdge; src?: DiagramNode; dst?: DiagramNode; box?: Rect }
export type RouteCache = Map<string, RouteCacheEntry>;
export interface RouteContext { page: DiagramPage; index: SpatialIndex<DiagramNode>; margin: number; cache?: RouteCache; byId?: Map<string, DiagramNode> }

export function buildRouteContext(page: DiagramPage, margin = 16, cache?: RouteCache): RouteContext {
  let index: SpatialIndex<DiagramNode> | undefined;
  const byId = new Map(page.nodes.map((n) => [n.id, n]));
  return {
    page, margin, cache, byId,
    // built on first use: when every connector is served from the cache, no index is needed at all
    get index() {
      if (!index) {
        const obstacles = page.nodes.filter((n) => isNodeVisible(page, n) && n.kind !== 'group' && n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'text');
        index = SpatialIndex.from(obstacles, boundsOf);
      }
      return index;
    },
  };
}

/** Compute the polyline of an edge on the 2D plane. */
export function routeEdge(e: DiagramEdge, ctx: RouteContext): Vec2[] | null {
  const { page } = ctx;
  const src = ctx.byId ? ctx.byId.get(e.source.nodeId) : page.nodes.find((n) => n.id === e.source.nodeId);
  const dst = ctx.byId ? ctx.byId.get(e.target.nodeId) : page.nodes.find((n) => n.id === e.target.nodeId);
  if ((!src && !e.source.point) || (!dst && !e.target.point)) return null;
  const rs = src ? boundsOf(src) : { x: e.source.point!.x, y: e.source.point!.y, width: 0, height: 0 };
  const rt = dst ? boundsOf(dst) : { x: e.target.point!.x, y: e.target.point!.y, width: 0, height: 0 };
  const wp = e.waypoints;
  const towardS = wp.length ? wp[0] : center(rt), towardT = wp.length ? wp[wp.length - 1] : center(rs);
  const floating = e.router === 'straight' || (e.router === 'manual' && !!wp.length);
  const loose = (point: Vec2, toward: Vec2): Anchor => {
    const side = facingSide({ x: point.x, y: point.y, width: 0, height: 0 }, toward);
    return { p: point, side, dir: DIR[side] };
  };
  const a = src ? anchorFor(src, towardS, e.source.portId, floating && !e.source.portId) : loose(e.source.point!, towardS);
  const b = dst ? anchorFor(dst, towardT, e.target.portId, floating && !e.target.portId) : loose(e.target.point!, towardT);
  if (e.router === 'straight') return [a.p, ...wp, b.p];
  if (e.router === 'manual') return [a.p, ...wp, b.p];
  if (e.router === 'curved') {
    if (wp.length) return catmullRom([a.p, ...wp, b.p]);
    const d = Math.max(40, Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) * 0.4);
    return bezier(a.p, add(a.p, a.dir, d), add(b.p, b.dir, d), b.p);
  }
  if (wp.length) {
    const s = add(a.p, a.dir, ctx.margin), t = add(b.p, b.dir, ctx.margin);
    return orthoThrough([a.p, s, ...wp, t, b.p]);
  }
  // obstacle-avoiding orthogonal routing
  const skip = new Set([src?.id, dst?.id, ...(src ? ancestorsOf(page, src.id).map((n) => n.id) : []), ...(dst ? ancestorsOf(page, dst.id).map((n) => n.id) : [])]);
  const pad = 160;
  const box = { x: Math.min(rs.x, rt.x) - pad, y: Math.min(rs.y, rt.y) - pad, width: Math.max(rs.x + rs.width, rt.x + rt.width) - Math.min(rs.x, rt.x) + 2 * pad, height: Math.max(rs.y + rs.height, rt.y + rt.height) - Math.min(rs.y, rt.y) + 2 * pad };
  const obstacles = ctx.index.query(box).filter((n) => !skip.has(n.id)).map(boundsOf)
    .filter((r) => !inside(a.p, { x: r.x - 1, y: r.y - 1, width: r.width + 2, height: r.height + 2 }) && !inside(b.p, { x: r.x - 1, y: r.y - 1, width: r.width + 2, height: r.height + 2 }));
  const obs = obstacles.slice(0, 80);
  if (!ctx.cache) return orthogonalRoute(a, b, obs, ctx.margin);
  const key = routeKey(a, b, ctx.margin, obs);
  const hit = ctx.cache.get(e.id);
  if (hit && hit.key === key) { Object.assign(hit, { edge: e, src, dst, box }); return hit.pts.map((p) => ({ ...p })); }
  const pts = orthogonalRoute(a, b, obs, ctx.margin);
  ctx.cache.set(e.id, { key, pts: pts.map((p) => ({ ...p })), edge: e, src, dst, box });
  return pts;
}

/** 2×32-bit FNV-1a over every number the A* search reads — far cheaper than
 *  JSON-serialising ~80 rectangles per connector on every edit. */
function routeKey(a: Anchor, b: Anchor, margin: number, obs: Rect[]): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  const mix = (v: number) => {
    const n = Math.round(v * 1000) | 0;
    h1 = Math.imul(h1 ^ n, 16777619);
    h2 = Math.imul(h2 ^ (n + 0x9e3779b9 | 0), 2246822519);
  };
  mix(a.p.x); mix(a.p.y); mix(a.dir.x); mix(a.dir.y); mix(b.p.x); mix(b.p.y); mix(b.dir.x); mix(b.dir.y); mix(margin); mix(obs.length);
  for (const r of obs) { mix(r.x); mix(r.y); mix(r.width); mix(r.height); }
  return (h1 >>> 0).toString(36) + '.' + (h2 >>> 0).toString(36);
}

/** One cache shared by the canvas and every export, so exports reuse the routes already on screen. */
export const SHARED_ROUTES: RouteCache = new Map();

/** What the cache last saw, to work out which shapes changed since the previous call. */
const SEEN = new WeakMap<RouteCache, { nodes: Map<string, DiagramNode>; layers: unknown; margin: number }>();
const touches = (a: Rect, b: Rect) => a.x <= b.x + b.width + 1 && a.x + a.width + 1 >= b.x && a.y <= b.y + b.height + 1 && a.y + a.height + 1 >= b.y;
/** Changes that can alter visibility or obstacle filtering anywhere: recompute every connector's inputs. */
const structural = (o: DiagramNode, n: DiagramNode) => o.parentId !== n.parentId || o.hidden !== n.hidden || o.collapsed !== n.collapsed || o.kind !== n.kind || o.layerId !== n.layerId;

/** Rectangles of shapes that moved, appeared or disappeared since the last call — or null when
 *  something changed that makes reuse unsafe (layers, margin, parenting, visibility). */
function dirtyRects(page: DiagramPage, margin: number, cache: RouteCache): Rect[] | null {
  const seen = SEEN.get(cache);
  if (!seen || seen.layers !== page.layers || seen.margin !== margin) return null;
  const out: Rect[] = [];
  let matched = 0;
  for (const n of page.nodes) {
    const o = seen.nodes.get(n.id);
    if (o) matched++;
    if (o === n) continue;
    if (o && structural(o, n)) return null;
    if (o) out.push(boundsOf(o));
    out.push(boundsOf(n));
  }
  if (matched !== seen.nodes.size) {
    const live = new Set(page.nodes.map((n) => n.id));
    for (const [id, o] of seen.nodes) if (!live.has(id)) { if (o.parentId || o.kind === 'group' || o.kind === 'container' || o.kind === 'swimlane') return null; out.push(boundsOf(o)); }
  }
  return out.length > 64 ? null : out;
}

export function routeAll(page: DiagramPage, margin = 16, cache?: RouteCache): Map<string, Vec2[]> {
  const ctx = buildRouteContext(page, margin, cache);
  const out = new Map<string, Vec2[]>();
  // Fast path while dragging: a cached connector whose own shapes and edge object are unchanged,
  // and whose search area no moved shape touches, would get exactly the same route — reuse it
  // without querying obstacles or hashing inputs.
  const dirty = cache ? dirtyRects(page, margin, cache) : null;
  for (const e of page.edges) {
    if (dirty) {
      const hit = cache!.get(e.id);
      if (hit?.box && hit.edge === e && hit.src === ctx.byId!.get(e.source.nodeId) && hit.dst === ctx.byId!.get(e.target.nodeId) && !dirty.some((r) => touches(r, hit.box!))) {
        out.set(e.id, hit.pts.map((p) => ({ ...p })));
        continue;
      }
    }
    const r = routeEdge(e, ctx); if (r) out.set(e.id, r);
  }
  if (cache) SEEN.set(cache, { nodes: ctx.byId!, layers: page.layers, margin });
  if (cache && cache.size > Math.max(20000, page.edges.length * 4)) { const live = new Set(page.edges.map((x) => x.id)); for (const id of cache.keys()) if (!live.has(id)) cache.delete(id); }
  return out;
}

export function polyLength(pts: Vec2[]) { let L = 0; for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); return L; }

/** Draw a short bridge on the later connector where it crosses an earlier one.
 * Returns display geometry only: endpoint anchors and stored waypoints stay intact. */
export function lineJumps(route: Vec2[], earlier: Vec2[][], radius = 7): Vec2[] {
  if (route.length < 2 || !earlier.length) return route;
  const result: Vec2[] = [route[0]];
  const cross = (a: Vec2, b: Vec2) => a.x * b.y - a.y * b.x;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < radius * 3) { result.push(b); continue; }
    const tangent = { x: dx / length, y: dy / length };
    const normal = { x: -tangent.y, y: tangent.x };
    const crossings: number[] = [];
    for (const path of earlier) for (let j = 1; j < path.length; j++) {
      const c = path[j - 1], d = path[j], v = { x: d.x - c.x, y: d.y - c.y };
      const divisor = cross({ x: dx, y: dy }, v);
      if (Math.abs(divisor) < 0.001) continue;
      const offset = { x: c.x - a.x, y: c.y - a.y };
      const t = cross(offset, v) / divisor, u = cross(offset, { x: dx, y: dy }) / divisor;
      const along = t * length;
      if (along > radius * 1.5 && along < length - radius * 1.5 && u > 0.04 && u < 0.96) crossings.push(along);
    }
    let last = -radius * 2;
    for (const along of crossings.sort((x, y) => x - y)) {
      if (along - last < radius * 2.5) continue;
      for (let step = 0; step <= 8; step++) {
        const angle = Math.PI * (1 - step / 8);
        const distance = along + radius * Math.cos(angle);
        const bump = radius * Math.sin(angle);
        result.push({ x: a.x + tangent.x * distance + normal.x * bump, y: a.y + tangent.y * distance + normal.y * bump });
      }
      last = along;
    }
    result.push(b);
  }
  return result;
}
export function pointAt(pts: Vec2[], t: number): Vec2 {
  const L = polyLength(pts) * Math.min(1, Math.max(0, t));
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (acc + seg >= L) { const k = seg ? (L - acc) / seg : 0; return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * k, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * k }; }
    acc += seg;
  }
  return pts[pts.length - 1];
}

/** Does a polyline pass through the interior of a rect? (used by tests and as a router quality check) */
export function polylineHitsRect(pts: Vec2[], r: Rect): boolean {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.x === b.x || a.y === b.y) { if (segHits(a, b, r)) return true; }
    else { for (let k = 0; k <= 20; k++) if (inside({ x: a.x + (b.x - a.x) * k / 20, y: a.y + (b.y - a.y) * k / 20 }, r)) return true; }
  }
  return false;
}

/** Index of the polyline segment closest to `p` (for inserting a waypoint where the user grabbed the edge). */
export function nearestSegment(pts: Vec2[], p: Vec2): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
    const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}
