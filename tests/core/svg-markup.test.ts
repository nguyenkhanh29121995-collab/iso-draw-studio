import { describe, expect, it } from 'vitest';
import { createDocument, createNode } from '../../src/core/model';
import { pageToSvg } from '../../src/core/io/svg';

describe('SVG export markup', () => {
  it('every tag has well-formed attributes (fonts with quoted family names included)', () => {
    const d = createDocument('x'); const p = d.pages[0];
    p.nodes.push(createNode('server', 0, 0, p.layers[0].id, { text: { title: 'A "quoted" <b> & Tiếng Việt' } }));
    const svg = pageToSvg(p, d).svg;
    for (const tag of svg.match(/<[a-zA-Z][^>]*>/g) ?? []) {
      const attrs = tag.replace(/^<[\w:-]+/, '').replace(/\/?>$/, '').trim();
      expect(attrs.replace(/[\w:-]+="[^"]*"/g, '').trim(), tag).toBe('');
    }
  });
});
