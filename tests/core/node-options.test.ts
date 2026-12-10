import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/core/model';
import { pageToSvg, wrapText } from '../../src/core/io/svg';

describe('block and text options in SVG export', () => {
  it('wraps long titles to the label width and keeps explicit breaks', () => {
    expect(wrapText('one two three four five six', 60, 10)).toEqual(['one two', 'three four', 'five six']);
    expect(wrapText('a\nb', 500, 12)).toEqual(['a', 'b']);
    expect(wrapText('abcdefghijklmnopqrstuvwxyz', 56, 10).every((l) => l.length <= 10)).toBe(true);
  });
  it('renders glass, sketch, multiple, label box and no-wrap', () => {
    const d = createDocument('x'); const p = d.pages[0]; const L = p.layers[0].id;
    const n = createNode('process', 0, 0, L, { text: { title: 'A very long process name that should wrap nicely' } });
    n.style = { ...n.style, glass: true, sketch: true, multiple: true, rounded: false };
    n.textStyle = { ...n.textStyle, background: '#fff7d6', border: '#2b2a27', textShadow: true };
    p.nodes.push(n);
    let svg = pageToSvg(p, d).svg;
    expect(svg).toContain('url(#glass)'); expect(svg).toContain('url(#sketch)'); expect(svg).toContain('translate(10 -10)');
    expect(svg).toContain('fill="#fff7d6"'); expect(svg).toContain('drop-shadow(0 1px 2px');
    expect((svg.match(/<tspan/g) ?? []).length).toBeGreaterThan(1);
    n.textStyle = { ...n.textStyle, wrap: false };
    svg = pageToSvg(p, d).svg;
    expect((svg.match(/<tspan/g) ?? []).length).toBe(1);
  });
});
