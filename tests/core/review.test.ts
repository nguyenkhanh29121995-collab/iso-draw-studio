import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { pageIssues } from '../../src/core/bindings';
import { diffVersions } from '../../src/core/versionDiff';

describe('diagram review', () => {
  it('reports an incomplete decision and broken timeline references', () => {
    const doc = createDocument();
    const page = doc.pages[0];
    const decision = createNode('decision', 100, 100, page.activeLayerId);
    page.nodes.push(decision);
    expect(pageIssues(page, doc).some((issue) => issue.id === decision.id && issue.message.includes('two outgoing'))).toBe(true);
    const one = createNode('process', 300, 100, page.activeLayerId);
    const two = createNode('process', 300, 300, page.activeLayerId);
    page.nodes.push(one, two);
    page.edges.push(createEdge(decision.id, one.id, page.activeLayerId), createEdge(decision.id, two.id, page.activeLayerId));
    page.timeline = { duration: 1000, loop: false, tracks: [{ id: 'broken', kind: 'shape', target: 'missing', keys: [{ at: 1500, value: 1 }] }] };
    expect(pageIssues(page, doc).map((issue) => issue.message)).toEqual(expect.arrayContaining([
      'Timeline track points to a missing item.', 'Timeline keyframe lies outside the duration.'
    ]));
  });

  it('shows field changes separately from added and removed blocks', () => {
    const before = createDocument(), page = before.pages[0];
    const node = createNode('process', 20, 40, page.activeLayerId);
    page.nodes.push(node);
    const after = structuredClone(before);
    after.pages[0].nodes[0].text.title = 'Approved';
    after.pages[0].nodes.push(createNode('process', 60, 40, page.activeLayerId));
    const changes = diffVersions(before, after);
    expect(changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'changed', fields: expect.arrayContaining(['text.title']) }),
      expect.objectContaining({ kind: 'added', item: expect.stringContaining('Block:') })
    ]));
  });
});
