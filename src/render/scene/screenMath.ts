/**
 * Pure geometry used by the scene renderer: ray/box and polyline picking, walking a routed
 * connector, and the painted outline of a DOM label (its real CSS transform, `translate` included).
 */
import type * as THREE from 'three';
import type { Vec2 } from '../../core/types';

/** The point `d` along a polyline `P` whose running lengths are `c`, written into `out`. */
export function ptAt(P: THREE.Vector3[], c: number[], d: number, out: THREE.Vector3) {
  let i = 0; while (i < c.length - 2 && c[i + 1] < d) i++;
  const L = c[i + 1] - c[i] || 1; return out.copy(P[i]).lerp(P[i + 1] ?? P[i], Math.min(1, Math.max(0, (d - c[i]) / L)));
}

export function rayBox(o: THREE.Vector3, d: THREE.Vector3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number | null {
  let tmin = -Infinity, tmax = Infinity;
  for (const [oo, dd, a, b] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]] as const) {
    if (Math.abs(dd) < 1e-9) { if (oo < a || oo > b) return null; continue; }
    let t1 = (a - oo) / dd, t2 = (b - oo) / dd; if (t1 > t2) [t1, t2] = [t2, t1];
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) return null;
  }
  return tmax < 0 ? null : tmin;
}

export function nearestPoly(pts: Vec2[], p: Vec2) {
  let best = { d: Infinity, segment: 0, t: 0 };
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
    const d = Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y);
    if (d < best.d) best = { d, segment: i - 1, t };
  }
  return best;
}

/** A label's painted placement: untransformed top-left, its transform (`translate` included) and origin. */
export function labelFrame(wrap: HTMLElement, el: HTMLElement) {
  const box = wrap.getBoundingClientRect();
  const cs = getComputedStyle(el);
  let m = new DOMMatrix(cs.transform && cs.transform !== 'none' ? cs.transform : undefined);
  if (cs.translate && cs.translate !== 'none') {
    const [tx, ty = '0'] = cs.translate.split(' ');
    m = new DOMMatrix().translate(parseFloat(tx) || 0, parseFloat(ty) || 0).multiply(m);
  }
  const [ox, oy] = cs.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
  return { x0: box.left + el.offsetLeft, y0: box.top + el.offsetTop, m, ox, oy };
}
/** The four screen corners of a label as painted. */
export function labelQuad(wrap: HTMLElement, el: HTMLElement): Vec2[] {
  const { x0, y0, m, ox, oy } = labelFrame(wrap, el), w = el.offsetWidth, h = el.offsetHeight;
  return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => {
    const p = m.transformPoint(new DOMPoint(x - ox, y - oy));
    return { x: x0 + ox + p.x, y: y0 + oy + p.y };
  });
}
/** A screen point in the label's own (untransformed) coordinates. */
export function toLocal(wrap: HTMLElement, el: HTMLElement, x: number, y: number): Vec2 | undefined {
  const { x0, y0, m, ox, oy } = labelFrame(wrap, el);
  if (Math.abs(m.a * m.d - m.b * m.c) < 1e-9) return undefined;
  const p = m.inverse().transformPoint(new DOMPoint(x - x0 - ox, y - y0 - oy));
  return { x: p.x + ox, y: p.y + oy };
}

/** How deep two convex outlines overlap (separating axis test; 0 = apart). */
export function penetration(a: Vec2[], b: Vec2[]) {
  let depth = Infinity;
  for (const poly of [a, b]) for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-6) continue;
    const nx = -(q.y - p.y) / len, ny = (q.x - p.x) / len;
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const v of a) { const d = v.x * nx + v.y * ny; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const v of b) { const d = v.x * nx + v.y * ny; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    const overlap = Math.min(a1, b1) - Math.max(a0, b0);
    if (overlap <= 0) return 0;
    depth = Math.min(depth, overlap);
  }
  return depth === Infinity ? 0 : depth;
}
