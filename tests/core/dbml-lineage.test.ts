import { describe, expect, test } from 'vitest';
import { createPage } from '../../src/core/model';
import { anchorFor } from '../../src/core/routing';
import { columnPortOffset, shownColumns } from '../../src/core/tableLayout';
import type { DiagramEdge, DiagramNode, DiagramPage } from '../../src/core/types';
import { parseDbml, viewMembers } from '../../src/core/dbml/parse';
import { pageFromDbml, syncCanvasEdit } from '../../src/core/dbml/patch';
import { applyEdits, definitionOf, renameSymbol, symbolAt } from '../../src/core/dbml/refactor';
import { lineage } from '../../src/render/SceneRenderer';

const CODE = `Table raw_stripe [owner: "data-team", sla_hours: 24] {
  id integer [pk]
  amount decimal [check: \`amount >= 0\`, pii: true]
  status varchar
  indexes {
    (status, amount)
  }
}

Table stg_orders [dep: <- raw_stripe] {
  order_id integer [pk, dep: <- raw_stripe.id]
  revenue decimal
  customer_id integer
}

Table core.fct_revenue {
  day date [pk]
  total decimal
}

Table customers {
  id integer [pk]
  name varchar
}

Ref: stg_orders.customer_id > customers.id [note: 'who paid']

Dep: raw_stripe.amount -> stg_orders.revenue [note: 'cents to dollars']

Dep revenue_build [color: #10b981] {
  stg_orders.revenue -> core.fct_revenue.total
  stg_orders -> core.fct_revenue.day
  note: 'sum per day'
}

TableGroup staging { raw_stripe stg_orders }

Note about { 'pipeline' }

DiagramView finance {
  Tables { customers }
  Schemas { core }
}
DiagramView staging_only { TableGroups { staging } Notes { * } }

Metadata Column raw_stripe.amount { masking: 'partial' }
Metadata Table customers { owner: 'crm' }

records raw_stripe(id, amount, status) {
  1, 120, 'paid'
}
`;

const draw = (text: string, page: DiagramPage = createPage('DB')) => pageFromDbml(page, text).page;
const node = (p: DiagramPage, title: string) => p.nodes.find((n) => n.text.title === title)!;
const deps = (p: DiagramPage) => p.edges.filter((e) => e.dbml?.startsWith('dep:'));
const editPage = (p: DiagramPage, fn: (p: DiagramPage) => DiagramPage) => syncCanvasEdit(p, fn(p))!;
const editNode = (p: DiagramPage, title: string, fn: (n: DiagramNode) => DiagramNode) => editPage(p, (x) => ({ ...x, nodes: x.nodes.map((n) => (n.text.title === title ? fn(n) : n)) }));
const editEdge = (p: DiagramPage, key: string, fn: (e: DiagramEdge) => DiagramEdge) => editPage(p, (x) => ({ ...x, edges: x.edges.map((e) => (e.dbml === key ? fn(e) : e)) }));

describe('DBML language: lineage, views, properties', () => {
  test('parses every Dep form, views, Metadata and custom properties without errors', () => {
    const ast = parseDbml(CODE);
    expect(ast.errors).toEqual([]);
    expect(ast.warnings).toEqual([]);
    expect(ast.deps.map((d) => d.form)).toEqual(['inline', 'inline', 'short', 'block']);
    const block = ast.deps[3];
    expect(block).toMatchObject({ name: 'revenue_build', color: '#10b981', note: 'sum per day' });
    expect(block.edges.map((e) => [e.from.table!.name, e.from.column, e.to.table!.name, e.to.column])).toEqual([['stg_orders', 'revenue', 'fct_revenue', 'total'], ['stg_orders', undefined, 'fct_revenue', 'day']]);
    expect(ast.tables[0].props).toEqual([{ key: 'owner', value: 'data-team' }, { key: 'sla_hours', value: '24' }]);
    expect(ast.tables[0].columns[1]).toMatchObject({ checks: ['amount >= 0'], props: [{ key: 'pii', value: 'true' }, { key: 'masking', value: 'partial' }] });
    expect(ast.tables.find((t) => t.name === 'customers')!.props).toEqual([{ key: 'owner', value: 'crm' }]);
    expect(ast.refs[0]).toMatchObject({ note: 'who paid', props: [] });
    expect([...viewMembers(ast, ast.views[0]).tables].map((t) => t.name).sort()).toEqual(['customers', 'fct_revenue']);
    const staging = viewMembers(ast, ast.views[1]);
    expect([...staging.tables].map((t) => t.name)).toEqual(['raw_stripe', 'stg_orders']);
    expect([...staging.notes]).toEqual(['about']);
  });

  test('unknown names in Dep, views and Metadata are warnings; -> in a Ref is an error', () => {
    const ast = parseDbml(`Table a { id int }\nDep: a.nope -> b\nDiagramView v { Tables { zz } TableGroups { gg } }\nMetadata Table qq { x: 1 }`);
    expect(ast.errors).toEqual([]);
    expect(ast.warnings.map((w) => w.message)).toEqual(['Table "a" has no column "nope"', 'Unknown table "b"', 'Metadata for unknown table "qq"', 'Unknown table "zz"', 'Unknown TableGroup "gg"']);
    expect(parseDbml('Table a { id int }\nRef: a.id -> a.id').errors[0].message).toBe('Expected a relationship: <, >, - or <>');
    expect(parseDbml('DiagramView v { Columns { a } }').errors[0].message).toMatch(/a DiagramView lists Tables, TableGroups, Notes or Schemas/);
  });
});

describe('DBML diagram: lineage, views, display, properties', () => {
  test('lineage draws dashed flowing connectors from row to row (table-level ends float)', () => {
    const p = draw(CODE);
    const keys = deps(p).map((e) => e.dbml).sort();
    expect(keys).toEqual([
      'dep:public.raw_stripe->public.stg_orders',
      'dep:public.raw_stripe.amount->public.stg_orders.revenue',
      'dep:public.raw_stripe.id->public.stg_orders.order_id',
      'dep:public.stg_orders->core.fct_revenue.day',
      'dep:public.stg_orders.revenue->core.fct_revenue.total'
    ]);
    const e = deps(p).find((x) => x.dbml === 'dep:public.raw_stripe.amount->public.stg_orders.revenue')!;
    expect(e.style).toMatchObject({ dash: 'dashed', flow: true, arrowEnd: 'arrow', arrowStart: 'none', color: '#8b5cf6' });
    expect(e.source.portId).toBe('#col:amount');
    expect(e.tooltip).toBe('raw_stripe.amount → stg_orders.revenue\ncents to dollars');
    const whole = deps(p).find((x) => x.dbml === 'dep:public.stg_orders->core.fct_revenue.day')!;
    expect(whole.source.portId).toBeUndefined();
    expect(whole.style.color).toBe('#10b981');
    // ids are stable: drawing again changes nothing
    expect(pageFromDbml(p, CODE).page).toBe(p);
  });

  test('hovering a column follows its lineage both ways, through table-level steps', () => {
    const p = draw(CODE);
    const id = (k: string) => p.edges.find((e) => e.dbml === k)!.id;
    const raw = node(p, 'raw_stripe'), stg = node(p, 'stg_orders');
    const fromAmount = lineage(p.edges, raw.id, '#col:amount');
    // amount → revenue → fct.total; the whole raw table (amount with it) → stg_orders → fct.day
    expect([...fromAmount].sort()).toEqual([id('dep:public.raw_stripe.amount->public.stg_orders.revenue'), id('dep:public.raw_stripe->public.stg_orders'), id('dep:public.stg_orders.revenue->core.fct_revenue.total'), id('dep:public.stg_orders->core.fct_revenue.day')].sort());
    expect(fromAmount.has(id('dep:public.raw_stripe.id->public.stg_orders.order_id'))).toBe(false);
    const fromRevenue = lineage(p.edges, stg.id, '#col:revenue');
    expect(fromRevenue.has(id('dep:public.raw_stripe->public.stg_orders'))).toBe(true); // the whole raw table feeds stg_orders
    expect(fromRevenue.has(id('dep:public.raw_stripe.id->public.stg_orders.order_id'))).toBe(false);
  });

  test('a view hides the tables, notes and groups outside it; leaving it shows them again', () => {
    const p = draw(CODE);
    const inView = pageFromDbml({ ...p, dbmlView: 'finance' }, CODE).page;
    const hidden = (x: DiagramPage) => x.nodes.filter((n) => n.hidden).map((n) => n.text.title).sort();
    expect(hidden(inView)).toEqual(['pipeline', 'raw_stripe', 'staging', 'stg_orders']);
    const staging = pageFromDbml({ ...p, dbmlView: 'staging_only' }, CODE).page;
    expect(hidden(staging)).toEqual(['core.fct_revenue', 'customers']);
    // a view that is gone from the code shows everything
    expect(hidden(pageFromDbml({ ...inView, dbmlView: 'gone' }, CODE).page)).toEqual([]);
    // no view: what is hidden stays hidden (the action that leaves a view un-hides)
    const manual = { ...p, nodes: p.nodes.map((n) => (n.text.title === 'customers' ? { ...n, hidden: true } : n)) };
    expect(hidden(pageFromDbml(manual, CODE + '\n').page)).toEqual(['customers']);
  });

  test('display modes: key columns only, table names only; a collapsed table keeps its header', () => {
    const p = draw(CODE);
    const keys = pageFromDbml({ ...p, dbmlDisplay: 'keys' }, CODE).page;
    const stg = node(keys, 'stg_orders');
    expect(stg.tableRows).toBe('keys');
    expect(shownColumns(stg).map((c) => c.name)).toEqual(['order_id', 'customer_id']);
    expect(stg.transform.height).toBe(30 + 2 * 26);
    expect(stg.columns!.length).toBe(3); // the code's columns are all still there
    // a relationship on a column that is not shown attaches to the header
    expect(columnPortOffset(stg, '#col:revenue')).toBeCloseTo(15 / stg.transform.height);
    const names = pageFromDbml({ ...p, dbmlDisplay: 'names' }, CODE).page;
    expect(node(names, 'stg_orders')).toMatchObject({ tableRows: 'none', transform: expect.objectContaining({ height: 30 }) });
    const back = pageFromDbml({ ...names, dbmlDisplay: undefined }, CODE).page;
    expect(node(back, 'stg_orders').tableRows).toBeUndefined();
    expect(node(back, 'stg_orders').transform.height).toBe(30 + 3 * 26);
    const collapsed = pageFromDbml({ ...p, nodes: p.nodes.map((n) => (n.text.title === 'customers' ? { ...n, collapsed: true } : n)) }, CODE + ' ').page;
    expect(node(collapsed, 'customers').transform.height).toBe(30);
    const a = anchorFor(node(collapsed, 'customers'), { x: -1000, y: 0 }, '#col:name');
    expect(a.p.y).toBeCloseTo(node(collapsed, 'customers').transform.y + 15);
  });

  test('custom properties are the Data of tables, groups, notes and relationships; checks are on the columns', () => {
    const p = draw(CODE);
    expect(node(p, 'raw_stripe').data).toEqual({ owner: 'data-team', sla_hours: '24' });
    expect(node(p, 'customers').data).toEqual({ owner: 'crm' });
    const amount = node(p, 'raw_stripe').columns!.find((c) => c.name === 'amount')!;
    expect(amount).toMatchObject({ check: 'amount >= 0', props: { pii: 'true', masking: 'partial' } });
    const ref = p.edges.find((e) => e.dbml?.startsWith('ref:'))!;
    expect(ref.label).toBe('who paid');
  });
});

describe('DBML canvas → code: lineage, labels, properties, renames', () => {
  test('editing Data writes custom properties into the code (typed values stay unquoted)', () => {
    const p = draw(CODE);
    const q = editNode(p, 'raw_stripe', (n) => ({ ...n, data: { owner: 'platform', sla_hours: '48', pii_level: 'high', retention: '90' } }));
    expect(q.dbml).toContain(`Table raw_stripe [owner: 'platform', sla_hours: 48, pii_level: 'high', retention: 90] {`);
    const r = editNode(q, 'raw_stripe', (n) => ({ ...n, data: {} }));
    expect(r.dbml).toContain('Table raw_stripe {');
    // DBML's own keys are never written from Data
    const s = editNode(p, 'customers', (n) => ({ ...n, data: { ...n.data, note: 'x', headercolor: '#000000' } }));
    expect(s).toBeUndefined();
  });

  test("a relationship's label is its note", () => {
    const p = draw(CODE);
    const key = p.edges.find((e) => e.dbml?.startsWith('ref:'))!.dbml!;
    const q = editEdge(p, key, (e) => ({ ...e, label: 'billed customer' }));
    expect(q.dbml).toContain("Ref: stg_orders.customer_id > customers.id [note: 'billed customer']");
    const r = editEdge(q, key, (e) => ({ ...e, label: '' }));
    expect(r.dbml).toContain('Ref: stg_orders.customer_id > customers.id\n');
  });

  test('deleting a lineage connector removes its Dep (short line, block line, inline setting)', () => {
    const p = draw(CODE);
    const del = (x: DiagramPage, key: string) => editPage(x, (y) => ({ ...y, edges: y.edges.filter((e) => e.dbml !== key) }));
    expect(del(p, 'dep:public.raw_stripe.amount->public.stg_orders.revenue').dbml).not.toContain('Dep: raw_stripe.amount');
    const one = del(p, 'dep:public.stg_orders->core.fct_revenue.day');
    expect(one.dbml).toContain('Dep revenue_build [color: #10b981] {\n  stg_orders.revenue -> core.fct_revenue.total\n  note:');
    expect(del(one, 'dep:public.stg_orders.revenue->core.fct_revenue.total').dbml).not.toContain('revenue_build');
    expect(del(p, 'dep:public.raw_stripe.id->public.stg_orders.order_id').dbml).toContain('  order_id integer [pk]\n');
    expect(del(p, 'dep:public.raw_stripe->public.stg_orders').dbml).toContain('Table stg_orders {');
  });

  test('moving a lineage end to another row rewrites the Dep', () => {
    const p = draw(CODE);
    const fct = node(p, 'core.fct_revenue');
    const q = editEdge(p, 'dep:public.stg_orders.revenue->core.fct_revenue.total', (e) => ({ ...e, target: { nodeId: fct.id, portId: '#col:day' } }));
    expect(q.dbml).toContain('  stg_orders.revenue -> core.fct_revenue.day\n');
    expect(parseDbml(q.dbml!).errors).toEqual([]);
  });

  test('renaming a table or a column reaches lineage, views, indexes, Metadata and records', () => {
    const p = draw(CODE);
    const q = editNode(p, 'raw_stripe', (n) => ({ ...n, text: { ...n.text, title: 'stripe_payments' } }));
    expect(q.dbml).toContain('Table stripe_payments [owner:');
    expect(q.dbml).toContain('Table stg_orders [dep: <- stripe_payments] {');
    expect(q.dbml).toContain('order_id integer [pk, dep: <- stripe_payments.id]');
    expect(q.dbml).toContain('Dep: stripe_payments.amount -> stg_orders.revenue');
    expect(q.dbml).toContain('TableGroup staging { stripe_payments stg_orders }');
    expect(q.dbml).toContain('Metadata Column stripe_payments.amount {');
    expect(q.dbml).toContain('records stripe_payments(id, amount, status) {');
    expect(parseDbml(q.dbml!).warnings).toEqual([]);
    const r = editNode(q, 'stripe_payments', (n) => ({ ...n, columns: n.columns!.map((c) => (c.name === 'amount' ? { ...c, name: 'amount_cents' } : c)) }));
    expect(r.dbml).toContain('amount_cents decimal [check: `amount >= 0`, pii: true]');
    expect(r.dbml).toContain('(status, amount_cents)');
    expect(r.dbml).toContain('Dep: stripe_payments.amount_cents -> stg_orders.revenue');
    expect(r.dbml).toContain('Metadata Column stripe_payments.amount_cents {');
    expect(r.dbml).toContain('records stripe_payments(id, amount_cents, status) {');
    expect(parseDbml(r.dbml!).warnings).toEqual([]);
  });

  test('deleting a table takes its lineage, view entries and Metadata with it', () => {
    const p = draw(CODE);
    const c = node(p, 'customers');
    const q = editPage(p, (x) => ({ ...x, nodes: x.nodes.filter((n) => n.id !== c.id), edges: x.edges.filter((e) => e.source.nodeId !== c.id && e.target.nodeId !== c.id) }));
    const ast = parseDbml(q.dbml!);
    expect(ast.errors).toEqual([]);
    expect(ast.warnings).toEqual([]);
    expect(q.dbml).not.toContain('customers ');
    expect(ast.metadata.map((m) => m.target.join('.'))).toEqual(['raw_stripe.amount']);
  });
});

describe('DBML editor refactoring', () => {
  test('symbols under the caret, their definitions and renames everywhere', () => {
    const ast = parseDbml(CODE);
    const at = (needle: string, k = 0) => CODE.indexOf(needle) + k;
    const s1 = symbolAt(CODE, ast, at('Dep: raw_stripe.amount', 7))!;
    expect(s1).toMatchObject({ kind: 'table', table: { name: 'raw_stripe' } });
    const s2 = symbolAt(CODE, ast, at('raw_stripe.amount ->', 13))!;
    expect(s2).toMatchObject({ kind: 'column', column: 'amount' });
    expect(definitionOf(s2)).toEqual(ast.tables[0].columns[1].nameRange);
    const renamed = applyEdits(CODE, renameSymbol(CODE, ast, s2, 'cents'));
    const after = parseDbml(renamed);
    expect(after.errors).toEqual([]);
    expect(after.warnings).toEqual([]);
    expect(renamed).toContain('Dep: raw_stripe.cents -> stg_orders.revenue');
    const g = symbolAt(CODE, ast, at('TableGroups { staging', 15))!;
    expect(g.kind).toBe('group');
    const rg = applyEdits(CODE, renameSymbol(CODE, ast, g, 'landing'));
    expect(rg).toContain('TableGroup landing {');
    expect(rg).toContain('TableGroups { landing }');
  });

  test('enums: rename reaches every column typed with it', () => {
    const src = 'Enum status { a b }\nTable t { s status\n  x core.status }\nEnum core.status { c }';
    const ast = parseDbml(src);
    const sym = symbolAt(src, ast, src.indexOf('s status') + 4)!;
    expect(sym).toMatchObject({ kind: 'enum', en: { name: 'status', schema: 'public' } });
    const out = applyEdits(src, renameSymbol(src, ast, sym, 'state'));
    expect(out).toBe('Enum state { a b }\nTable t { s state\n  x core.status }\nEnum core.status { c }');
  });
});
