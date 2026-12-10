/** v1.37: placing titles with the spatial grid gives exactly the same slots as scoring every title
 *  against every block, label and connector. */
import { expect, test } from 'vitest';
import { placeTitle, RectGrid, segmentGrid, titleSearchArea } from '../../src/render/labelLayout';
import type { Rect, Vec2 } from '../../src/core/types';

let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test('grid placement equals the brute-force placement on a crowded random page', () => {
  for (const zoom of [.3, 1, 2.2]) {
    const solids: Rect[] = Array.from({ length: 400 }, () => ({ x: rnd() * 3000, y: rnd() * 2000, width: 40 + rnd() * 120, height: 30 + rnd() * 90 }));
    solids.push({ x: -500, y: -500, width: 9000, height: 9000 }); // a huge container
    const segments: [Vec2, Vec2][] = Array.from({ length: 400 }, () => { const a = { x: rnd() * 3000, y: rnd() * 2000 }; return [a, { x: a.x + (rnd() - .5) * 600, y: a.y + (rnd() - .5) * 400 }]; });
    const titles = solids.slice(0, 300).map((body) => ({ body, box: { x: 0, y: 0, width: 30 + rnd() * 90, height: 14 }, mode: rnd() < .5 ? 'below' as const : 'above' as const }));
    const brute: Rect[] = [], viaGrid: Rect[] = [];
    const reservedA: Rect[] = [], reservedB = new RectGrid<Rect>(), solidGrid = new RectGrid<Rect>(), segGrid = segmentGrid(segments);
    for (const s of solids) solidGrid.insert(s, s);
    for (const t of titles) {
      const others = solids.filter((s) => s !== t.body);
      const a = placeTitle(t.box, t.body, t.mode, others, reservedA, segments, zoom);
      brute.push(a); reservedA.push(a);
      const area = titleSearchArea(t.box, t.body, t.mode, zoom);
      const b = placeTitle(t.box, t.body, t.mode, solidGrid.query(area).filter((s) => s !== t.body), reservedB.query(area), segGrid.query(area), zoom);
      viaGrid.push(b); reservedB.insert(b, b);
    }
    expect(viaGrid).toEqual(brute);
  }
});
