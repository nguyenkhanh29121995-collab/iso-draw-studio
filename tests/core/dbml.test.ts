import { describe, expect, test } from 'vitest';
import { createNode, createPage } from '../../src/core/model';
import { anchorFor } from '../../src/core/routing';
import type { DiagramEdge, DiagramNode, DiagramPage } from '../../src/core/types';
import { parseDbml } from '../../src/core/dbml/parse';
import { pageFromDbml, syncCanvasEdit } from '../../src/core/dbml/patch';
import { toSql } from '../../src/core/dbml/sql';
import { sqlToDbml } from '../../src/core/dbml/sql-import';

const SAMPLE = `// Use DBML to define your database structure
Table follows {
  following_user_id integer [not null]
  followed_user_id integer [not null]
  created_at timestamp
}

Table users {
  id integer [primary key]
  username varchar
  role varchar
  created_at timestamp
}

Table posts {
  id integer [primary key]
  title varchar
  body text [note: 'Content of the post']
  user_id integer [not null]
  status varchar
  created_at timestamp
}

Ref user_posts: posts.user_id > users.id // many-to-one

Ref: users.id < follows.following_user_id

Ref: users.id < follows.followed_user_id
`;

const tables = (p: DiagramPage) => p.nodes.filter((n) => n.dbml?.startsWith('table:'));
const byTitle = (p: DiagramPage, t: string) => p.nodes.find((n) => n.text.title === t)!;
const dbEdges = (p: DiagramPage) => p.edges.filter((e) => e.dbml);
const draw = (text: string, page: DiagramPage = createPage('DB')) => pageFromDbml(page, text).page;
/** a canvas edit on one node, then synced back into the code */
const editNode = (p: DiagramPage, title: string, fn: (n: DiagramNode) => DiagramNode) => {
  const after = { ...p, nodes: p.nodes.map((n) => (n.text.title === title ? fn(n) : n)) };
  return syncCanvasEdit(p, after)!;
};

describe('DBML parser', () => {
  test('reads the dbdiagram.io sample', () => {
    const a = parseDbml(SAMPLE);
    expect(a.errors).toEqual([]);
    expect(a.warnings).toEqual([]);
    expect(a.tables.map((t) => t.name)).toEqual(['follows', 'users', 'posts']);
    expect(a.tables[2].columns.find((c) => c.name === 'body')).toMatchObject({ type: 'text', note: 'Content of the post' });
    expect(a.refs.map((r) => [r.name, r.ends[0].table[0], r.op, r.ends[1].table[0]])).toEqual([['user_posts', 'posts', '>', 'users'], [undefined, 'users', '<', 'follows'], [undefined, 'users', '<', 'follows']]);
  });

  test('reads the whole language: schemas, aliases, settings, enums, indexes, groups, notes, partials, records', () => {
    const a = parseDbml(`
Project shop { database_type: 'PostgreSQL'
  Note: '''
    # Shop
    Two lines'''
}
Enum core.order_status as OS { created [note: 'new'] "in progress" done }
TablePartial stamps { created_at timestamp [default: \`now()\`] }
Table core.orders as O [headercolor: #3498DB, note: 'All orders'] {
  id int [pk, increment]
  user_id int [ref: > users.id, not null]
  status OS [default: 'created']
  total "double precision" [default: -1.5]
  price decimal(10,2)
  tags text[]
  ~stamps
  Note: 'orders note'
  indexes {
    (id, user_id) [unique, name: 'ix_o']
    created_at [type: hash]
    (\`lower(status)\` [desc])
  }
  records (id, user_id) { 1, 2 }
}
Table users { id int [pk] }
Ref fk { core.orders.(id, user_id) - users.(id, id) [delete: cascade, color: #79AD51] }
Ref: users.id < O.user_id [inactive]
TableGroup "Sales" [color: #ff0] { core.orders users }
Note todo [color: #F4D03F] { 'remember to index' }
DiagramView v { Tables { * } }
/* a block
   comment */`);
    expect(a.errors).toEqual([]);
    expect(a.project).toMatchObject({ name: 'shop', databaseType: 'PostgreSQL', note: '# Shop\nTwo lines' });
    expect(a.enums[0]).toMatchObject({ schema: 'core', name: 'order_status', alias: 'OS', values: [{ name: 'created', note: 'new' }, { name: 'in progress' }, { name: 'done' }] });
    const o = a.tables[0];
    expect(o).toMatchObject({ schema: 'core', name: 'orders', alias: 'O', headerColor: '#3498DB', note: 'orders note' });
    expect(o.columns.map((c) => c.type)).toEqual(['int', 'int', 'OS', 'double precision', 'decimal(10,2)', 'text[]', 'timestamp']);
    expect(o.columns[0]).toMatchObject({ pk: true, increment: true });
    expect(o.columns[1]).toMatchObject({ notNull: true });
    expect(o.columns[3].default).toBe('-1.5');
    expect(o.columns[6]).toMatchObject({ name: 'created_at', fromPartial: 'stamps', default: '`now()`' });
    expect(o.indexes.map((i) => [i.columns.map((c) => c.name ?? c.expr), i.unique, i.name, i.type])).toEqual([[['id', 'user_id'], true, 'ix_o', undefined], [['created_at'], false, undefined, 'hash'], [['lower(status)'], false, undefined, undefined]]);
    expect(o.records?.rows).toEqual([[{ kind: 'num', text: '1' }, { kind: 'num', text: '2' }]]);
    expect(a.refs).toHaveLength(3);
    expect(a.refs[0].inline?.column.name).toBe('user_id');
    expect(a.refs[1]).toMatchObject({ name: 'fk', op: '-' });
    expect(a.refs[1].ends[0].columns).toEqual(['id', 'user_id']);
    expect(a.refs[2].settings.map((s) => s.key)).toEqual(['inactive']);
    expect(a.groups[0]).toMatchObject({ name: 'Sales', color: '#ff0' });
    expect(a.notes[0]).toMatchObject({ name: 'todo', text: 'remember to index', color: '#F4D03F' });
  });

  test('reports mistakes where they are and keeps reading the rest', () => {
    const a = parseDbml('Table a {\n  id int [pk\n}\nTable b { id int }\nRef: b.id > zz.id\nTabel c {}');
    expect(a.errors.map((e) => [e.line, e.message])).toEqual([[2, 'Missing "]" — settings are written [like, this]'], [6, 'Unexpected "Tabel" — expected Table, Ref, Enum, TableGroup, Note or Project']]);
    expect(a.tables.map((t) => t.name)).toEqual(['b']);
    expect(a.warnings.map((w) => w.message)).toEqual(['Unknown table "zz"']);
    expect(parseDbml('Table a {\n  id\n}').errors[0]).toMatchObject({ line: 2, message: 'Column "id" needs a type' });
    expect(parseDbml("Table a { n text [note: 'x }").errors[0].message).toBe('Unterminated string');
  });
});

describe('SQL', () => {
  const ast = parseDbml(`${SAMPLE}
Enum status { active "on hold" }
Table orders [note: 'All orders'] {
  id int [pk, increment]
  user_id int [not null, note: 'buyer']
  state status [default: 'active']
  made timestamp [default: \`now()\`]
  indexes { (user_id, made) [unique, name: 'ix_um'] }
}
Ref: orders.user_id > users.id [delete: cascade]
Ref: users.id <> posts.id
Records users(id, username) { 1, 'Alice' }`);

  test('PostgreSQL: types, keys, enums, indexes, comments, foreign keys on the right side, join tables, data', () => {
    const sql = toSql(ast, 'postgres');
    expect(sql).toContain('CREATE TYPE "status" AS ENUM (');
    expect(sql).toContain('"id" SERIAL PRIMARY KEY');
    expect(sql).toContain('"made" timestamp DEFAULT (now())');
    expect(sql).toContain('CREATE UNIQUE INDEX "ix_um" ON "orders" ("user_id", "made");');
    expect(sql).toContain(`COMMENT ON TABLE "orders" IS 'All orders';`);
    expect(sql).toContain('ALTER TABLE "posts" ADD CONSTRAINT "user_posts" FOREIGN KEY ("user_id") REFERENCES "users" ("id");');
    expect(sql).toContain('ALTER TABLE "follows" ADD FOREIGN KEY ("following_user_id") REFERENCES "users" ("id");');
    expect(sql).toContain('ON DELETE CASCADE');
    expect(sql).toContain('CREATE TABLE "users_posts"');
    expect(sql).toContain(`INSERT INTO "users" ("id", "username")\nVALUES\n  (1, 'Alice');`);
  });
  test('MySQL and SQL Server dialects', () => {
    const my = toSql(ast, 'mysql'), ms = toSql(ast, 'mssql');
    expect(my).toContain("`state` ENUM ('active', 'on hold') DEFAULT 'active'");
    expect(my).toContain('AUTO_INCREMENT');
    expect(my).toContain("COMMENT 'buyer'");
    expect(ms).toContain('[id] int IDENTITY(1, 1) CONSTRAINT [orders_pkey] PRIMARY KEY');
    expect(ms).toMatch(/ADD CONSTRAINT \[\w+_fkey\] FOREIGN KEY/);
    expect(ms).toContain("CHECK ([state] IN ('active', 'on hold'))");
    expect(ms).toContain('\nGO\n');
  });
  test('SQL → DBML keeps tables, keys, defaults, enums and relationships (round trip)', () => {
    for (const d of ['postgres', 'mysql', 'mssql'] as const) {
      const back = parseDbml(sqlToDbml(toSql(ast, d)));
      expect(back.errors, d).toEqual([]);
      expect(back.tables.map((t) => t.name).sort(), d).toEqual([...ast.tables.map((t) => t.name), 'users_posts'].sort());
      expect(back.tables.find((t) => t.name === 'orders')!.columns.find((c) => c.name === 'id'), d).toMatchObject({ pk: true, increment: true });
      expect(back.refs.length, d).toBe(6);
    }
    const mysql = sqlToDbml("CREATE TABLE `shop`.`customer` (`id` int unsigned NOT NULL AUTO_INCREMENT, `kind` enum('a','b c') DEFAULT 'a', `note` character varying(20), PRIMARY KEY (`id`), UNIQUE KEY `uq` (`kind`)) COMMENT='Customers';\nCREATE TABLE o (id bigserial primary key, cid int references shop.customer(id) on delete set null);");
    const m = parseDbml(mysql);
    expect(m.errors).toEqual([]);
    expect(m.tables[0]).toMatchObject({ schema: 'shop', name: 'customer', note: 'Customers' });
    expect(m.tables[0].columns.map((c) => c.type)).toEqual(['int unsigned', 'customer_kind', 'character varying(20)']);
    expect(m.refs[0].settings.map((s) => s.raw)).toEqual(['set null']);
  });
});

describe('DBML → diagram', () => {
  test('tables with flagged columns, relationships on their rows with crow\'s feet, stable ids', () => {
    const p = draw(SAMPLE);
    expect(tables(p).map((n) => n.text.title)).toEqual(['follows', 'users', 'posts']);
    const posts = byTitle(p, 'posts');
    expect(posts.columns!.find((c) => c.name === 'user_id')).toMatchObject({ fk: 'users', notNull: true });
    expect(posts.columns!.find((c) => c.name === 'id')).toMatchObject({ pk: true });
    expect(posts.transform.height).toBe(30 + 6 * 26);
    const e = dbEdges(p).find((x) => x.source.nodeId === posts.id)!;
    expect(e).toMatchObject({ source: { portId: '#col:user_id' }, target: { portId: '#col:id' }, style: { arrowStart: 'many', arrowEnd: 'one' } });
    // nothing overlaps after the first layout
    const boxes = tables(p).map((n) => n.transform);
    for (const a of boxes) for (const b of boxes) if (a !== b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true);
    // the same code again changes nothing; ids do not depend on the browser
    expect(pageFromDbml(p, SAMPLE).page).toBe(p);
    expect(draw(SAMPLE, { ...createPage('DB'), id: p.id }).nodes.map((n) => n.id)).toEqual(p.nodes.map((n) => n.id));
  });

  test('editing the code keeps where things are; a renamed table keeps its block', () => {
    let p = draw(SAMPLE);
    p = { ...p, nodes: p.nodes.map((n) => (n.text.title === 'users' ? { ...n, transform: { ...n.transform, x: 900, y: 40 } } : n)) };
    const users = byTitle(p, 'users');
    p = draw(SAMPLE.replace('  role varchar\n', '  role varchar\n  email varchar [unique]\n'), p);
    expect(byTitle(p, 'users')).toMatchObject({ id: users.id, transform: { x: 900, y: 40 } });
    expect(byTitle(p, 'users').columns!.map((c) => c.name)).toContain('email');
    const renamed = draw(SAMPLE.replace(/\busers\b/g, 'members'), p);
    expect(byTitle(renamed, 'members').id).toBe(users.id);
    expect(dbEdges(renamed)).toHaveLength(3);
  });

  test('groups become coloured containers around their tables; sticky notes become notes', () => {
    const p = draw(`${SAMPLE}\nTableGroup social [color: #3498db] { users follows }\nNote todo { 'index posts.user_id' }`);
    const g = p.nodes.find((n) => n.dbml === 'group:social')!;
    expect(g.kind).toBe('container');
    expect(byTitle(p, 'users').parentId).toBe(g.id);
    expect(byTitle(p, 'posts').parentId).toBeUndefined();
    const u = byTitle(p, 'users').transform;
    expect(g.transform.x).toBeLessThan(u.x); expect(g.transform.x + g.transform.width).toBeGreaterThan(u.x + u.width);
    expect(p.nodes.indexOf(g)).toBeLessThan(p.nodes.indexOf(byTitle(p, 'users'))); // drawn behind
    expect(p.nodes.find((n) => n.dbml === 'note:todo')).toMatchObject({ type: 'note', text: { title: 'index posts.user_id' } });
  });

  test('a relationship ends on its column\'s row, on the side facing the other table', () => {
    const p = draw(SAMPLE);
    const posts = byTitle(p, 'posts'), users = byTitle(p, 'users');
    const toward = { x: users.transform.x + users.transform.width / 2, y: users.transform.y + users.transform.height / 2 };
    const a = anchorFor(posts, toward, '#col:user_id');
    expect(a.p.y).toBeCloseTo(posts.transform.y + 30 + 26 * 3.5);
    expect(a.side).toBe(users.transform.x > posts.transform.x ? 'e' : 'w');
  });
});

describe('canvas → code', () => {
  test('renaming a table renames it everywhere in the code', () => {
    const p = editNode(draw(SAMPLE), 'users', (n) => ({ ...n, text: { ...n.text, title: 'accounts' } }));
    expect(p.dbml).toContain('Table accounts {');
    expect(p.dbml).toContain('Ref user_posts: posts.user_id > accounts.id // many-to-one');
    expect(p.dbml).toContain('Ref: accounts.id < follows.following_user_id');
    expect(byTitle(p, 'accounts').dbml).toBe('table:public.accounts');
    expect(dbEdges(p)).toHaveLength(3);
  });

  test('column edits: rename (also in refs), retype, flags, add and remove — comments and other code untouched', () => {
    const p0 = draw(SAMPLE);
    const p = editNode(p0, 'users', (n) => ({ ...n, columns: [
      { ...n.columns![0], name: 'uid' }, { ...n.columns![1], type: 'varchar(80)', unique: true },
      { name: 'email', type: 'varchar', notNull: true }, n.columns![3]
    ] }));
    expect(p.dbml).toContain('Table users {\n  uid integer [pk]\n  username "varchar(80)" [unique]\n  email varchar [not null]\n  created_at timestamp\n}'.replace('"varchar(80)"', 'varchar(80)'));
    expect(p.dbml).toContain('Ref user_posts: posts.user_id > users.uid // many-to-one');
    expect(p.dbml).toContain('// Use DBML to define your database structure');
    expect(parseDbml(p.dbml!).errors).toEqual([]);
  });

  test('deleting a table removes it and its relationships; deleting a relationship removes its Ref', () => {
    const p0 = draw(SAMPLE);
    const follows = byTitle(p0, 'follows');
    const gone = syncCanvasEdit(p0, { ...p0, nodes: p0.nodes.filter((n) => n.id !== follows.id), edges: p0.edges.filter((e) => e.source.nodeId !== follows.id && e.target.nodeId !== follows.id) })!;
    expect(gone.dbml).not.toContain('follows');
    expect(gone.dbml).toContain('Ref user_posts');
    const e = dbEdges(p0).find((x) => x.dbml!.includes('posts'))!;
    const noRef = syncCanvasEdit(p0, { ...p0, edges: p0.edges.filter((x) => x.id !== e.id) })!;
    expect(noRef.dbml).not.toContain('user_posts');
    expect(parseDbml(noRef.dbml!).refs).toHaveLength(2);
  });

  test('a connector drawn from a row to a table becomes a Ref; a table dropped on the page becomes a Table', () => {
    const p0 = draw(SAMPLE);
    const posts = byTitle(p0, 'posts'), follows = byTitle(p0, 'follows');
    const drawn: DiagramEdge = { ...p0.edges[0], id: 'e-new', dbml: undefined, source: { nodeId: follows.id, portId: '#col:created_at' }, target: { nodeId: posts.id, portId: '@w:0.1' }, waypoints: [] };
    const fresh = createNode('table', 0, 0, p0.layers[0].id, { text: { title: 'tags' }, columns: [{ name: 'id', type: 'int', pk: true }, { name: 'label', type: 'text' }] });
    const p = syncCanvasEdit(p0, { ...p0, nodes: [...p0.nodes, fresh], edges: [...p0.edges, drawn] })!;
    expect(p.dbml).toContain('Ref: follows.created_at > posts.id');
    expect(p.dbml).toContain('Table tags {\n  id int [pk]\n  label text\n}');
    expect(p.edges.some((x) => x.id === 'e-new')).toBe(false); // replaced by the relationship's connector
    expect(dbEdges(p)).toHaveLength(4);
    expect(p.nodes.find((n) => n.id === fresh.id)?.dbml).toBe('table:public.tags');
  });

  test('changing a relationship\'s ends, colour or line style on the canvas rewrites its Ref', () => {
    const p0 = draw(SAMPLE);
    const e = dbEdges(p0).find((x) => x.dbml!.includes('posts'))!;
    const edit = (style: Partial<DiagramEdge['style']>) => syncCanvasEdit(p0, { ...p0, edges: p0.edges.map((x) => (x.id === e.id ? { ...x, style: { ...x.style, ...style } } : x)) })!;
    expect(edit({ arrowEnd: 'many' }).dbml).toContain('Ref user_posts: posts.user_id <> users.id // many-to-one');
    expect(edit({ arrowEnd: 'zeroOne' }).dbml).toContain('Ref user_posts: posts.user_id >? users.id');
    const styled = edit({ color: '#e74c3c', dash: 'dashed' });
    expect(styled.dbml).toContain('Ref user_posts: posts.user_id > users.id [color: #e74c3c, inactive]');
    const ref = parseDbml(styled.dbml!).refs.find((r) => r.name === 'user_posts')!;
    expect(ref.settings.map((x) => x.key)).toEqual(['color', 'inactive']);
    expect(dbEdges(styled).find((x) => x.dbml!.includes('posts'))!.style).toMatchObject({ color: '#e74c3c', dash: 'dashed' });
  });

  test('header colour, table note, group membership and sticky notes', () => {
    const p0 = draw(`${SAMPLE}\nTableGroup social { users }\nNote todo { 'a' }`);
    const colour = editNode(p0, 'posts', (n) => ({ ...n, style: { ...n.style, stroke: '#3498db' }, tooltip: 'Blog posts' }));
    expect(colour.dbml).toContain('Table posts [headercolor: #3498db, note: \'Blog posts\'] {');
    const g = p0.nodes.find((n) => n.dbml === 'group:social')!;
    const moved = editNode(p0, 'follows', (n) => ({ ...n, parentId: g.id }));
    expect(parseDbml(moved.dbml!).groups[0].members.map((m) => m.table[0])).toEqual(['users', 'follows']);
    const left = editNode(p0, 'users', (n) => ({ ...n, parentId: undefined }));
    expect(parseDbml(left.dbml!).groups[0].members).toEqual([]);
    const note = syncCanvasEdit(p0, { ...p0, nodes: p0.nodes.map((n) => (n.dbml === 'note:todo' ? { ...n, text: { title: 'two\nlines' } } : n)) })!;
    expect(note.dbml).toContain("Note todo { '''two\nlines''' }");
  });

  test('moving and resizing never touches the code; broken code is never patched', () => {
    const p0 = draw(SAMPLE);
    expect(editNode(p0, 'users', (n) => ({ ...n, transform: { ...n.transform, x: 5000 } }))).toBeUndefined();
    const broken = { ...p0, dbml: SAMPLE + '\nTable {' };
    expect(syncCanvasEdit(broken, { ...broken, nodes: broken.nodes.map((n) => (n.text.title === 'users' ? { ...n, text: { title: 'x' } } : n)) })).toBeUndefined();
  });
});
