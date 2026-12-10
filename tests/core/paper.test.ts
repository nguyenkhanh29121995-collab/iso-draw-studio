import { describe, expect, it } from 'vitest';
import { fitOnSheet, paperMm } from '../../src/core/paper';
import { jpegsToPdf } from '../../src/core/io/export';

describe('paper size', () => {
  it('resolves sheets and orientation', () => {
    expect(paperMm(undefined)).toBeNull();
    expect(paperMm({ size: 'fit', orientation: 'portrait' })).toBeNull();
    expect(paperMm({ size: 'A4', orientation: 'portrait' })).toEqual({ w: 210, h: 297, margin: 8 });
    expect(paperMm({ size: 'A4', orientation: 'landscape' })).toEqual({ w: 297, h: 210, margin: 8 });
    expect(paperMm({ size: 'custom', orientation: 'portrait', widthMm: 500, heightMm: 300, marginMm: 5 })).toEqual({ w: 300, h: 500, margin: 5 });
  });
  it('fits a drawing inside the margins, centred', () => {
    const f = fitOnSheet(1600, 800, { w: 297, h: 210, margin: 10 });
    expect(Math.round(f.w)).toBe(277); expect(Math.round(f.x)).toBe(10);
    expect(Math.round(f.y * 10) / 10).toBe(Math.round(((210 - f.h) / 2) * 10) / 10);
  });
  it('writes the sheet size into the PDF MediaBox', () => {
    const pdf = new TextDecoder('latin1').decode(jpegsToPdf([{ jpeg: new Uint8Array([255, 216, 255, 217]), width: 800, height: 400, sheetMm: { w: 210, h: 297, margin: 8 } }]));
    expect(pdf.includes('/MediaBox [0 0 595.28 841.89]')).toBe(true);
  });
});
