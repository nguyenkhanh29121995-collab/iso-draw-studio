import { describe, expect, it } from 'vitest';
import { qrMatrix, qrSvg } from '../../src/core/qr';

describe('QR encoder', () => {
  it('picks the smallest version and draws the finder patterns', () => {
    expect(qrMatrix('HELLO').length).toBe(21); // version 1
    const uri = 'otpauth://totp/Iso%20Draw%20Studio:an%40example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Iso%20Draw%20Studio';
    const m = qrMatrix(uri);
    expect((m.length - 17) % 4).toBe(0);
    const finder = (x: number, y: number) => m[y].slice(x, x + 7).map(Number).join('') + '|' + m[y + 3].slice(x, x + 7).map(Number).join('');
    expect(finder(0, 0)).toBe('1111111|1011101');
    expect(finder(m.length - 7, 0)).toBe('1111111|1011101');
    expect(m[m.length - 8][8]).toBe(true); // the always-dark module
  });
  it('renders an SVG and refuses oversize input', () => {
    expect(qrSvg('hi')).toContain('<path d="M');
    expect(() => qrMatrix('x'.repeat(600))).toThrow();
  });
});
