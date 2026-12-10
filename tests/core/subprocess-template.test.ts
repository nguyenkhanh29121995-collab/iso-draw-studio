import { describe, expect, it } from 'vitest';
import { templateById } from '../../src/core/templates';
import { linkedPageId } from '../../src/core/subdiagram';

describe('process-with-sub-processes template', () => {
  it('builds 4 pages whose sub-process blocks and back links resolve', () => {
    const t = templateById('subprocess')!;
    const { pages } = t.buildBundle!();
    expect(pages.length).toBe(4);
    const [overview, ...subs] = pages;
    const blocks = overview.nodes.filter((n) => n.link);
    expect(blocks.length).toBe(3);
    expect(blocks.map((n) => linkedPageId(n.link, pages)).sort()).toEqual(subs.map((p) => p.id).sort());
    expect(blocks.every((n) => n.style.multiple)).toBe(true);
    for (const p of subs) expect(p.nodes.some((n) => linkedPageId(n.link, pages) === overview.id)).toBe(true);
    // every connector joins two shapes of the same page
    for (const p of pages) for (const e of p.edges) { const ids = new Set(p.nodes.map((n) => n.id)); expect(ids.has(e.source.nodeId) && ids.has(e.target.nodeId)).toBe(true); }
  });
});
