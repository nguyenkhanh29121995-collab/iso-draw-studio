import { describe, expect, test } from 'vitest';
import { parseDbml } from '../../src/core/dbml/parse';
import { acceptCompletion, completeAt } from '../../src/core/dbml/complete';
import { formatDbml, toggleComment } from '../../src/core/dbml/format';
import { diffSchemas, migrationSql } from '../../src/core/dbml/diff';
import { docsHtml, docsMarkdown, noteHtml } from '../../src/core/dbml/docs';
import { prismaToDbml, railsToDbml } from '../../src/core/dbml/import-orm';
import { toSql } from '../../src/core/dbml/sql';
import { sniffText } from '../../src/core/io/text-import';

const AST = parseDbml(`Enum status { active banned }
Table users { id integer [pk]\n  email varchar\n  status status }
Table core.events { id int }
TableGroup g { users }
Note n1 { 'x' }`);
const labels = (src: string, at = src.length, explicit = false) => completeAt(src, at, AST, explicit)?.items.map((c) => c.label) ?? [];

describe('DBML suggestions', () => {
  test('statements at the top level, with snippets', () => {
    expect(labels('Ta')).toEqual(['Table', 'TableGroup', 'TablePartial', 'Metadata']);
    expect(labels('T')).toEqual(['Table', 'TableGroup', 'TablePartial']);
    expect(labels('', 0, true).slice(0, 3)).toEqual(['Table', 'Ref', 'Enum']);
    expect(labels('  ')).toEqual([]); // indentation alone: nothing pops up
    const r = completeAt('Tab', 3, AST)!;
    const done = acceptCompletion('Tab', r, r.items[0]);
    expect(done.text).toBe('Table  {\n  id integer [pk, increment]\n}');
    expect(done.caret).toBe(6);
  });
  test('types and enums for a column, settings inside [ ], values after delete:', () => {
    expect(labels('Table t {\n  name ').slice(0, 3)).toEqual(['status', 'integer', 'int']);
    expect(labels('Table t {\n  name va')).toEqual(['varchar', 'varchar(255)', 'interval']);
    expect(labels('Table t {\n  id int [').slice(0, 4)).toEqual(['pk', 'not null', 'null', 'unique']);
    expect(labels('Table t [h')).toEqual(['headercolor']);
    expect(labels('Ref: a.b > c.d [delete: ')).toEqual(['cascade', 'restrict', 'set null', 'set default', 'no action']);
    expect(labels('Ref: a.b > c.d [')).toEqual(['delete', 'update', 'color', 'note', 'inactive', 'polymorphic']);
  });
  test('tables, the columns of "table.", operators in Ref and Dep', () => {
    expect(labels('Ref: u')).toEqual(['users']);
    expect(labels('Ref: users.')).toEqual(['id', 'email', 'status']);
    expect(labels('Ref: core.')).toEqual(['events']);
    expect(labels('Ref: users.id ')).toEqual(['>', '<', '-', '<>']);
    expect(labels('Dep: users.id ')).toEqual(['->', '<-']);
    expect(labels('Dep: users.id -> ')).toEqual(['users', 'core.events']);
  });
  test('what blocks can list: groups, views, metadata, indexes; nothing in strings or comments', () => {
    expect(labels('TableGroup x {\n  ', undefined, true)).toEqual(['users', 'core.events']);
    expect(labels('DiagramView v {\n  T')).toEqual(['Tables', 'TableGroups']);
    expect(labels('DiagramView v {\n  TableGroups { ', undefined, true)).toEqual(['g']);
    expect(labels('DiagramView v {\n  Notes { ', undefined, true)).toEqual(['n1']);
    expect(labels('Table users {\n  id int\n  indexes {\n    (e')).toEqual(['email']);
    expect(labels("Note x { 'Ta")).toEqual([]);
    expect(labels('// Ta')).toEqual([]);
  });
});

describe('DBML formatting', () => {
  test('indents, lines columns up, keeps comments and multi-line strings, never changes meaning', () => {
    const src = "Table users   {\nid integer [pk]   // key\n      email_address varchar(255) [unique, not null]\n  \"full name\" varchar\nnote: '''\n    keep\n      this\n  '''\nindexes {\n(email_address)\n}\n}\n\n\n\nRef: users.id < posts.user_id\nTable posts {\nid int\n}\n";
    const out = formatDbml(src);
    expect(out).toBe("Table users {\n  id            integer      [pk] // key\n  email_address varchar(255) [unique, not null]\n  \"full name\"   varchar\n  note: '''\n    keep\n      this\n  '''\n  indexes {\n    (email_address)\n  }\n}\n\nRef: users.id < posts.user_id\n\nTable posts {\n  id int\n}\n");
    expect(formatDbml(out)).toBe(out);
    expect(formatDbml('Table a {\n  id int [pk\n}')).toBe('Table a {\n  id int [pk\n}'); // broken code is left alone
  });
  test('Ctrl+/ comments and uncomments lines', () => {
    const a = toggleComment('Table a {\n  id int\n  b int\n}', 12, 25);
    expect(a.text).toBe('Table a {\n  // id int\n  // b int\n}');
    expect(toggleComment(a.text, 12, 30).text).toBe('Table a {\n  id int\n  b int\n}');
  });
});

describe('Schema migrations', () => {
  const OLD = parseDbml(`Enum status { new paid }
Table users { id int [pk]\n  email varchar [unique]\n  name varchar }
Table posts { id int [pk]\n  user_id int\n  body text }
Table legacy { x int }
Ref: posts.user_id > users.id
Table logs { id int\n  indexes { (id) } }`);
  const NEW = parseDbml(`Enum status { new paid refunded }
Table users { id int [pk]\n  email text [not null]\n  full_name varchar\n  age int [default: 0] }
Table articles { id int [pk]\n  user_id int\n  body text }
Table tags { id int [pk]\n  label varchar [not null]\n  indexes { (label) [unique] } }
Ref: articles.user_id > users.id [delete: cascade]
Table logs { id int\n  indexes { (id) [unique] } }`);
  test('the change list: renames, adds, drops, type / null / default / unique changes', () => {
    const d = diffSchemas(OLD, NEW);
    expect(d.changes.map((c) => `${c.kind} ${c.object} ${c.name}${c.detail ? ' : ' + c.detail : ''}`)).toEqual([
      'rename table posts : articles',
      'add enum value status.refunded',
      'add table tags : 2 columns',
      'add column users.full_name : varchar',
      'add column users.age : int',
      'drop column users.name',
      'change column users.email : varchar → text',
      'change column users.email : null → not null',
      'drop index users.email : unique',
      'add index logs_index_0 : u(id)',
      'drop index logs_index_0 : (id)',
      'drop table legacy',
      'add foreign key articles.user_id → users.id',
      'drop foreign key posts.user_id → users.id'
    ]);
    expect(d.changes.filter((c) => c.destructive).map((c) => c.name)).toEqual(['users.name', 'legacy']);
    expect(diffSchemas(NEW, NEW).changes).toEqual([]);
    // a renamed column (same shape, one each way)
    const r = diffSchemas(parseDbml('Table t { a int\n b text }'), parseDbml('Table t { a int\n c text }'));
    expect(r.changes).toEqual([{ kind: 'rename', object: 'column', name: 't.b', detail: 'c' }]);
  });
  test('ALTER scripts per database, in a safe order', () => {
    const pg = migrationSql(OLD, NEW, 'postgres');
    const order = ['DROP CONSTRAINT "posts_user_id_fkey"', 'ALTER TABLE "posts" RENAME TO "articles"', 'CREATE TABLE "tags"', 'ADD COLUMN "age" int DEFAULT 0',
      'ALTER COLUMN "email" TYPE text USING "email"::text', 'ALTER COLUMN "email" SET NOT NULL', 'DROP CONSTRAINT "users_email_key"', 'DROP COLUMN "name"', 'DROP TABLE "legacy"',
      'CREATE UNIQUE INDEX "tags_index_0"', 'ALTER TABLE "articles" ADD FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE'];
    const at = order.map((s) => pg.indexOf(s));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(pg).toContain(`ALTER TYPE "status" ADD VALUE 'refunded';`);
    const my = migrationSql(OLD, NEW, 'mysql');
    expect(my).toContain('RENAME TABLE `posts` TO `articles`;');
    expect(my).toContain('ALTER TABLE `users` MODIFY COLUMN `email` text NOT NULL;');
    expect(my).toContain('ALTER TABLE `users` DROP INDEX `email`;');
    const ms = migrationSql(OLD, NEW, 'mssql');
    expect(ms).toContain("EXEC sp_rename 'dbo.posts', 'articles';\nGO");
    expect(ms).toContain('ALTER TABLE [users] ALTER COLUMN [email] nvarchar(max) NOT NULL;');
    expect(migrationSql(NEW, NEW, 'postgres')).toContain('-- Nothing changed.');
  });
  test('keys get the names the migration drops them by (SQL Server, MySQL)', () => {
    const ast = parseDbml('Table a { id int [pk]\n  code varchar [unique] }\nTable b { id int [pk]\n  a_id int }\nRef: b.a_id > a.id');
    const ms = toSql(ast, 'mssql');
    expect(ms).toContain('[id] int CONSTRAINT [a_pkey] PRIMARY KEY');
    expect(ms).toContain('[code] nvarchar(255) CONSTRAINT [a_code_key] UNIQUE');
    expect(ms).toContain('ALTER TABLE [b] ADD CONSTRAINT [b_a_id_fkey] FOREIGN KEY');
    expect(toSql(ast, 'mysql')).toContain('ALTER TABLE `b` ADD CONSTRAINT `b_a_id_fkey` FOREIGN KEY');
    expect(toSql(ast, 'postgres')).toContain('ALTER TABLE "b" ADD FOREIGN KEY'); // PostgreSQL's own default name is the same
    const dropped = migrationSql(ast, parseDbml('Table a { id int [pk]\n  code varchar [unique] }\nTable b { id int [pk]\n  a_id int }'), 'mssql');
    expect(dropped).toContain('ALTER TABLE [b] DROP CONSTRAINT [b_a_id_fkey];');
  });
});

describe('Documentation and imports', () => {
  const SRC = `Project shop { database_type: 'PostgreSQL'\n  Note: '''# Shop\n**Orders** and \`users\`''' }
Table users [owner: 'crm'] { id int [pk]\n  email varchar [unique, note: 'login <b>'] }
Table orders { id int [pk]\n  user_id int [not null]\n  records { 1, 7 } }
Table daily { day date }
Ref: orders.user_id > users.id [note: 'buyer']
Dep: orders -> daily.day [note: 'per day']
Enum state { a b }`;
  const tr = (s: string, v?: Record<string, string | number>) => Object.entries(v ?? {}).reduce((o, [k, x]) => o.replaceAll(`{${k}}`, String(x)), s);
  test('HTML: tables, keys, relationships both ways, lineage, sample data, escaped notes, search', () => {
    const html = docsHtml(parseDbml(SRC), { title: 'shop', tr, lang: 'en', generated: 'today', svg: '<svg id="d"></svg>' });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<section class="table" id="table-users"');
    expect(html).toContain('login &lt;b&gt;'); // notes are escaped
    expect(html).toContain('<b>owner</b> crm');
    expect(html).toContain('user_id → users.id (n:1) — buyer');
    expect(html).toContain('← orders.user_id → id (n:1)');
    expect(html).toContain('built from orders → day — per day');
    expect(html).toContain('<h4>Sample data</h4>');
    expect(html).toContain('<svg id="d"></svg>');
    expect(html).toContain('<h3>Shop</h3><p><b>Orders</b> and <code>users</code></p>');
    expect(html).toContain("q.addEventListener('input'");
  });
  test('Markdown', () => {
    const md = docsMarkdown(parseDbml(SRC), { title: 'shop', tr });
    expect(md).toContain('## users');
    expect(md).toContain('| `email` | varchar | UNIQUE | login <b> |');
    expect(md).toContain('- **state**: a, b');
    expect(noteHtml('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>');
  });
  test('a Prisma schema becomes DBML (maps, relations, one-to-one, implicit many-to-many, indexes)', () => {
    const prisma = `datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\nenum Role {\n  USER\n  ADMIN\n}\n/// A person\nmodel User {\n  id Int @id @default(autoincrement())\n  email String @unique @db.VarChar(255)\n  role Role @default(USER)\n  profile Profile?\n  tags Tag[]\n  createdAt DateTime @default(now()) @map("created_at")\n  @@map("users")\n}\nmodel Profile {\n  id Int @id\n  user User @relation(fields: [userId], references: [id], onDelete: Cascade)\n  userId Int @unique @map("user_id")\n}\nmodel Tag {\n  id Int @id\n  name String\n  users User[]\n  @@index([name])\n}`;
    expect(sniffText(prisma)).toBe('prisma');
    const dbml = prismaToDbml(prisma);
    const ast = parseDbml(dbml);
    expect(ast.errors).toEqual([]);
    expect(ast.warnings).toEqual([]);
    expect(dbml).toContain("Table users [note: 'A person'] {");
    expect(dbml).toContain('email varchar(255) [unique, not null]');
    expect(dbml).toContain("role Role [default: 'USER', not null]");
    expect(dbml).toContain('created_at timestamp [default: `now()`, not null]');
    expect(dbml).toContain('Ref: Profile.user_id - users.id [delete: cascade]');
    expect(dbml).toContain('Ref: Tag.id <> users.id');
    expect(ast.tables.find((t) => t.name === 'Tag')!.indexes[0].columns[0].name).toBe('name');
  });
  test('a Rails schema.rb becomes DBML', () => {
    const rb = `ActiveRecord::Schema[7.1].define(version: 2024_01_01_000000) do\n  create_table "users", force: :cascade do |t|\n    t.string "email", default: "", null: false\n    t.decimal "balance", precision: 10, scale: 2\n    t.timestamps\n    t.index ["email"], name: "index_users_on_email", unique: true\n  end\n  create_table "posts", id: :uuid do |t|\n    t.bigint "author_id", null: false\n    t.text "body", comment: "markdown"\n  end\n  add_foreign_key "posts", "users", column: "author_id", on_delete: :cascade\nend`;
    expect(sniffText(rb)).toBe('rails');
    const dbml = railsToDbml(rb);
    const ast = parseDbml(dbml);
    expect(ast.errors).toEqual([]);
    expect(ast.warnings).toEqual([]);
    expect(dbml).toContain('id bigint [pk, increment]');
    expect(dbml).toContain("email varchar [not null, default: '']");
    expect(dbml).toContain('balance decimal(10,2)');
    expect(dbml).toContain('created_at timestamp [not null]');
    expect(dbml).toContain("(email) [unique, name: 'index_users_on_email']");
    expect(dbml).toContain('id uuid [pk, default: `gen_random_uuid()`]');
    expect(dbml).toContain("body text [note: 'markdown']");
    expect(dbml).toContain('Ref: posts.author_id > users.id [delete: cascade]');
  });
  test('DBML with Enum blocks is still DBML, not Prisma', () => {
    expect(sniffText('Enum s { a }\nTable t { s s }')).toBe('dbml');
  });
});
