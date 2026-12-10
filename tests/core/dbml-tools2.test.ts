import { describe, expect, test } from 'vitest';
import { parseDbml, polymorphicOf } from '../../src/core/dbml/parse';
import { toSql } from '../../src/core/dbml/sql';
import { sqlToDbml } from '../../src/core/dbml/sql-import';
import { diffSchemas, migrationSql } from '../../src/core/dbml/diff';
import { formatDbml } from '../../src/core/dbml/format';
import { completeAt, statementStart } from '../../src/core/dbml/complete';
import { applyEdits } from '../../src/core/dbml/refactor';
import { lintDbml } from '../../src/core/dbml/lint';
import { catalogQuery, catalogToDbml, readCatalogRows } from '../../src/core/dbml/catalog';
import { sampleRecords, selectQuery } from '../../src/core/dbml/query';
import { toEloquent, toJpa, toLaravelMigration } from '../../src/core/dbml/codegen';
import { jpaToDbml, laravelToDbml } from '../../src/core/dbml/code-import';
import { flywayName, laravelMigration, liquibaseChangelog } from '../../src/core/dbml/migrate-formats';
import { parseFocus, relatedTables, focusView } from '../../src/core/dbml/reconcile';
import { pageFromDbml } from '../../src/core/dbml/patch';
import { createPage } from '../../src/core/model';
import { DbmlHighlighter, highlightDbml } from '../../src/ui/dbmlHighlight';
import { sniffText } from '../../src/core/io/text-import';
import { codeHash, gitPull, gitPush, parseGitUrl, webUrl } from '../../src/state/dbGit';

const clean = (code: string) => { const ast = parseDbml(code); expect(ast.errors).toEqual([]); return ast; };

describe('DBML syntax additions', () => {
  test('types of several words: unsigned, double precision, character varying, with time zone', () => {
    const ast = clean(`Table t {
  id int unsigned [pk, increment]
  a double precision
  b character varying(255) [not null]
  c timestamp with time zone
  d timestamp with local time zone
  e decimal(10, 2) unsigned zerofill
}`);
    expect(ast.tables[0].columns.map((c) => c.type)).toEqual(['int unsigned', 'double precision', 'character varying(255)', 'timestamp with time zone', 'timestamp with local time zone', 'decimal(10, 2) unsigned zerofill']);
    expect(formatDbml('Table t {\n  id   int   unsigned [pk]\n}')).toContain('id int unsigned [pk]');
    const pg = toSql(ast, 'postgres');
    expect(pg).toContain('"id" SERIAL PRIMARY KEY');
    expect(pg).toContain('"e" decimal(10, 2)\n);');
    expect(toSql(ast, 'mysql')).toContain('`id` int unsigned AUTO_INCREMENT PRIMARY KEY');
    expect(parseDbml(sqlToDbml('CREATE TABLE t (id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, n BIGINT UNSIGNED);')).tables[0].columns.map((c) => c.type)).toEqual(['int unsigned', 'bigint unsigned']);
  });

  test('polymorphic relationships: dotted, labelled, no foreign key', () => {
    const src = `Table posts { id int [pk] }
Table videos { id int [pk] }
Table comments { id int [pk]\n commentable_id int\n commentable_type varchar }
Ref: comments.commentable_id > posts.id [polymorphic: 'Post']
Ref: comments.commentable_id > videos.id [polymorphic: 'kind = video']`;
    const ast = clean(src);
    expect(polymorphicOf(ast.refs[0])).toEqual({ side: 0, typeColumn: 'commentable_type', value: 'Post' });
    expect(polymorphicOf(ast.refs[1])).toEqual({ side: 0, typeColumn: 'kind', value: 'video' });
    const page = pageFromDbml(createPage('x'), src, true).page;
    expect(page.edges.map((e) => [e.label, e.style.dash])).toEqual([['commentable_type = Post', 'dotted'], ['kind = video', 'dotted']]);
    const sql = toSql(ast, 'postgres');
    expect(sql).not.toContain('FOREIGN KEY');
    expect(sql).toContain("-- comments.commentable_id → posts.id when commentable_type = 'Post' (polymorphic: no foreign key)");
    expect(diffSchemas(parseDbml('Table posts { id int [pk] }'), ast).changes.some((c) => c.object === 'foreign key')).toBe(false);
  });
});

describe('big schemas', () => {
  const big = Array.from({ length: 1200 }, (_, i) => `Table t${i} {\n  id int [pk]\n  name varchar\n}\n`).join('');
  test('suggestions read only the statement around the caret', () => {
    const at = big.length - 4;
    expect(statementStart(big, at)).toBe(big.lastIndexOf('Table t1199'));
    expect(statementStart('Table a { id int }', 10)).toBe(0);
    const ast = parseDbml(big);
    const src = big.replace(/\}\n$/, '  x \n}\n');
    expect(completeAt(src, src.length - 3, ast, true)?.items.map((c) => c.label).slice(0, 2)).toEqual(['integer', 'int']);
  });
  test('the editor colours lines incrementally, the same as all at once', () => {
    const text = "Table a [note: '''multi\nline'''] {\n  id int /* a\n b */ [pk]\n}\nRef: a.id > b.id";
    const h = new DbmlHighlighter();
    h.update(text);
    expect(h.lines(0, h.lineCount).join('\n') + '\n').toBe(highlightDbml(text));
    const edited = text.replace('id int', 'id bigint');
    h.update(edited);
    expect(h.lines(2, h.lineCount)).toEqual(highlightDbml(edited).split('\n').slice(2, h.lineCount));
    expect(h.lines(3, 4)[0]).toContain('dh-c'); // inside the block comment begun the line before
  });
});

describe('schema check', () => {
  const src = `Project p { database_type: 'Oracle' }
Enum unused_e { a b }
Table users {
  id bigint [pk]
  email varchar(120)
  orderCount int
  first_name varchar
  last_name varchar
  created_at timestamp
}
Table orders {
  id int [pk]
  user_id int [ref: > users.id]
  total_amount double
  "order" varchar
  indexes {
    (id, total_amount)
    (id)
  }
}
Table logs {
  message varchar
}
Table products { id int [pk]\n code varchar }
Table order_items { id int [pk]\n product_code varchar [ref: > products.code] }`;
  const ast = clean(src);
  const issues = lintDbml(src, ast);
  const rules = issues.map((i) => i.rule);
  test('finds what a reviewer would point out', () => {
    for (const r of ['fk-index', 'fk-type', 'money-float', 'reserved', 'no-pk', 'ref-not-unique', 'dup-index', 'enum-unused', 'naming', 'orphan'] as const) expect(rules, r).toContain(r);
    expect(issues.find((i) => i.rule === 'fk-type')!.message).toBe('orders.user_id is int but points at users.id, which is bigint');
    expect(issues.find((i) => i.rule === 'fk-index')!.line).toBe(13);
    expect(issues.every((i, k) => k === 0 || !(issues[k - 1].level === 'info' && i.level === 'warning'))).toBe(true);
  });
  test('fixes are edits that leave valid code', () => {
    for (const i of issues.filter((x) => x.fix)) {
      const fixed = applyEdits(src, i.fix!.edits());
      expect(parseDbml(fixed).errors, i.rule).toEqual([]);
      expect(lintDbml(fixed, parseDbml(fixed)).filter((x) => x.rule === i.rule && x.message === i.message), i.rule).toEqual([]);
    }
  });
  test('NoSQL and clean schemas', () => {
    expect(lintDbml('Table a { id int [pk] }', parseDbml('Table a { id int [pk] }'))).toEqual([]);
    const c = `Project p { database_type: 'Cassandra' }\nTable ks.t { a text\n b text }`;
    expect(lintDbml(c, parseDbml(c)).map((i) => i.rule)).toEqual(['no-partition-key']);
  });
});

describe('related tables and comparison', () => {
  test('a focus view shows the table and its neighbours', () => {
    const src = `Table a { id int [pk] }\nTable b { id int [pk]\n a_id int [ref: > a.id] }\nTable c { id int [pk]\n b_id int [ref: > b.id] }\nTable d { id int [pk] }\nDep: c -> d`;
    const ast = clean(src);
    expect([...relatedTables(ast, 'public.a', 1)].map((t) => t.name).sort()).toEqual(['a', 'b']);
    expect([...relatedTables(ast, 'public.a', 3)].map((t) => t.name).sort()).toEqual(['a', 'b', 'c', 'd']);
    expect(parseFocus(focusView('public.a', 2))).toEqual({ table: 'public.a', depth: 2 });
    const page = pageFromDbml({ ...createPage('x'), dbmlView: focusView('public.c', 1) }, src, true).page;
    expect(page.nodes.filter((n) => n.dbml?.startsWith('table:') && !n.hidden).map((n) => n.text.title).sort()).toEqual(['b', 'c', 'd']);
  });
});

describe('reading a running database', () => {
  test('one query per database, with the same columns', () => {
    for (const db of ['postgres', 'mysql', 'mssql', 'oracle', 'oracle11'] as const) {
      const q = catalogQuery(db);
      for (const col of ['kind', 'table_schema', 'table_name', 'column_name', 'is_unique']) expect(q, db).toContain(col);
    }
    expect(catalogQuery('oracle')).toContain('user_tab_identity_cols');
    expect(catalogQuery('oracle11')).not.toContain('user_tab_identity_cols');
  });
  const H = 'kind\ttable_schema\ttable_name\tcolumn_name\tposition\tdata_type\tnullable\tdefault_value\tis_identity\tcomment\tconstraint_name\tref_schema\tref_table\tref_column\tdelete_rule\tis_unique';
  const row = (...v: string[]) => v.join('\t');
  const pg = [H,
    row('column', 'public', 'users', 'id', '1', 'bigint', 'NO', '', 'YES', '', '', '', '', '', '', ''),
    row('column', 'public', 'users', 'email', '2', 'character varying(120)', 'NO', '', 'NO', 'Login', '', '', '', '', '', ''),
    row('column', 'public', 'users', 'status', '3', 'user_status', 'NO', "'active'::user_status", 'NO', '', '', '', '', '', '', ''),
    row('column', 'public', 'orders', 'id', '1', 'integer', 'NO', "nextval('orders_id_seq'::regclass)", 'NO', '', '', '', '', '', '', ''),
    row('column', 'public', 'orders', 'user_id', '2', 'bigint', 'NO', '', 'NO', '', '', '', '', '', '', ''),
    row('pk', 'public', 'users', 'id', '1', '', '', '', '', '', 'users_pkey', '', '', '', '', ''),
    row('pk', 'public', 'orders', 'id', '1', '', '', '', '', '', 'orders_pkey', '', '', '', '', ''),
    row('unique', 'public', 'users', 'email', '1', '', '', '', '', '', 'users_email_key', '', '', '', '', ''),
    row('fk', 'public', 'orders', 'user_id', '1', '', '', '', '', '', 'orders_user_fk', 'public', 'users', 'id', 'CASCADE', ''),
    row('index', 'public', 'orders', 'user_id', '1', '', '', '', '', '', 'orders_user_idx', '', '', '', '', 'NO'),
    row('enum', 'public', 'user_status', 'active', '1', '', '', '', '', '', '', '', '', '', '', ''),
    row('enum', 'public', 'user_status', 'banned', '2', '', '', '', '', '', '', '', '', '', '', '')].join('\n');
  test('pasted rows become tables, keys, indexes, enums and relationships', () => {
    const r = catalogToDbml(pg, { db: 'postgres', name: 'shop' });
    expect(r).toMatchObject({ tables: 2, refs: 1 });
    const ast = clean(r.dbml);
    const users = ast.tables.find((t) => t.name === 'users')!;
    expect(users.columns.map((c) => [c.name, c.type, c.pk, c.notNull, c.unique, c.increment])).toEqual([['id', 'bigint', true, false, false, true], ['email', 'varchar(120)', false, true, true, false], ['status', 'user_status', false, true, false, false]]);
    expect(users.columns[1].note).toBe('Login');
    expect(users.columns[2].default).toBe("'active'");
    expect(ast.tables.find((t) => t.name === 'orders')!.columns[0].increment).toBe(true);
    expect(ast.refs[0].settings.map((s) => s.raw)).toEqual(['cascade']);
    expect(ast.enums[0].values.map((v) => v.name)).toEqual(['active', 'banned']);
  });
  test('boxed output, CSV and JSON read the same', () => {
    const boxed = `+--------+--------------+------------+-------------+----------+-----------+----------+\n| kind   | table_schema | table_name | column_name | position | data_type | nullable |\n+--------+--------------+------------+-------------+----------+-----------+----------+\n| column | app          | t          | id          |        1 | int       | NO       |\n+--------+--------------+------------+-------------+----------+-----------+----------+\n1 row in set (0.00 sec)`;
    expect(readCatalogRows(boxed)).toEqual([{ kind: 'column', table_schema: 'app', table_name: 't', column_name: 'id', position: '1', data_type: 'int', nullable: 'NO' }]);
    expect(readCatalogRows('kind,table_name,column_name,comment\ncolumn,t,"a,b","say ""hi"""')[0]).toMatchObject({ column_name: 'a,b', comment: 'say "hi"' });
    expect(readCatalogRows('[{"KIND":"column","TABLE_NAME":"T","COLUMN_NAME":"ID","DATA_TYPE":"NUMBER(10)"}]')[0]).toMatchObject({ kind: 'column', table_name: 'T' });
    expect(() => readCatalogRows('a\tb\n1\t2')).toThrow(/header/);
    const ora = catalogToDbml('[{"KIND":"column","TABLE_SCHEMA":"APP","TABLE_NAME":"LOANS","COLUMN_NAME":"ID","POSITION":1,"DATA_TYPE":"NUMBER(19)","NULLABLE":"NO","IS_IDENTITY":"YES"}]', { db: 'oracle', lowercase: true });
    expect(ora.dbml).toContain('Table loans {\n  id bigint [increment, not null]');
  });
});

describe('queries and sample data', () => {
  const src = `Enum st { new paid }
Table users { id int [pk, increment]\n full_name varchar(60) [not null]\n email varchar(120) [unique, not null] }
Table orders { id int [pk, increment]\n user_id int [not null, ref: > users.id]\n status st }
Table order_items { id int [pk]\n order_id int [not null, ref: > orders.id]\n product_id int [ref: > products.id] }
Table products { id int [pk]\n sku varchar(20) [unique] }
Table notes { id int [pk]\n notable_id int\n notable_type varchar }
Ref: notes.notable_id > products.id [polymorphic: 'Product']`;
  const ast = clean(src);
  const T = (n: string) => ast.tables.find((t) => t.name === n)!;
  test('SELECT joins along relationships, through the tables between', () => {
    const q = selectQuery(ast, [T('users'), T('products')], 'postgres').sql;
    expect(q).toMatch(/FROM users u\nLEFT JOIN orders o ON o\.user_id = u\.id\nLEFT JOIN order_items oi ON oi\.order_id = o\.id\nLEFT JOIN products p ON p\.id = oi\.product_id\nLIMIT 100;/);
    expect(selectQuery(ast, [T('order_items'), T('users')], 'mssql', 10).sql).toMatch(/^SELECT TOP 10[^]*JOIN orders o ON o\.id = oi\.order_id\nJOIN users u ON u\.id = o\.user_id;$/);
    expect(selectQuery(ast, [T('products'), T('notes')], 'oracle').sql).toContain("LEFT JOIN notes n ON n.notable_id = p.id AND n.notable_type = 'Product'\nFETCH FIRST 100 ROWS ONLY;");
    expect(selectQuery(ast, [T('users')], 'oracle11').sql).toMatch(/^SELECT \* FROM \([^]*\) WHERE ROWNUM <= 100;$/);
    expect(selectQuery(clean('Table a { id int }\nTable b { id int }'), [], 'postgres').sql).toBe('');
    const lone = clean('Table a { id int }\nTable b { id int }');
    expect(selectQuery(lone, lone.tables, 'postgres').unreachable).toEqual(['b']);
  });
  test('sample rows fit types, keys and polymorphic pairs', () => {
    const out = applyEdits(src, sampleRecords(src, ast, { rows: 4, lang: 'en', seed: 7 }));
    const back = clean(out);
    const users = back.tables.find((t) => t.name === 'users')!.records!;
    expect(users.rows).toHaveLength(4);
    expect(new Set(users.rows.map((r) => r[2].text)).size).toBe(4); // unique e-mails
    expect(users.rows.every((r) => /@example\.com$/.test(r[2].text))).toBe(true);
    const ids = users.rows.map((r) => r[0].text);
    expect(back.tables.find((t) => t.name === 'orders')!.records!.rows.every((r) => ids.includes(r[1].text))).toBe(true);
    expect(back.tables.find((t) => t.name === 'notes')!.records!.rows.every((r) => r[2].text === 'Product')).toBe(true);
    // again: the blocks are replaced, not added
    const twice = applyEdits(out, sampleRecords(out, back, { rows: 2, lang: 'vi', tables: ['public.users'] }));
    expect(clean(twice).tables.find((t) => t.name === 'users')!.records!.rows).toHaveLength(2);
    expect(twice.match(/records/g)!.length).toBe(out.match(/records/g)!.length);
  });
});

describe('application code', () => {
  const src = `Enum order_status { pending paid }
Table users { id bigint [pk, increment]\n email varchar(120) [unique, not null]\n active boolean [default: true]\n created_at timestamp\n updated_at timestamp }
Table orders { id bigint [pk, increment]\n user_id bigint [not null, ref: > users.id, note: 'buyer']\n status order_status [not null, default: 'pending']\n total decimal(12,2) }
Table tags { id int [pk, increment]\n name varchar(40) }
Ref: orders.id <> tags.id`;
  const ast = clean(src);
  test('JPA entities with relations, enums, Lombok', () => {
    const files = toJpa(ast, { pkg: 'com.shop.entity', lombok: true });
    expect(files.map((f) => f.path).sort()).toEqual(['com/shop/entity/Order.java', 'com/shop/entity/OrderStatus.java', 'com/shop/entity/Tag.java', 'com/shop/entity/User.java']);
    const order = files.find((f) => f.path.endsWith('Order.java'))!.text;
    expect(order).toContain('@Table(name = "orders")');
    expect(order).toContain('@ManyToOne(fetch = FetchType.LAZY, optional = false)\n    @JoinColumn(name = "user_id", nullable = false)\n    private User user;');
    expect(order).toContain('private OrderStatus status = OrderStatus.pending;');
    expect(order).toContain('@Column(name = "total", precision = 12, scale = 2)\n    private BigDecimal total;');
    expect(order).toContain('@JoinTable(name = "orders_tags"');
    expect(files.find((f) => f.path.endsWith('User.java'))!.text).toContain('@OneToMany(mappedBy = "user")');
    expect(toJpa(ast, { lombok: false })[0].text).toContain('public Long getId() { return id; }');
  });
  test('Laravel migration and Eloquent models', () => {
    const php = toLaravelMigration(ast);
    expect(php).toContain("Schema::create('users', function (Blueprint $table) {\n            $table->id();\n            $table->string('email', 120)->unique();\n            $table->boolean('active')->nullable()->default(true);\n            $table->timestamps();");
    expect(php).toContain("$table->foreignId('user_id')->comment('buyer')->constrained('users');");
    expect(php).toContain("$table->enum('status', ['pending', 'paid'])->default('pending');");
    expect(php).toMatch(/Schema::dropIfExists\('orders_tags'\);[^]*Schema::dropIfExists\('users'\);/);
    const models = toEloquent(ast);
    const order = models.find((f) => f.path === 'app/Models/Order.php')!.text;
    expect(order).toContain("return $this->belongsTo(User::class, 'user_id');");
    expect(order).toContain("return $this->belongsToMany(Tag::class, 'orders_tags', 'orders_id', 'tags_id');");
    expect(order).toContain("'total' => 'decimal:2'");
    expect(models.find((f) => f.path === 'app/Models/User.php')!.text).toContain("return $this->hasMany(Order::class, 'user_id');");
  });
  test('JPA entities and Laravel migrations read back into DBML', () => {
    const back = clean(jpaToDbml(toJpa(ast).map((f) => f.text).join('\n')));
    expect(back.tables.find((t) => t.name === 'orders')!.columns.map((c) => `${c.name} ${c.type}`)).toEqual(['id bigint', 'user_id bigint', 'status order_status', 'total decimal(12,2)']);
    expect(back.refs.length).toBe(3);
    const lv = clean(laravelToDbml(toLaravelMigration(ast)));
    expect(lv.tables.find((t) => t.name === 'users')!.columns.map((c) => c.name)).toEqual(['id', 'email', 'active', 'created_at', 'updated_at']);
    const hand = clean(laravelToDbml(`Schema::create('posts', function (Blueprint $table) {\n  $table->id();\n  $table->morphs('taggable');\n  $table->string('title', 200)->index();\n  $table->softDeletes();\n});`));
    expect(hand.tables[0].columns.map((c) => `${c.name} ${c.type}`)).toEqual(['id bigint unsigned', 'taggable_type varchar(255)', 'taggable_id bigint unsigned', 'title varchar(200)', 'deleted_at timestamp']);
    const java = clean(jpaToDbml(`@MappedSuperclass abstract class Base { @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id; }
@Entity @Table(name = "tbl_customer", schema = "crm") public class Customer extends Base { @Column(nullable = false, length = 80) private String fullName; private int age; @Transient private String temp; }`));
    expect(java.tables[0]).toMatchObject({ schema: 'crm', name: 'tbl_customer' });
    expect(java.tables[0].columns.map((c) => `${c.name} ${c.type}`)).toEqual(['id bigint', 'full_name varchar(80)', 'age int']);
    expect(sniffText('@Entity\npublic class A { @Id Long id; }')).toBe('jpa');
    expect(sniffText("Schema::create('a', function (Blueprint $table) { $table->id(); });")).toBe('laravel');
  });
});

describe('migration formats', () => {
  const a = clean('Table users { id bigint [pk, increment]\n email varchar(120)\n legacy int }\nTable orders { id bigint [pk, increment]\n user_id bigint }');
  const b = clean("Table users { id bigint [pk, increment]\n mail varchar(200) [not null, unique]\n status varchar(20) [not null, default: 'new']\n indexes { (status) } }\nTable orders { id bigint [pk, increment]\n user_id bigint [ref: > users.id] }\nTable audits { id bigint [pk, increment] }");
  test('Liquibase changelog: one changeSet per change', () => {
    const y = liquibaseChangelog(a, b, undefined, { idPrefix: 'x' });
    expect(y.startsWith('# Liquibase changelog')).toBe(true);
    for (const k of ['createTable:', 'addColumn:', 'createIndex:', 'dropColumn:', 'addForeignKeyConstraint:']) expect(y).toContain(k);
    expect(y).toContain('            columns:\n              - column:\n                  name: email\n              - column:\n                  name: legacy');
    expect(y).toContain('                  defaultValue: new');
    expect(y.match(/- changeSet:/g)!.length).toBe(5);
  });
  test('Laravel migration with a down()', () => {
    const php = laravelMigration(a, b);
    expect(php).toContain("Schema::create('audits', function (Blueprint $table) {\n            $table->id();");
    expect(php).toContain("$table->dropColumn(['email', 'legacy']);");
    expect(php).toContain("$table->foreign('user_id')->references('id')->on('users');");
    expect(php).toMatch(/public function down\(\): void\n {4}\{[^]*\$table->dropForeign\(\['user_id'\]\);[^]*Schema::dropIfExists\('audits'\);/);
  });
  test('Flyway file names', () => {
    expect(flywayName('Thêm bảng đơn hàng', new Date(2026, 11, 3, 14, 5))).toBe('V202612031405__them_bang_don_hang.sql');
  });
});

describe('Oracle extras', () => {
  const ast = clean(`Project p { database_type: 'Oracle' }
Table loans [tablespace: 'LOANS_DATA', partition_by: 'RANGE (created_at) INTERVAL (NUMTOYMINTERVAL(1, \\'MONTH\\')) (PARTITION p0 VALUES LESS THAN (DATE \\'2024-01-01\\'))', synonym: 'public'] {
  id bigint [pk, increment]
  meta json
  created_at timestamp
}`);
  test('Oracle 11g: a sequence and a trigger, storage, synonym', () => {
    const sql = toSql(ast, 'oracle11');
    expect(sql).toContain('-- SQL (Oracle 11g)');
    expect(sql).not.toContain('IDENTITY');
    expect(sql).toContain('"meta" CLOB');
    expect(sql).toContain(') TABLESPACE LOANS_DATA PARTITION BY RANGE (created_at) INTERVAL');
    expect(sql).toContain('CREATE SEQUENCE "loans_seq" START WITH 1 INCREMENT BY 1 NOCACHE;');
    expect(sql).toContain('SELECT "loans_seq".NEXTVAL INTO :new."id" FROM dual;\nEND;\n/');
    expect(sql).toContain('CREATE OR REPLACE PUBLIC SYNONYM "loans" FOR "loans";');
    expect(toSql(ast, 'oracle')).toContain('GENERATED BY DEFAULT AS IDENTITY');
    expect(toSql(ast, 'postgres')).not.toContain('PARTITION BY'); // written for Oracle only
    expect(migrationSql(clean("Project p { database_type: 'Oracle' }"), ast, 'oracle11')).toContain('CREATE OR REPLACE TRIGGER "loans_bi"');
  });
  test('Oracle DDL with a trigger counter, tablespace and synonym reads back', () => {
    const back = clean(sqlToDbml(toSql(ast, 'oracle11')));
    const t = back.tables[0];
    expect(t.columns[0].increment).toBe(true);
    expect(t.props.map((p) => p.key)).toEqual(['tablespace', 'partition_by', 'synonym']);
    expect(sqlToDbml('CREATE TABLE a (id NUMBER(10) DEFAULT a_seq.NEXTVAL PRIMARY KEY);')).toContain('id integer [pk, increment]');
  });
});

describe('Git sync', () => {
  const link = { provider: 'github' as const, repo: 'acme/app', branch: 'main', path: 'db/schema.dbml' };
  const fake = (routes: Record<string, (init: RequestInit) => [number, unknown]>) => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, init });
      const key = `${init.method ?? 'GET'} ${url.replace(/\?.*$/, '')}`;
      const [status, body] = routes[key]?.(init) ?? [404, { message: 'Not Found' }];
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { f, calls };
  };
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
  test('pull and push through the GitHub contents API', async () => {
    const url = 'https://api.github.com/repos/acme/app/contents/db/schema.dbml';
    let remote = { sha: 'v1', text: 'Table bảng { id int }' };
    const { f, calls } = fake({
      [`GET ${url}`]: () => [200, { content: b64(remote.text), sha: remote.sha, type: 'file' }],
      [`PUT ${url}`]: (init) => { const body = JSON.parse(String(init.body)); if (body.sha !== remote.sha) return [409, { message: 'sha mismatch' }]; remote = { sha: 'v2', text: new TextDecoder().decode(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0))) }; return [200, { content: { sha: 'v2' } }]; }
    });
    expect(await gitPull(link, 'tok', f)).toEqual({ text: 'Table bảng { id int }', sha: 'v1' });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    expect(await gitPush(link, 'tok', 'Table bảng { id bigint }', 'msg', 'v1', f)).toEqual({ sha: 'v2' });
    expect(remote.text).toBe('Table bảng { id bigint }');
    // someone else pushed v3: a push from v2 is refused
    remote = { sha: 'v3', text: 'x' };
    await expect(gitPush(link, 'tok', 'y', 'msg', 'v2', f)).rejects.toMatchObject({ conflict: true });
    await expect(gitPush(link, '', 'y', 'msg', 'v3', f)).rejects.toThrow(/token/);
  });
  test('GitLab, URLs and hashes', async () => {
    const gl = { provider: 'gitlab' as const, repo: 'team/api', branch: 'dev', path: 'db/s.dbml', baseUrl: 'https://git.company.vn' };
    const base = 'https://git.company.vn/api/v4/projects/team%2Fapi/repository/files/db%2Fs.dbml';
    const { f, calls } = fake({ [`GET ${base}`]: () => [200, { content: b64('Table a {}'), last_commit_id: 'c1' }], [`PUT ${base}`]: () => [200, { file_path: 'db/s.dbml' }] });
    expect(await gitPull(gl, 'glpat', f)).toEqual({ text: 'Table a {}', sha: 'c1' });
    expect((calls[0].init.headers as Record<string, string>)['PRIVATE-TOKEN']).toBe('glpat');
    expect(await gitPush(gl, 'glpat', 'Table a { id int }', 'm', 'c1', f)).toEqual({ sha: 'c1' });
    expect(JSON.parse(String(calls[1].init.body))).toMatchObject({ branch: 'dev', encoding: 'text', last_commit_id: 'c1' });
    expect(parseGitUrl('https://github.com/acme/app/blob/main/db/schema.dbml')).toEqual({ provider: 'github', baseUrl: undefined, repo: 'acme/app', branch: 'main', path: 'db/schema.dbml' });
    expect(parseGitUrl('https://gitlab.com/team/sub/api/-/blob/dev/x.dbml')).toEqual({ provider: 'gitlab', baseUrl: undefined, repo: 'team/sub/api', branch: 'dev', path: 'x.dbml' });
    expect(webUrl(gl)).toBe('https://git.company.vn/team/api/-/blob/dev/db/s.dbml');
    expect(codeHash('a')).not.toBe(codeHash('b'));
  });
});
