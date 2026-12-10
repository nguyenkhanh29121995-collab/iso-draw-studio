import { describe, expect, it } from 'vitest';
import { paperTiles, tileRects, PX_PER_MM, MAX_TILES } from '../../src/core/paper';

describe('paper tiles (draw.io page view)', () => {
  it('fit-to-drawing has no sheets', () => {
    expect(paperTiles(undefined, { x: 0, y: 0, width: 100, height: 100 })).toBe(null);
    expect(paperTiles({ size: 'fit', orientation: 'portrait' }, null)).toBe(null);
  });
  it('one A4 sheet holds a small drawing; tile = printable area', () => {
    const t = paperTiles({ size: 'A4', orientation: 'portrait', marginMm: 10 }, { x: 40, y: 40, width: 300, height: 200 })!;
    expect(t.cols).toBe(1); expect(t.rows).toBe(1); expect(t.i0).toBe(0); expect(t.j0).toBe(0);
    expect(Math.abs(t.tw - 190 * PX_PER_MM) < 1e-9).toBe(true);
    expect(Math.abs(t.th - 277 * PX_PER_MM) < 1e-9).toBe(true);
  });
  it('adds sheets to the right and below as the drawing grows', () => {
    const p = { size: 'A4' as const, orientation: 'landscape' as const, marginMm: 0 };
    const tw = 297 * PX_PER_MM, th = 210 * PX_PER_MM;
    const t = paperTiles(p, { x: 10, y: 10, width: tw * 1.5, height: th * 2.2 })!;
    expect(t.cols).toBe(2); expect(t.rows).toBe(3);
    const rects = tileRects(t);
    expect(rects.length).toBe(6);
    expect(rects[1].x).toBe(tw); expect(rects[2].y).toBe(th);
  });
  it('drawings left of / above the origin get sheets there too', () => {
    const t = paperTiles({ size: 'A5', orientation: 'portrait', marginMm: 0 }, { x: -50, y: -10, width: 100, height: 20 })!;
    expect(t.i0).toBe(-1); expect(t.j0).toBe(-1); expect(t.cols).toBe(2); expect(t.rows).toBe(2);
  });
  it('a drawing that exactly fills one sheet stays on one sheet', () => {
    const tw = 148 * PX_PER_MM, th = 210 * PX_PER_MM;
    const t = paperTiles({ size: 'A5', orientation: 'portrait', marginMm: 0 }, { x: 0, y: 0, width: tw, height: th })!;
    expect(t.cols).toBe(1); expect(t.rows).toBe(1);
  });
  it('caps the tile count', () => {
    const t = paperTiles({ size: 'custom', widthMm: 20, heightMm: 20, orientation: 'portrait', marginMm: 0 }, { x: 0, y: 0, width: 1e6, height: 1e6 })!;
    expect(t.cols * t.rows <= MAX_TILES).toBe(true);
  });
});
