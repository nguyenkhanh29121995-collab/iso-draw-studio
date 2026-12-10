/**
 * Auto-layout algorithms (pure, run inside a Web Worker by the app).
 * Input: boxes + links. Output: new top-left positions.
 */
import type { Id, Vec2 } from './types';

export interface LBox { id: Id; width: number; height: number; x: number; y: number }
export interface LLink { from: Id; to: Id }
export type LayoutKind = 'hierarchical' | 'tree' | 'radial' | 'circle' | 'grid' | 'organic';
export interface LayoutOptions { kind: LayoutKind; direction?: 'LR' | 'TB'; gapX?: number; gapY?: number }

const centroid = (boxes: LBox[]): Vec2 => ({
  x: boxes.reduce((s, b) => s + b.x + b.width / 2, 0) / boxes.length,
  y: boxes.reduce((s, b) => s + b.y + b.height / 2, 0) / boxes.length
});

/** Longest-path layering with cycle protection. */
function layering(boxes: LBox[], links: LLink[]): Map<Id, number> {
  const ids = new Set(boxes.map((b) => b.id));
  const L = new Map(boxes.map((b) => [b.id, 0]));
  const ls = links.filter((l) => ids.has(l.from) && ids.has(l.to) && l.from !== l.to);
  for (let k = 0; k < boxes.length; k++) {
    let changed = false;
    for (const l of ls) { const v = L.get(l.from)! + 1; if (v > L.get(l.to)! && v < boxes.length) { L.set(l.to, v); changed = true; } }
    if (!changed) break;
  }
  return L;
}

function hierarchical(boxes: LBox[], links: LLink[], dir: 'LR' | 'TB', gx: number, gy: number): Map<Id, Vec2> {
  const L = layering(boxes, links);
  const layers: LBox[][] = [];
  for (const b of boxes) (layers[L.get(b.id)!] ??= []).push(b);
  const lay = layers.filter(Boolean);
  const pos = new Map<Id, number>(); // position inside layer (for barycenter)
  lay.forEach((arr) => arr.forEach((b, i) => pos.set(b.id, i)));
  // 4 sweeps of barycenter ordering to reduce crossings
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let i = 1; i < lay.length; i++) {
      const bc = (b: LBox) => { const ps = links.filter((l) => l.to === b.id && pos.has(l.from)).map((l) => pos.get(l.from)!); return ps.length ? ps.reduce((s, v) => s + v, 0) / ps.length : pos.get(b.id)!; };
      lay[i].sort((a, b) => bc(a) - bc(b)); lay[i].forEach((b, k) => pos.set(b.id, k));
    }
  }
  const c = centroid(boxes);
  const out = new Map<Id, Vec2>();
  const along = (b: LBox) => (dir === 'LR' ? b.width : b.height), across = (b: LBox) => (dir === 'LR' ? b.height : b.width);
  const layerSize = lay.map((arr) => Math.max(...arr.map(along)));
  const totalAlong = layerSize.reduce((s, v) => s + v, 0) + gx * (lay.length - 1);
  let a = -totalAlong / 2;
  lay.forEach((arr, i) => {
    const tot = arr.reduce((s, b) => s + across(b), 0) + gy * (arr.length - 1);
    let q = -tot / 2;
    for (const b of arr) {
      const pa = a + (layerSize[i] - along(b)) / 2;
      out.set(b.id, dir === 'LR' ? { x: c.x + pa, y: c.y + q } : { x: c.x + q, y: c.y + pa });
      q += across(b) + gy;
    }
    a += layerSize[i] + gx;
  });
  return out;
}

function tree(boxes: LBox[], links: LLink[], dir: 'LR' | 'TB', gx: number, gy: number): Map<Id, Vec2> {
  const ids = new Set(boxes.map((b) => b.id)), by = new Map(boxes.map((b) => [b.id, b]));
  const kids = new Map<Id, Id[]>(), hasParent = new Set<Id>();
  for (const l of links) {
    if (!ids.has(l.from) || !ids.has(l.to) || l.from === l.to || hasParent.has(l.to)) continue;
    if (!kids.has(l.from)) kids.set(l.from, []);
    kids.get(l.from)!.push(l.to); hasParent.add(l.to);
  }
  let roots = boxes.filter((b) => !hasParent.has(b.id));
  if (!roots.length) roots = [boxes[0]];
  const across = (b: LBox) => (dir === 'TB' ? b.width : b.height), along = (b: LBox) => (dir === 'TB' ? b.height : b.width);
  const memo = new Map<Id, number>();
  const spanOf = (id: Id, stack = new Set<Id>()): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (stack.has(id)) return 0;
    stack.add(id);
    const ch = kids.get(id) ?? [];
    const s = ch.reduce((t, c) => t + spanOf(c, stack), 0) + Math.max(0, ch.length - 1) * gy;
    stack.delete(id);
    const v = Math.max(across(by.get(id)!), s); memo.set(id, v); return v;
  };
  const out = new Map<Id, Vec2>(), placed = new Set<Id>();
  const place = (id: Id, start: number, depth: number) => {
    if (placed.has(id)) return; placed.add(id);
    const b = by.get(id)!, p = start + (spanOf(id) - across(b)) / 2;
    out.set(id, dir === 'TB' ? { x: p, y: depth } : { x: depth, y: p });
    let s = start;
    for (const c of kids.get(id) ?? []) { place(c, s, depth + along(b) + gx); s += spanOf(c) + gy; }
  };
  let cursor = 0;
  for (const r of roots) { place(r.id, cursor, 0); cursor += spanOf(r.id) + gy * 2; }
  for (const b of boxes) if (!placed.has(b.id)) { place(b.id, cursor, 0); cursor += spanOf(b.id) + gy * 2; }
  return recenter(out, boxes);
}

function radial(boxes: LBox[], links: LLink[], gap: number): Map<Id, Vec2> {
  const ids = new Set(boxes.map((b) => b.id));
  const deg = new Map<Id, number>(boxes.map((b) => [b.id, 0]));
  for (const l of links) if (ids.has(l.from) && ids.has(l.to)) { deg.set(l.from, deg.get(l.from)! + 1); deg.set(l.to, deg.get(l.to)! + 1); }
  const root = [...boxes].sort((a, b) => deg.get(b.id)! - deg.get(a.id)!)[0];
  const ring = new Map<Id, number>([[root.id, 0]]), q = [root.id];
  while (q.length) { const id = q.shift()!; for (const l of links) { const o = l.from === id ? l.to : l.to === id ? l.from : null; if (o && ids.has(o) && !ring.has(o)) { ring.set(o, ring.get(id)! + 1); q.push(o); } } }
  let maxR = Math.max(0, ...ring.values());
  for (const b of boxes) if (!ring.has(b.id)) ring.set(b.id, ++maxR);
  const size = Math.max(...boxes.map((b) => Math.max(b.width, b.height)));
  const out = new Map<Id, Vec2>();
  const groups = new Map<number, LBox[]>();
  for (const b of boxes) (groups.get(ring.get(b.id)!) ?? groups.set(ring.get(b.id)!, []).get(ring.get(b.id)!)!).push(b);
  for (const [r, arr] of groups) {
    const R = r * (size + gap);
    arr.forEach((b, i) => { const a = (i / arr.length) * Math.PI * 2 - Math.PI / 2; out.set(b.id, { x: Math.cos(a) * R - b.width / 2, y: Math.sin(a) * R - b.height / 2 }); });
  }
  return recenter(out, boxes);
}

function circle(boxes: LBox[], gap: number): Map<Id, Vec2> {
  const size = Math.max(...boxes.map((b) => Math.max(b.width, b.height)));
  const R = Math.max(size, (boxes.length * (size + gap)) / (2 * Math.PI));
  const out = new Map<Id, Vec2>();
  boxes.forEach((b, i) => { const a = (i / boxes.length) * Math.PI * 2 - Math.PI / 2; out.set(b.id, { x: Math.cos(a) * R - b.width / 2, y: Math.sin(a) * R - b.height / 2 }); });
  return recenter(out, boxes);
}

function grid(boxes: LBox[], gap: number): Map<Id, Vec2> {
  const cols = Math.ceil(Math.sqrt(boxes.length));
  const cw = Math.max(...boxes.map((b) => b.width)) + gap, ch = Math.max(...boxes.map((b) => b.height)) + gap;
  const out = new Map<Id, Vec2>();
  [...boxes].sort((a, b) => a.y - b.y || a.x - b.x).forEach((b, i) => out.set(b.id, { x: (i % cols) * cw + (cw - gap - b.width) / 2, y: Math.floor(i / cols) * ch + (ch - gap - b.height) / 2 }));
  return recenter(out, boxes);
}

/** Force-directed layout (Fruchterman–Reingold), deterministic start.
 *  Up to 150 shapes it uses exact pairwise repulsion; above that a Barnes–Hut
 *  quadtree (θ = 0.9) makes each iteration O(n log n) instead of O(n²). */
function organic(boxes: LBox[], links: LLink[], gap: number): Map<Id, Vec2> {
  const n = boxes.length;
  const k = Math.max(...boxes.map((b) => Math.max(b.width, b.height))) + gap, k2 = k * k;
  const X = new Float64Array(n), Y = new Float64Array(n), DX = new Float64Array(n), DY = new Float64Array(n);
  boxes.forEach((_, i) => { X[i] = Math.cos(i) * k * Math.sqrt(i + 1); Y[i] = Math.sin(i) * k * Math.sqrt(i + 1); });
  const index = new Map(boxes.map((b, i) => [b.id, i]));
  const L = links.map((l) => [index.get(l.from), index.get(l.to)] as const).filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined);
  const exact = n <= 150;
  let temp = k * 2;
  for (let it = 0; it < 200; it++) {
    DX.fill(0); DY.fill(0);
    if (exact) {
      for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
        if (a === b) continue;
        const dx = X[a] - X[b], dy = Y[a] - Y[b], d = Math.max(1, Math.hypot(dx, dy)), f = k2 / d;
        DX[a] += (dx / d) * f; DY[a] += (dy / d) * f;
      }
    } else {
      const tree = buildQuad(X, Y, n);
      for (let a = 0; a < n; a++) repel(tree, a, X, Y, DX, DY, k2);
    }
    for (const [a, b] of L) {
      const dx = X[a] - X[b], dy = Y[a] - Y[b], d = Math.max(1, Math.hypot(dx, dy)), f = (d * d) / k;
      DX[a] -= (dx / d) * f; DY[a] -= (dy / d) * f; DX[b] += (dx / d) * f; DY[b] += (dy / d) * f;
    }
    for (let a = 0; a < n; a++) { const len = Math.max(1, Math.hypot(DX[a], DY[a])); X[a] += (DX[a] / len) * Math.min(len, temp); Y[a] += (DY[a] / len) * Math.min(len, temp); }
    temp *= 0.96;
  }
  const out = new Map<Id, Vec2>();
  boxes.forEach((b, i) => out.set(b.id, { x: X[i] - b.width / 2, y: Y[i] - b.height / 2 }));
  return recenter(out, boxes);
}

/* Barnes–Hut quadtree for the repulsion pass. */
interface Quad { x: number; y: number; size: number; mass: number; cx: number; cy: number; body: number; kids: (Quad | null)[] | null }
function buildQuad(X: Float64Array, Y: Float64Array, n: number): Quad {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) { minX = Math.min(minX, X[i]); minY = Math.min(minY, Y[i]); maxX = Math.max(maxX, X[i]); maxY = Math.max(maxY, Y[i]); }
  const size = Math.max(maxX - minX, maxY - minY, 1) + 1;
  const root: Quad = { x: minX, y: minY, size, mass: 0, cx: 0, cy: 0, body: -1, kids: null };
  for (let i = 0; i < n; i++) insertQuad(root, i, X, Y, 0);
  return root;
}
function insertQuad(q: Quad, i: number, X: Float64Array, Y: Float64Array, depth: number) {
  // running centre of mass
  q.cx = (q.cx * q.mass + X[i]) / (q.mass + 1); q.cy = (q.cy * q.mass + Y[i]) / (q.mass + 1); q.mass++;
  if (q.mass === 1) { q.body = i; return; }
  if (depth > 40) return; // coincident points: keep them aggregated
  if (!q.kids) {
    q.kids = [null, null, null, null];
    const prev = q.body; q.body = -1;
    if (prev >= 0) placeQuad(q, prev, X, Y, depth);
  }
  placeQuad(q, i, X, Y, depth);
}
function placeQuad(q: Quad, i: number, X: Float64Array, Y: Float64Array, depth: number) {
  const h = q.size / 2, east = X[i] >= q.x + h ? 1 : 0, south = Y[i] >= q.y + h ? 1 : 0, slot = east + south * 2;
  q.kids![slot] ??= { x: q.x + east * h, y: q.y + south * h, size: h, mass: 0, cx: 0, cy: 0, body: -1, kids: null };
  insertQuad(q.kids![slot]!, i, X, Y, depth + 1);
}
function repel(q: Quad | null, a: number, X: Float64Array, Y: Float64Array, DX: Float64Array, DY: Float64Array, k2: number) {
  if (!q || q.mass === 0) return;
  if (q.body === a && !q.kids) return;
  const dx = X[a] - q.cx, dy = Y[a] - q.cy, dist = Math.hypot(dx, dy);
  if (!q.kids || q.size / Math.max(dist, 1e-9) < 0.9) {
    // a single other body, or a far cell treated as one heavy body
    const mass = q.body === a ? q.mass - 1 : q.mass;
    if (mass <= 0) return;
    const d = Math.max(1, dist), f = (k2 * mass) / d;
    DX[a] += (dx / d) * f; DY[a] += (dy / d) * f;
    return;
  }
  for (const kid of q.kids) repel(kid, a, X, Y, DX, DY, k2);
}

/** Keep the new arrangement centred where the old one was. */
function recenter(pos: Map<Id, Vec2>, boxes: LBox[]): Map<Id, Vec2> {
  const c = centroid(boxes);
  const by = new Map(boxes.map((b) => [b.id, b]));
  const arr = [...pos].map(([id, p]) => ({ x: p.x + by.get(id)!.width / 2, y: p.y + by.get(id)!.height / 2 }));
  const nc = { x: arr.reduce((s, p) => s + p.x, 0) / arr.length, y: arr.reduce((s, p) => s + p.y, 0) / arr.length };
  const out = new Map<Id, Vec2>();
  for (const [id, p] of pos) out.set(id, { x: Math.round((p.x + c.x - nc.x) / 10) * 10, y: Math.round((p.y + c.y - nc.y) / 10) * 10 });
  return out;
}

export function runLayout(boxes: LBox[], links: LLink[], o: LayoutOptions): Map<Id, Vec2> {
  if (boxes.length < 2) return new Map();
  const gx = o.gapX ?? 80, gy = o.gapY ?? 40, dir = o.direction ?? 'LR';
  switch (o.kind) {
    case 'tree': return tree(boxes, links, dir, gx, gy);
    case 'radial': return radial(boxes, links, gx);
    case 'circle': return circle(boxes, gx);
    case 'grid': return grid(boxes, gy);
    case 'organic': return organic(boxes, links, gx);
    default: { const m = hierarchical(boxes, links, dir, gx, gy); return recenter(m, boxes); }
  }
}
