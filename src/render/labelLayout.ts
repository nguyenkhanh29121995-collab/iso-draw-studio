import type { Rect, Vec2 } from '../core/types';

/** Affine CSS transform for text attached to the canvas X/Z plane. */
export function projectedFaceMatrix(origin: Vec2, x: Vec2, y: Vec2, zoom: number) {
  const scale = Math.max(1e-6, zoom);
  return `matrix(${(x.x - origin.x) / scale}, ${(x.y - origin.y) / scale}, ${(y.x - origin.x) / scale}, ${(y.y - origin.y) / scale}, 0, 0)`;
}

export function projectedBox(points: Vec2[]): Rect {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function overlap(a: Rect, b: Rect, gap = 0) {
  const width = Math.min(a.x + a.width, b.x + b.width + gap) - Math.max(a.x, b.x - gap);
  const height = Math.min(a.y + a.height, b.y + b.height + gap) - Math.max(a.y, b.y - gap);
  return Math.max(0, width) * Math.max(0, height);
}

function crosses(a: Vec2, b: Vec2, r: Rect) {
  let enter = 0, exit = 1;
  for (const [start, end, min, size] of [[a.x, b.x, r.x, r.width], [a.y, b.y, r.y, r.height]]) {
    const delta = end - start;
    if (!delta) {
      if (start < min || start > min + size) return false;
      continue;
    }
    const near = (min - start) / delta, far = (min + size - start) / delta;
    enter = Math.max(enter, Math.min(near, far));
    exit = Math.min(exit, Math.max(near, far));
    if (enter > exit) return false;
  }
  return true;
}

/** Keep a title on its requested side, avoiding nearby shapes and connectors. */
export function placeTitle(title: Rect, body: Rect, position: 'below' | 'above', solids: Rect[], labels: Rect[], segments: [Vec2, Vec2][], zoom: number) {
  const { width, height } = title, { x, y } = body, bottom = y + body.height;
  const cx = x + (body.width - width) / 2;
  const candidates: Rect[] = [];
  for (const distance of [5, 11, 19, 29, 42]) {
    const gap = distance * zoom;
    const targetY = position === 'below' ? bottom + gap : y - height - gap;
    // A connector often exits through the centre of a block. Slide the label
    // alongside it while keeping the explicit Above/Below choice intact.
    for (const shift of [0, -.6, .6, -1.2, 1.2]) {
      candidates.push({ x: cx + shift * width, y: targetY, width, height });
    }
  }
  let best = candidates[0], bestScore = Infinity;
  for (const [index, box] of candidates.entries()) {
    const distanceIndex = Math.floor(index / 5), shiftIndex = index % 5;
    const score = distanceIndex * 2 + shiftIndex * 1.5
      + solids.reduce((sum, r) => sum + overlap(box, r, 3 * zoom) * 4, 0) / (zoom * zoom)
      + labels.reduce((sum, r) => sum + overlap(box, r, 4 * zoom) * 8, 0) / (zoom * zoom)
      + segments.reduce((sum, [a, b]) => sum + (crosses(a, b, box) ? 90 : 0), 0);
    if (score < bestScore) { best = box; bestScore = score; }
    if (score === distanceIndex * 2 + shiftIndex * 1.5) break;
  }
  return best;
}

/** v1.37 — a coarse grid of screen rectangles, so a title is scored only against what is near it
 *  (every title against every block, label and connector was ~75 million checks on 1,000 blocks). */
export class RectGrid<T> {
  private cells = new Map<string, T[]>();
  constructor(private size = 160) {}
  private keys(r: Rect, f: (k: string) => void) {
    const s = this.size, x0 = Math.floor(r.x / s), x1 = Math.floor((r.x + r.width) / s), y0 = Math.floor(r.y / s), y1 = Math.floor((r.y + r.height) / s);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4096) { f('*'); return; } // huge (a container across the page): kept apart, always returned
    for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) f(gx + ',' + gy);
  }
  insert(r: Rect, item: T) { this.keys(r, (k) => { let c = this.cells.get(k); if (!c) this.cells.set(k, c = []); c.push(item); }); }
  query(r: Rect): T[] {
    const seen = new Set<T>(), out: T[] = [];
    const add = (c?: T[]) => { if (c) for (const it of c) if (!seen.has(it)) { seen.add(it); out.push(it); } };
    add(this.cells.get('*'));
    this.keys(r, (k) => { if (k !== '*') add(this.cells.get(k)); });
    return out;
  }
}

const boundsOfSegment = ([a, b]: [Vec2, Vec2]): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) });
/** Everything placeTitle can look at for this title: all 25 candidate slots with their gaps. Anything
 *  outside cannot change its choice, so the result equals scoring against everything. */
export function titleSearchArea(title: Rect, body: Rect, position: 'below' | 'above', zoom: number): Rect {
  const cx = body.x + body.width / 2, half = 1.7 * title.width + 4 * zoom + 1;
  const y0 = position === 'below' ? body.y + body.height + 5 * zoom - 4 * zoom - 1 : body.y - title.height - 42 * zoom - 4 * zoom - 1;
  const y1 = position === 'below' ? body.y + body.height + 42 * zoom + title.height + 4 * zoom + 1 : body.y - 5 * zoom + 4 * zoom + 1;
  return { x: cx - half, y: y0, width: half * 2, height: y1 - y0 };
}
export function segmentGrid(segments: [Vec2, Vec2][]) { const g = new RectGrid<[Vec2, Vec2]>(); for (const s of segments) g.insert(boundsOfSegment(s), s); return g; }
