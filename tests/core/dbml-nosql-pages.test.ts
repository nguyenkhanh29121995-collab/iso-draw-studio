// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, expect, test } from 'vitest';
import { createDocument } from '../../src/core/model';
import { parseDbml } from '../../src/core/dbml/parse';
import { toNoSql } from '../../src/core/dbml/nosql';
import { currentPage, history, useEditor } from '../../src/state/store';
import * as D from '../../src/state/dbml';

afterEach(() => { history.clear(); });

test('each NoSQL sample is a clean model that draws nested rows and keys', () => {
  for (const kind of ['mongodb', 'cassandra', 'dynamodb', 'elasticsearch'] as const) {
    useEditor.getState().setDoc(createDocument('NoSQL'));
    const code = D.sampleNoSql(kind);
    const ast = parseDbml(code);
    expect(ast.errors, kind).toEqual([]);
    expect(D.dbKind(ast)).toBe(kind);
    D.newDbPage(code, kind);
    const page = currentPage(useEditor.getState());
    expect(page.dbml).toBe(code);
    const tables = page.nodes.filter((n) => n.kind === 'table');
    expect(tables.length).toBe(ast.tables.length);
    const columns = tables.flatMap((n) => n.columns ?? []);
    if (kind === 'cassandra') expect(columns.some((c) => c.key === 'partition') && columns.some((c) => c.key === 'clustering' && c.keyOrder === 'desc') && columns.some((c) => c.isStatic)).toBe(true);
    if (kind === 'dynamodb') expect(columns.filter((c) => c.key === 'sort').length).toBeGreaterThan(0);
    if (kind === 'mongodb') expect(columns.some((c) => c.name === 'address.geo.lat')).toBe(true);
    expect(D.defaultMigrationTarget(code)).toBe(kind === 'cassandra' ? 'cql' : kind);
  }
});

test('migrations start from a pasted NoSQL schema and follow the target database', () => {
  useEditor.getState().setDoc(createDocument('NoSQL'));
  const code = D.sampleNoSql('cassandra');
  D.newDbPage(code, 'Cassandra');
  const page = currentPage(useEditor.getState());
  // the deployed schema, as CQL, without one column
  const old = toNoSql(parseDbml(code.replace(/\n  status text\n/, '\n')), 'cql');
  const r = D.migrationOf(old, 'cql', page);
  expect(r.errors).toBe(0);
  expect(r.sql).toContain('ALTER TABLE shop.orders_by_customer ADD status text;');
  expect(D.migrationOf(page.dbml!, 'cql', page).sql).toContain('Nothing changed');
  expect(D.migrationFile('shop', 'cql')).toBe('shop.migration.cql');
  expect(D.migrationFile('shop', 'oracle')).toBe('shop.migration.oracle.sql');
  expect(D.defaultMigrationTarget("Project p { database_type: 'Oracle' }")).toBe('oracle');
  expect(D.schemaOf('CREATE TABLE t (id int primary key);').tables[0].name).toBe('t');
});
