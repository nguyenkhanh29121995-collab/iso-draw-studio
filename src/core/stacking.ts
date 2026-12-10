import type { DiagramNode, Id } from './types';

/** Positive-area intersection of rotated rectangular footprints (edge contact is not overlap). */
function overlaps(a: DiagramNode, b: DiagramNode): boolean {
  const x = a.transform, y = b.transform;
  const axes = (r: number) => { const t = r * Math.PI / 180; return [[Math.cos(t), Math.sin(t)], [-Math.sin(t), Math.cos(t)]]; };
  const u = axes(x.rotation), v = axes(y.rotation);
  const dx = y.x + y.width / 2 - x.x - x.width / 2, dy = y.y + y.height / 2 - x.y - x.height / 2;
  const radius = (a: number[], basis: number[][], w: number, h: number) => Math.abs(a[0]*basis[0][0]+a[1]*basis[0][1])*w/2 + Math.abs(a[0]*basis[1][0]+a[1]*basis[1][1])*h/2;
  return [...u,...v].every(axis => Math.abs(dx*axis[0]+dy*axis[1]) < radius(axis,u,x.width,x.height)+radius(axis,v,y.width,y.height)-.01);
}

/** Infer a support from earlier overlapping shapes. Explicit hierarchy wins across
 * groups; within a sibling set the last painted overlapping footprint provides the visual support.
 * Earlier shapes are kept in a coarse grid of their bounding boxes, so each shape is only tested
 * against the shapes near it (before 1.32 it was tested against every earlier shape: quadratic, and
 * the main cost of moving one block on a page with thousands). Same answer as the full scan. */
export function visualParents(nodes: DiagramNode[]): Map<Id, Id> {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const result = new Map<Id, Id>();
  const CELL = 256, MAX_CELLS = 4096;
  const grid = new Map<number, number[]>();
  const huge: number[] = []; // shapes too large (or with broken sizes) for the grid: every later shape tests them
  const key = (cx: number, cy: number) => cx * 1_000_003 + cy;
  const stamp = new Int32Array(nodes.length).fill(-1);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], t = n.transform;
    const explicit = n.parentId && byId.has(n.parentId) ? n.parentId : undefined;
    const r = t.rotation * Math.PI / 180, c = Math.abs(Math.cos(r)), sn = Math.abs(Math.sin(r));
    const hw = (c * t.width + sn * t.height) / 2, hh = (sn * t.width + c * t.height) / 2, mx = t.x + t.width / 2, my = t.y + t.height / 2;
    const x0 = Math.floor((mx - hw) / CELL), y0 = Math.floor((my - hh) / CELL), x1 = Math.floor((mx + hw) / CELL), y1 = Math.floor((my + hh) / CELL);
    const inGrid = Number.isFinite(x0 + y0 + x1 + y1) && (x1 - x0 + 1) * (y1 - y0 + 1) <= MAX_CELLS;
    // candidates: earlier shapes sharing a cell with this one (or with no cell), newest first
    const cand: number[] = [];
    for (const j of huge) { stamp[j] = i; cand.push(j); }
    if (inGrid) {
      for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
        const list = grid.get(key(cx, cy)); if (!list) continue;
        for (const j of list) if (stamp[j] !== i) { stamp[j] = i; cand.push(j); }
      }
    } else {
      // this shape covers more than the grid can list: test every earlier shape, as before
      for (let j = 0; j < i; j++) if (stamp[j] !== i) { stamp[j] = i; cand.push(j); }
    }
    cand.sort((p, q) => q - p);
    let overlap: DiagramNode | undefined;
    for (const j of cand) {
      const a = nodes[j];
      if (a.kind === 'text' || a.kind === 'group' || a.type === 'freehand' || a.parentId !== n.parentId) continue;
      if (overlaps(a, n)) { overlap = a; break; }
    }
    if (overlap) result.set(n.id, overlap.id);
    else if (explicit) result.set(n.id, explicit);
    if (!inGrid) { huge.push(i); continue; }
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const k = key(cx, cy); let list = grid.get(k); if (!list) grid.set(k, list = []); list.push(i);
    }
  }
  return result;
}

/** Compute absolute rest elevations, never mutating the saved document. Groups have no surface. */
export function stackedElevations(nodes: DiagramNode[], parents: Map<Id, Id>, top: (id: Id) => number, gap = 1): Map<Id, number> {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const out = new Map<Id, number>(), visiting = new Set<Id>();
  function visit(id: Id): number {
    const cached = out.get(id); if (cached !== undefined) return cached;
    const n = byId.get(id); if (!n) return 0;
    const base = n.transform.z;
    if (visiting.has(id)) return base;
    visiting.add(id);
    const p = parents.get(id), parent = p ? byId.get(p) : undefined;
    let z = base;
    if (parent) z = Math.max(z, visit(parent.id) + (parent.kind === 'group' ? 0 : top(parent.id) + gap));
    visiting.delete(id); out.set(id, z); return z;
  }
  nodes.forEach(n => visit(n.id));
  return out;
}
