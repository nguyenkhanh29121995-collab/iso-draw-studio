import type { Id, Rect } from './types';

/**
 * Uniform-grid spatial index (dependency-free stand-in for RBush).
 * Used for obstacle queries in routing, marquee selection, snapping and viewport culling.
 */
/** numeric cell key (no string building on hot paths); exact for |cell| < 2^20 */
const cellKey = (gx: number, gy: number) => (gx + 1048576) * 2097152 + (gy + 1048576);

export class SpatialIndex<T extends { id: Id }> {
  private cells = new Map<number, T[]>();
  private rects = new Map<Id, Rect>();
  constructor(private cell = 200) {}

  static from<T extends { id: Id }>(items: T[], rectOf: (t: T) => Rect, cell = 200) {
    const s = new SpatialIndex<T>(cell);
    for (const it of items) s.insert(it, rectOf(it));
    return s;
  }

  insert(item: T, r: Rect) {
    this.rects.set(item.id, r);
    const c = this.cell;
    for (let gx = Math.floor(r.x / c); gx <= Math.floor((r.x + r.width) / c); gx++)
      for (let gy = Math.floor(r.y / c); gy <= Math.floor((r.y + r.height) / c); gy++) {
        const k = cellKey(gx, gy); let b = this.cells.get(k); if (!b) this.cells.set(k, (b = [])); b.push(item);
      }
  }

  query(r: Rect): T[] {
    const c = this.cell, out = new Set<T>();
    for (let gx = Math.floor(r.x / c); gx <= Math.floor((r.x + r.width) / c); gx++)
      for (let gy = Math.floor(r.y / c); gy <= Math.floor((r.y + r.height) / c); gy++) {
        const b = this.cells.get(cellKey(gx, gy)); if (!b) continue;
        for (const it of b) {
          const q = this.rects.get(it.id)!;
          if (q.x <= r.x + r.width && q.x + q.width >= r.x && q.y <= r.y + r.height && q.y + q.height >= r.y) out.add(it);
        }
      }
    return [...out];
  }

  rectOf(id: Id) { return this.rects.get(id); }
  get size() { return this.rects.size; }
}
