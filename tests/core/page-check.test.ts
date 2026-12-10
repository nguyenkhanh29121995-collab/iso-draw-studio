import { describe, expect, it } from 'vitest';
import { createDocument, createEdge, createNode } from '../../src/core/model';
import { checkPage, insideParent } from '../../src/core/pageCheck';
import { TEMPLATES } from '../../src/core/templates';

const setup = () => {
  const doc = createDocument(), page = doc.pages[0], L = page.activeLayerId;
  const add = (type: string, x: number, y: number, title: string, init: Parameters<typeof createNode>[4] = {}) => {
    const n = createNode(type, x, y, L, init); n.text.title = title; page.nodes.push(n); return n;
  };
  return { doc, page, L, add };
};
const rules = (doc: ReturnType<typeof createDocument>) => checkPage(doc.pages[0], doc).map((c) => c.rule);

describe('validate diagram (page checks)', () => {
  it('flags shapes on top of each other, but not stacked 3D blocks or a block inside its frame', () => {
    const { doc, page, add } = setup();
    const a = add('process', 100, 100, 'A'), b = add('process', 120, 110, 'B');
    expect(checkPage(page, doc).find((c) => c.rule === 'overlap')).toMatchObject({ level: 'warning', id: b.id, params: { a: 'B', b: 'A' } });
    b.transform.z = a.transform.z + a.transform.depth + 1; // sits on top of A in 3D
    expect(rules(doc)).not.toContain('overlap');
    const frame = add('container', 400, 400, 'Frame', { transform: { width: 300, height: 200 } });
    add('process', 450, 450, 'Inside', { parentId: frame.id });
    expect(rules(doc)).not.toContain('overlap');
  });

  it('a block sticking out of its frame can be moved back in', () => {
    const { doc, page, add } = setup();
    const frame = add('container', 0, 0, 'VPC', { transform: { width: 300, height: 200 } });
    const child = add('process', 0, 0, 'API', { parentId: frame.id });
    child.transform.x = frame.transform.x + 260;
    const c = checkPage(page, doc).find((x) => x.rule === 'outside-parent');
    expect(c).toMatchObject({ fix: 'move-inside', params: { a: 'API', b: 'VPC' } });
    const to = insideParent(child, frame)!;
    expect(to.x + child.transform.width).toBeLessThanOrEqual(frame.transform.x + frame.transform.width);
    child.transform.x = to.x; child.transform.y = to.y;
    expect(rules(doc)).not.toContain('outside-parent');
  });

  it('duplicate connectors, loose ends, unnamed steps and unlabeled branches', () => {
    const { doc, page, L, add } = setup();
    const s = add('terminator', 0, 0, 'Start'), d = add('decision', 200, 0, 'OK?'), y = add('process', 400, -100, 'Yes path'), n = add('process', 400, 100, '');
    add('process', 900, 900, 'Lonely');
    page.edges.push(createEdge(s.id, d.id, L), createEdge(s.id, d.id, L), createEdge(d.id, y.id, L), createEdge(d.id, n.id, L));
    page.edges[2].label = 'Yes';
    const found = checkPage(page, doc);
    expect(found.find((c) => c.rule === 'duplicate-edge')).toMatchObject({ fix: 'drop-edge', id: page.edges[1].id });
    expect(found.find((c) => c.rule === 'unconnected')?.params?.a).toBe('Lonely');
    expect(found.some((c) => c.rule === 'untitled' && c.id === n.id)).toBe(true);
    expect(found.find((c) => c.rule === 'branch-labels')?.id).toBe(d.id);
    // errors first, then warnings, then suggestions
    const order = found.map((c) => c.level);
    expect(order).toEqual([...order].sort((p, q) => ['error', 'warning', 'info'].indexOf(p) - ['error', 'warning', 'info'].indexOf(q)));
  });

  it('hidden shapes and decorative notes are left alone; keys are stable', () => {
    const { doc, page, add } = setup();
    add('process', 100, 100, 'A'); const b = add('process', 110, 100, 'B');
    const first = checkPage(page, doc).map((c) => c.key);
    expect(checkPage(page, doc).map((c) => c.key)).toEqual(first);
    b.hidden = true;
    expect(rules(doc)).not.toContain('overlap');
    add('note', 100, 100, 'Remember');
    expect(rules(doc)).not.toContain('overlap');
  });

  it('built-in templates come out clean (no errors or warnings)', () => {
    for (const t of TEMPLATES) {
      const pages = t.buildBundle ? t.buildBundle().pages : [t.build()];
      const doc = { ...createDocument(), pages };
      const bad = pages.flatMap((p) => checkPage(p, doc)).filter((c) => c.level !== 'info' && c.rule !== 'binding');
      expect(bad, t.id).toEqual([]);
    }
  });
});
