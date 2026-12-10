import { describe, expect, it } from 'vitest';
import { createPage } from '../../src/core/model';
import { pageFromDbml } from '../../src/core/dbml/patch';

const table = (name: string, ref?: string) => `Table ${name} {\n  id bigint [pk]\n  name varchar\n${ref ? `  ${ref}_id bigint [ref: > ${ref}.id]\n` : ''}}\n`;
const tables = (p: ReturnType<typeof createPage>) => p.nodes.filter((n) => n.kind === 'table');
const columns = (p: ReturnType<typeof createPage>) => new Set(tables(p).map((n) => Math.round(n.transform.x))).size;

describe('pasting a schema into the code', () => {
  it('a whole new schema over the old one is laid out afresh, not stacked in one column', () => {
    const start = pageFromDbml(createPage('DB'), table('users') + table('orders', 'users'), true).page;
    const pasted = ['a', 'b', 'c', 'd', 'e', 'f'].map((n, i) => table('de_' + n, i ? 'de_a' : undefined)).join('');
    const next = pageFromDbml(start, pasted).page;
    expect(tables(next)).toHaveLength(6);
    expect(columns(next)).toBeGreaterThan(1);
  });
  it('a block of new tables goes beside the existing ones, laid out together', () => {
    const start = pageFromDbml(createPage('DB'), table('users') + table('orders', 'users'), true).page;
    const right = Math.max(...tables(start).map((n) => n.transform.x + n.transform.width));
    const next = pageFromDbml(start, start.dbml + table('p1', 'users') + table('p2', 'p1') + table('p3', 'p1') + table('p4', 'p2')).page;
    const added = tables(next).filter((n) => /^p\d$/.test(n.text.title));
    expect(added).toHaveLength(4);
    expect(Math.min(...added.map((n) => n.transform.x))).toBeGreaterThan(right);
    expect(new Set(added.map((n) => Math.round(n.transform.x))).size).toBeGreaterThan(1);
    // the old tables did not move
    for (const n of tables(start)) expect(next.nodes.find((x) => x.id === n.id)?.transform).toEqual(n.transform);
  });
  it('one new table still goes to the right of the others', () => {
    const start = pageFromDbml(createPage('DB'), table('users') + table('orders', 'users'), true).page;
    const right = Math.max(...tables(start).map((n) => n.transform.x + n.transform.width));
    const next = pageFromDbml(start, start.dbml + table('extra')).page;
    expect(tables(next).find((n) => n.text.title === 'extra')!.transform.x).toBeGreaterThan(right);
  });
});
