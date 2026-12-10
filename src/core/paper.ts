/** Paper sizes per diagram page. With a sheet size the canvas shows the sheets (draw.io's page view)
 *  and print/PDF put one sheet per tile at 100 %; more sheets are added as the drawing grows.
 *  "fit" keeps the old behaviour: no sheets, and the PDF page takes the drawing's own size. */
export type PaperSize = 'fit' | 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid' | 'custom';
export interface PaperSetting { size: PaperSize; orientation: 'portrait' | 'landscape'; widthMm?: number; heightMm?: number; marginMm?: number }

export const PAPER_SIZES: Record<Exclude<PaperSize, 'fit' | 'custom'>, [number, number]> = {
  A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6], Tabloid: [279.4, 431.8],
};
export const PAPER_LABEL: Record<PaperSize, string> = {
  fit: 'Fit to drawing', A3: 'A3 (297 × 420 mm)', A4: 'A4 (210 × 297 mm)', A5: 'A5 (148 × 210 mm)',
  Letter: 'US Letter (8.5 × 11 in)', Legal: 'US Legal (8.5 × 14 in)', Tabloid: 'Tabloid (11 × 17 in)', custom: 'Custom…',
};

/** Sheet size in millimetres, or null for "fit to drawing". */
export function paperMm(p?: PaperSetting): { w: number; h: number; margin: number } | null {
  if (!p || p.size === 'fit') return null;
  let [w, h] = p.size === 'custom' ? [clampMm(p.widthMm ?? 210), clampMm(p.heightMm ?? 297)] : PAPER_SIZES[p.size];
  if ((p.orientation === 'landscape') !== (w > h)) [w, h] = [h, w];
  return { w, h, margin: Math.max(0, Math.min(Math.min(w, h) / 4, p.marginMm ?? 8)) };
}
const clampMm = (v: number) => Math.max(20, Math.min(5000, Number(v) || 210));

/** How a drawing of `wPx × hPx` (CSS px, 96/in) lands on the sheet: scale and placement in mm. */
export function fitOnSheet(wPx: number, hPx: number, sheet: { w: number; h: number; margin: number }) {
  const pxToMm = 25.4 / 96;
  const aw = sheet.w - sheet.margin * 2, ah = sheet.h - sheet.margin * 2;
  const k = Math.min(aw / (wPx * pxToMm), ah / (hPx * pxToMm));
  const dw = wPx * pxToMm * k, dh = hPx * pxToMm * k;
  return { scale: k, x: (sheet.w - dw) / 2, y: (sheet.h - dh) / 2, w: dw, h: dh };
}

/** CSS px per millimetre (96 px per inch). */
export const PX_PER_MM = 96 / 25.4;

export interface PaperTiles {
  /** printable area of one sheet, in diagram px (sheet minus margins: what lands on paper at 100 %) */
  tw: number; th: number;
  /** first tile column / row (tiles are anchored at the diagram origin, like draw.io's page view) */
  i0: number; j0: number; cols: number; rows: number;
  sheet: { w: number; h: number; margin: number };
}
export const MAX_TILES = 400;

/** draw.io-style page view: sheets laid edge to edge on a grid anchored at the origin, as many as
 *  the drawing needs (at least one). Null for "fit to drawing", which has no fixed sheet. */
export function paperTiles(p: PaperSetting | undefined, bounds: { x: number; y: number; width: number; height: number } | null): PaperTiles | null {
  const sheet = paperMm(p); if (!sheet) return null;
  const tw = (sheet.w - 2 * sheet.margin) * PX_PER_MM, th = (sheet.h - 2 * sheet.margin) * PX_PER_MM;
  if (!bounds || !(bounds.width >= 0) || !(bounds.height >= 0)) return { tw, th, i0: 0, j0: 0, cols: 1, rows: 1, sheet };
  const eps = 1e-6;
  const i0 = Math.floor(bounds.x / tw + eps), j0 = Math.floor(bounds.y / th + eps);
  let cols = Math.max(1, Math.ceil((bounds.x + bounds.width) / tw - eps) - i0);
  let rows = Math.max(1, Math.ceil((bounds.y + bounds.height) / th - eps) - j0);
  // a runaway drawing on a tiny sheet must not create thousands of tiles
  while (cols * rows > MAX_TILES) { if (cols >= rows) cols = Math.ceil(cols / 2); else rows = Math.ceil(rows / 2); }
  return { tw, th, i0, j0, cols, rows, sheet };
}

/** Every tile as a rectangle in diagram px, row by row (print order: left to right, top to bottom). */
export function tileRects(t: PaperTiles): { x: number; y: number; width: number; height: number; col: number; row: number }[] {
  const out: { x: number; y: number; width: number; height: number; col: number; row: number }[] = [];
  for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) out.push({ x: (t.i0 + c) * t.tw, y: (t.j0 + r) * t.th, width: t.tw, height: t.th, col: c, row: r });
  return out;
}
