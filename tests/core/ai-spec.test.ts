import { describe, expect, it } from 'vitest';
import { AiSpecError, aiShapeCatalog, pageFromAiSpec, parseAiSpec } from '../../src/core/io/ai-spec';
import { rectContains, rectOf, rectsIntersect } from '../../src/core/model';

const shop = {
  title: 'Cửa hàng online',
  groups: [{ id: 'be', label: 'Backend' }, { id: 'data', label: 'Dữ liệu', parent: 'be' }],
  nodes: [
    { id: 'user', label: 'Khách hàng', shape: 'human' },
    { id: 'cdn', label: 'CDN', shape: 'cdn' },
    { id: 'api', label: 'API đơn hàng', shape: 'api', group: 'be' },
    { id: 'db', label: 'Postgres', shape: 'database', group: 'data' },
    { id: 'cache', label: 'Redis', shape: 'cache', group: 'data' },
  ],
  edges: [
    { from: 'user', to: 'cdn' }, { from: 'cdn', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'db' }, { from: 'api', to: 'cache', style: 'dashed', arrow: 'both' },
  ],
};

describe('AI diagram spec → page', () => {
  it('builds every block, group and connector the model asked for', () => {
    const { page, warnings } = pageFromAiSpec(shop);
    expect(page.name).toBe('Cửa hàng online');
    expect(page.nodes.filter((n) => n.kind === 'container').map((n) => n.text.title).sort()).toEqual(['Backend', 'Dữ liệu']);
    expect(page.nodes.filter((n) => n.kind !== 'container')).toHaveLength(5);
    expect(page.edges).toHaveLength(4);
    const dashed = page.edges.find((e) => e.style.dash === 'dashed')!;
    expect([dashed.style.arrowStart, dashed.style.arrowEnd]).toEqual(['arrow', 'arrow']);
    expect(page.edges.find((e) => e.label === 'HTTPS')).toBeTruthy();
    // shapes the catalogue knows are used as asked
    expect(warnings).toEqual([]);
    expect(page.nodes.find((n) => n.text.title === 'Postgres')!.type).toBe('database');
  });

  it('puts blocks inside their groups and keeps sibling blocks apart', () => {
    const { page } = pageFromAiSpec(shop);
    const by = (t: string) => page.nodes.find((n) => n.text.title === t)!;
    expect(rectContains(rectOf(by('Backend')), rectOf(by('API đơn hàng')))).toBe(true);
    expect(rectContains(rectOf(by('Dữ liệu')), rectOf(by('Postgres')))).toBe(true);
    expect(rectContains(rectOf(by('Backend')), rectOf(by('Dữ liệu')))).toBe(true);
    const leaves = page.nodes.filter((n) => n.kind !== 'container');
    for (const a of leaves) for (const b of leaves) if (a !== b) expect(rectsIntersect(rectOf(a), rectOf(b))).toBe(false);
  });

  it('draws an unknown shape as a plain box and says so', () => {
    const { page, warnings } = pageFromAiSpec({ nodes: [{ id: 'a', label: 'A', shape: 'no-such-shape' }] });
    expect(page.nodes[0].type).toBe('process');
    expect(warnings[0]).toContain('no-such-shape');
  });

  it('rejects broken specs with a message the model can act on', () => {
    expect(() => parseAiSpec({})).toThrow(AiSpecError);
    expect(() => parseAiSpec({ nodes: [{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }] })).toThrow(/Duplicate id "a"/);
    expect(() => parseAiSpec({ nodes: [{ id: 'a', label: 'A' }], edges: [{ from: 'a', to: 'b' }] })).toThrow(/unknown node "b"/);
    expect(() => parseAiSpec({ nodes: [{ id: 'a', label: 'A', group: 'g' }] })).toThrow(/unknown group "g"/);
    expect(() => parseAiSpec({ groups: [{ id: 'x', label: 'X', parent: 'y' }, { id: 'y', label: 'Y', parent: 'x' }], nodes: [{ id: 'a', label: 'A' }] })).toThrow(/loop/);
    expect(() => parseAiSpec({ nodes: Array.from({ length: 301 }, (_, i) => ({ id: 'n' + i, label: 'N' })) })).toThrow(/At most 300/);
  });

  it('lists the shapes a model may use, narrowed by a query', () => {
    const all = aiShapeCatalog();
    expect(all.length).toBeGreaterThan(100);
    const dbs = aiShapeCatalog('database');
    expect(dbs.length).toBeGreaterThan(0);
    expect(dbs.every((d) => `${d.type} ${d.name} ${d.group}`.toLowerCase().includes('database'))).toBe(true);
    expect(all.some((d) => d.type === 'mcp')).toBe(true);
  });
});
