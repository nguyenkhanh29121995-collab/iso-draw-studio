import { describe, expect, it } from 'vitest';
import { fromMermaidSequence } from '../../src/core/io/sequence-import';
import { fromMarkdownMindmap, parseOutline } from '../../src/core/io/mindmap-import';
import { sniffText } from '../../src/core/io/text-import';
import { parsePerimeterPort } from '../../src/core/routing';

describe('Mermaid sequence diagrams', () => {
  const src = 'sequenceDiagram\n  actor U as User\n  participant A as API\n  U->>A: request\n  loop retry\n    A->>A: self\n  end\n  A-->>U: reply\n  Note over U,A: done';
  it('is detected', () => { expect(sniffText(src)).toBe('sequence'); });
  it('builds participants, lifelines, attached messages, a frame and a note', () => {
    const p = fromMermaidSequence(src);
    const lifelines = p.nodes.filter((n) => n.type === 'seqLifeline');
    expect(lifelines.length).toBe(2);
    expect(p.nodes.filter((n) => n.type === 'seqActor').length).toBe(2); // top + bottom header
    expect(p.nodes.some((n) => n.type === 'seqLoop' && n.text.title.startsWith('loop'))).toBe(true);
    expect(p.nodes.some((n) => n.type === 'seqNote' && n.text.title === 'done')).toBe(true);
    expect(p.edges.length).toBe(3);
    const reply = p.edges.find((e) => e.label === 'reply')!;
    expect(reply.style.dash).toBe('dashed');
    const ys = p.edges.map((e) => parsePerimeterPort(e.source.portId)!.offset);
    expect(ys[0]).toBeLessThan(ys[1]); expect(ys[1]).toBeLessThan(ys[2]); // messages go down in order
    const self = p.edges.find((e) => e.label === 'self')!;
    expect(self.source.nodeId).toBe(self.target.nodeId);
  });
});

describe('Markdown mind map', () => {
  const md = '# Root\n## A\n- a1\n  - a1x\n- [a2](https://x.io)\n## B\n- b1';
  it('parses headings and nested lists', () => {
    const t = parseOutline(md);
    expect(t.text).toBe('Root');
    expect(t.children.map((c) => c.text)).toEqual(['A', 'B']);
    expect(t.children[0].children.map((c) => c.text)).toEqual(['a1', 'a2']);
    expect(t.children[0].children[0].children[0].text).toBe('a1x');
    expect(t.children[0].children[1].link).toBe('https://x.io');
  });
  it('lays out a left-to-right tree with coloured branches', () => {
    expect(sniffText(md)).toBe('markdown');
    const p = fromMarkdownMindmap(md);
    expect(p.nodes.length).toBe(7); expect(p.edges.length).toBe(6);
    const byTitle = (s: string) => p.nodes.find((n) => n.text.title === s)!;
    expect(byTitle('A').transform.x).toBeGreaterThan(byTitle('Root').transform.x);
    expect(byTitle('a1x').transform.x).toBeGreaterThan(byTitle('a1').transform.x);
    expect(byTitle('A').style.stroke).not.toBe(byTitle('B').style.stroke);
    expect(byTitle('a2').link).toBe('https://x.io');
  });
});
