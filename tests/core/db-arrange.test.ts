import { describe, expect, it } from 'vitest';
import { createPage } from '../../src/core/model';
import { pageFromDbml } from '../../src/core/dbml/patch';
import { arrangeUnits, ARRANGE_KINDS, type Unit } from '../../src/core/dbml/arrange';
import type { DiagramPage } from '../../src/core/types';

const tbl = (name: string, refs: string[] = [], cols = 4) =>
  `Table ${name} {\n  id int [pk]\n${refs.map((r) => `  ${r}_id int [ref: > ${r}.id]\n`).join('')}${Array.from({ length: cols }, (_, i) => `  c${i} varchar\n`).join('')}}\n`;
// a star: one fact table pointing at five dimensions, plus a chain and a loner
const STAR = tbl('fact', ['d1', 'd2', 'd3', 'd4', 'd5'], 8) + ['d1', 'd2', 'd3', 'd4', 'd5'].map((d) => tbl(d)).join('')
  + tbl('a') + tbl('b', ['a']) + tbl('c', ['b']) + tbl('lonely');
const tables = (p: DiagramPage) => p.nodes.filter((n) => n.kind === 'table');
const box = (p: DiagramPage, title: string) => tables(p).find((n) => n.text.title === title)!.transform;
const overlaps = (p: DiagramPage) => {
  const t = tables(p); let n = 0;
  for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) {
    const a = t[i].transform, b = t[j].transform;
    if (a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) n++;
  }
  return n;
};
const arrangeAs = (kind: string, code = STAR) => pageFromDbml({ ...createPage('DB'), dbArrange: kind as DiagramPage['dbArrange'] }, code, true).page;

describe('database auto-arrange algorithms', () => {
  for (const kind of ARRANGE_KINDS) it(`${kind}: no table overlaps another`, () => {
    expect(overlaps(arrangeAs(kind))).toBe(0);
  });

  it('left-right puts a referenced table before the tables pointing at it', () => {
    const p = arrangeAs('lr');
    expect(box(p, 'a').x).toBeLessThan(box(p, 'b').x);
    expect(box(p, 'b').x).toBeLessThan(box(p, 'c').x);
  });

  it('snowflake puts the busiest table in the middle of its neighbours', () => {
    const p = arrangeAs('snowflake');
    const c = (t: { x: number; y: number; width: number; height: number }) => ({ x: t.x + t.width / 2, y: t.y + t.height / 2 });
    const hub = c(box(p, 'd1')), fact = c(box(p, 'fact'));
    const dims = ['d1', 'd2', 'd3', 'd4', 'd5'].map((d) => c(box(p, d)));
    const mid = { x: dims.reduce((a, d) => a + d.x, 0) / 5, y: dims.reduce((a, d) => a + d.y, 0) / 5 };
    expect(Math.hypot(fact.x - mid.x, fact.y - mid.y)).toBeLessThan(Math.hypot(hub.x - mid.x, hub.y - mid.y));
    // the dimensions are all around it, not in one row
    const angles = dims.map((d) => Math.atan2(d.y - fact.y, d.x - fact.x));
    expect(Math.max(...angles) - Math.min(...angles)).toBeGreaterThan(Math.PI);
  });

  it('pipeline makes each table group a stage, left to right along the lineage', () => {
    const code = `${tbl('raw_a')}${tbl('raw_b')}${tbl('stg_a')}${tbl('stg_b')}${tbl('mart')}
TableGroup raw { raw_a\n raw_b }\nTableGroup staging { stg_a\n stg_b }\nTableGroup marts { mart }
Dep: raw_a -> stg_a\nDep: raw_b -> stg_b\nDep: stg_a -> mart\nDep: stg_b -> mart\n`;
    const p = arrangeAs('pipeline', code);
    expect(box(p, 'raw_a').x).toBe(box(p, 'raw_b').x); // stacked in one column
    expect(box(p, 'raw_a').y).not.toBe(box(p, 'raw_b').y);
    expect(box(p, 'raw_a').x).toBeLessThan(box(p, 'stg_a').x);
    expect(box(p, 'stg_a').x).toBeLessThan(box(p, 'mart').x);
  });

  it('compact fits a wide screen better than one long row or column', () => {
    const p = arrangeAs('compact');
    const t = tables(p).map((n) => n.transform);
    const W = Math.max(...t.map((b) => b.x + b.width)) - Math.min(...t.map((b) => b.x)), H = Math.max(...t.map((b) => b.y + b.height)) - Math.min(...t.map((b) => b.y));
    expect(W / H).toBeGreaterThan(0.8);
    expect(W / H).toBeLessThan(3.2);
  });

  it('the page remembers the choice: a later re-arrange without a kind uses it', () => {
    const p = arrangeAs('compact');
    expect(p.dbArrange).toBe('compact');
  });

  it('works for one table and for none', () => {
    expect(arrangeUnits('snowflake', [], []).size).toBe(0);
    const one: Unit[] = [{ id: 'x', width: 200, height: 100 }];
    for (const k of ARRANGE_KINDS) expect(arrangeUnits(k, one, []).get('x')).toEqual({ x: 0, y: 0 });
  });

  it('handles a cycle of lineage in a pipeline', () => {
    const pos = arrangeUnits('pipeline', ['a', 'b', 'c'].map((id) => ({ id, width: 200, height: 120 })), [], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }]);
    expect(new Set([...pos.values()].map((p) => p.x)).size).toBe(3);
  });
});
