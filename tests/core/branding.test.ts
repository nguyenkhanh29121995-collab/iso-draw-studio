import { describe, expect, it } from 'vitest';
import { brandColorCss, brandImage } from '../../src/state/config';

describe('branding (v1.22)', () => {
  it('turns the main button colour into CSS with readable text', () => {
    expect(brandColorCss('')).toBe('');
    expect(brandColorCss('red')).toBe(''); // only #rrggbb
    const light = brandColorCss('#f5e663');
    expect(light).toContain('--brand: #f5e663');
    expect(light).toContain('--brand-ink: #1c1b18'); // dark text on a light colour
    const dark = brandColorCss('#1f3b8a');
    expect(dark).toContain('--brand-ink: #ffffff');
    expect(dark).toMatch(/--brand-2: #1c3[0-9a-f]{3}/); // a slightly darker hover shade
  });
  it('uses only the picture addresses the server hands out', () => {
    expect(brandImage('/api/branding/logo?v=abc123')).toBe('/api/branding/logo?v=abc123');
    expect(brandImage('https://evil.example/x.png')).toBe('');
    expect(brandImage('javascript:alert(1)')).toBe('');
    expect(brandImage(undefined)).toBe('');
  });
});
