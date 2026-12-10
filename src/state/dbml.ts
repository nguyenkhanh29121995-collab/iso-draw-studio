/**
 * Database pages (DBML, like dbdiagram.io): the code beside the canvas draws the diagram, and edits
 * on the canvas are written back into the code (core/dbml). Loaded on demand — the first time a
 * page with DBML is opened or one is created — so the editor's start-up bundle does not carry it.
 */
import { t, getLang } from '../i18n';
import { feature, useServerConfig } from './config';
import { command, editDoc } from '../core/history';
import { createPage } from '../core/model';
import { duplicatePageData } from '../core/ops';
import type { DbGitLink, DiagramDocument, DiagramPage, Id } from '../core/types';
import { parseDbml, type DbmlAst } from '../core/dbml/parse';
import { pageFromDbml, syncCanvasEdit } from '../core/dbml/patch';
import { arrangeKindOf, focusView } from '../core/dbml/reconcile';
import type { ArrangeKind } from '../core/dbml/arrange';
import { dbmlFromPage } from '../core/dbml/from-page';
import { toSql, type Dialect } from '../core/dbml/sql';
import { sqlToDbml } from '../core/dbml/sql-import';
import { quoteName } from '../core/dbml/print';
import { prismaToDbml, railsToDbml } from '../core/dbml/import-orm';
import { nosqlToDbml, type NoSqlImport } from '../core/dbml/nosql-import';
import { docsHtml, docsMarkdown } from '../core/dbml/docs';
import { diffSchemas, migrationSql } from '../core/dbml/diff';
import { applyEdits, type Edit } from '../core/dbml/refactor';
import { sampleRecords } from '../core/dbml/query';
import { catalogToDbml, type CatalogOptions } from '../core/dbml/catalog';
import { toJpa, toLaravelMigration, toEloquent, type JpaOptions } from '../core/dbml/codegen';
import { jpaToDbml, laravelToDbml } from '../core/dbml/code-import';
import { flywayName, laravelMigration, liquibaseChangelog, liquibaseFull } from '../core/dbml/migrate-formats';
import { nosqlMigration, type NoSqlMigrationTarget } from '../core/dbml/nosql-migrate';
import { dbKind, toNoSql, nosqlExt, NOSQL_TARGETS, type NoSqlTarget } from '../core/dbml/nosql';
import { sniffNoSql } from '../core/io/text-import';
import { currentPage, setCanvasSync, useEditor, type DbMark } from './store';

const st = () => useEditor.getState();

export function sampleDbml() {
  const vi = getLang() === 'vi';
  return `// ${vi ? 'Sơ đồ cơ sở dữ liệu viết bằng DBML: sửa code, sơ đồ cập nhật ngay; sửa trên sơ đồ, code cập nhật theo.' : 'A database diagram written in DBML: edit the code and the diagram follows; edit the diagram and the code follows.'}
// ${vi ? 'Cú pháp' : 'Syntax'}: https://dbml.dbdiagram.io/docs

Project shop {
  database_type: 'PostgreSQL'
  Note: '${vi ? 'Cửa hàng trực tuyến' : 'Online shop'}'
}

Enum order_status {
  pending
  paid
  shipped
  cancelled [note: '${vi ? 'Khách hoặc hệ thống huỷ' : 'Cancelled by the customer or the system'}']
}

Table users [headercolor: #3d6fd6] {
  id integer [pk, increment]
  email varchar(255) [unique, not null, pii: true]
  full_name varchar
  created_at timestamp [default: \`now()\`]
}

Table orders {
  id integer [pk, increment]
  user_id integer [not null]
  status order_status [default: 'pending']
  total decimal(12,2) [not null, default: 0]
  created_at timestamp [default: \`now()\`]

  indexes {
    (user_id, created_at)
  }
}

Table order_items {
  order_id integer [not null]
  product_id integer [not null]
  quantity integer [not null, default: 1]
  price decimal(12,2) [not null]

  indexes {
    (order_id, product_id) [pk]
  }
}

Table products [headercolor: #0ea59a] {
  id integer [pk, increment]
  name varchar [not null]
  price decimal(12,2) [not null, note: '${vi ? 'Giá bán hiện tại' : 'Current price'}']
  stock integer [default: 0]
}

Ref: orders.user_id > users.id [delete: cascade, note: '${vi ? 'người đặt' : 'placed by'}']
Ref: order_items.order_id > orders.id [delete: cascade]
Ref: order_items.product_id > products.id

TableGroup sales [color: #3d6fd6] {
  orders
  order_items
}

Note about_orders {
  '${vi ? 'Mỗi đơn hàng có nhiều dòng sản phẩm.' : 'Every order has several product lines.'}'
}

// ${vi ? 'Luồng dữ liệu (lineage): bảng báo cáo được tính từ orders — rê chuột lên một cột để xem cả chuỗi' : 'Data lineage: the report table is built from orders — hover a column to see the whole chain'}
Table daily_sales [headercolor: #8b5cf6, owner: 'bi-team'] {
  day date [pk]
  orders integer
  revenue decimal(14,2)
}

Dep daily_sales_build {
  orders.created_at -> daily_sales.day
  orders.id -> daily_sales.orders
  orders.total -> daily_sales.revenue
  note: '${vi ? 'Gộp các đơn đã thanh toán theo ngày' : 'Paid orders summed per day'}'
}

// ${vi ? 'View: chọn ở ô "Tất cả bảng" phía trên để chỉ xem các bảng này' : 'A view: pick it in "All tables" above to see only these tables'}
DiagramView sales_view {
  TableGroups { sales }
  Tables { products }
}
`;
}

/* ------------------------------------------------- canvas → code, in the same undo step */
setCanvasSync((base: DiagramDocument, next: DiagramDocument) => {
  let pages: DiagramPage[] | null = null;
  next.pages.forEach((p, i) => {
    if (p.dbml === undefined) return;
    const b = base.pages[i]?.id === p.id ? base.pages[i] : base.pages.find((x) => x.id === p.id);
    if (!b || b === p || b.dbml !== p.dbml) return;
    const synced = syncCanvasEdit(b, p);
    if (synced) {
      if (synced === b) st().notify(t('Fix duplicate table names in DBML before editing the diagram'));
      (pages ??= [...next.pages])[i] = synced;
    }
  });
  return pages ? { ...next, pages } : next;
});

const editPageById = (label: string, pageId: Id, fn: (p: DiagramPage) => DiagramPage | undefined) =>
  st().run(command(label, (doc) => editDoc(doc, (d) => {
    const i = d.pages.findIndex((p) => p.id === pageId); if (i < 0) return false;
    const next = fn(d.pages[i]); if (!next || next === d.pages[i]) return false;
    d.pages[i] = next;
  })));

/** Code typed in the panel: the page follows (or only stores the text while it has errors). */
export function applyDbml(pageId: Id, text: string): DbmlAst {
  let ast: DbmlAst = parseDbml(text);
  const tableIds = () => new Set((st().doc.pages.find((x) => x.id === pageId)?.nodes ?? []).filter((n) => n.dbml?.startsWith('table:')).map((n) => n.id));
  const before = tableIds();
  editPageById('Edit DBML', pageId, (p) => { const r = pageFromDbml(p, text); ast = r.ast; return r.page; });
  // a pasted schema (or a block of tables): bring it all into view
  const after = tableIds(), added = [...after].filter((id) => !before.has(id)).length;
  if (added >= 3 || (added && before.size && ![...after].some((id) => before.has(id))))
    setTimeout(() => { if (st().pageId === pageId) void import('./actions').then((A) => A.fit()); }, 60);
  return ast;
}

/** Lay every table out again (dbdiagram's "Auto-arrange"), with the picked algorithm — remembered
 *  for this page, so the next arrange (or a pasted schema) uses it too. One undo step. */
export function arrangeDbPage(pageId = st().pageId, kind?: ArrangeKind) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (!p?.dbml) return;
  const use = kind ?? arrangeKindOf(p);
  if (parseDbml(p.dbml).errors.length) { st().notify(t('Fix the errors in the code first')); return; }
  editPageById('Auto-arrange tables', pageId, (page) => ({ ...pageFromDbml({ ...page, dbml: undefined, dbArrange: use === 'lr' ? undefined : use }, page.dbml!, true).page, dbArrange: use === 'lr' ? undefined : use }));
  // the camera stays put (no zoom jump); only when no table is left on screen does the view follow
  setTimeout(() => void import('./actions').then((A) => {
    const r = A.env.renderer, page = st().doc.pages.find((x) => x.id === pageId);
    if (!r || !page || st().pageId !== pageId) return;
    const box = r.host.getBoundingClientRect();
    const a = r.screenToPlane(box.left, box.top), b = r.screenToPlane(box.right, box.bottom);
    if (!a || !b) return;
    const [vx0, vx1] = [Math.min(a.x, b.x), Math.max(a.x, b.x)], [vy0, vy1] = [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    const seen = page.nodes.some((n) => n.kind === 'table' && n.transform.x < vx1 && n.transform.x + n.transform.width > vx0 && n.transform.y < vy1 && n.transform.y + n.transform.height > vy0);
    if (!seen) A.fit();
  }), 60);
}

function addDbPage(page: DiagramPage) {
  const index = st().doc.pages.findIndex((p) => p.id === st().pageId) + 1;
  if (st().run(command('New database diagram', (doc) => editDoc(doc, (d) => { d.pages.splice(index, 0, page); })))) {
    st().setPage(page.id);
    // the code panel takes the library's place on all but wide screens, so the tables keep room
    st().set({ dbmlOpen: true, ...(typeof window !== 'undefined' && window.innerWidth < 1800 ? { leftOpen: false } : {}) });
    setTimeout(() => import('./actions').then((A) => A.fit()), 80);
  }
}

/** A new page drawn from DBML (the sample when none is given). */
/** a starting model for a NoSQL database: nested documents, keys and indexes the way that database has them */
export function sampleNoSql(kind: 'mongodb' | 'cassandra' | 'dynamodb' | 'elasticsearch') {
  const vi = getLang() === 'vi';
  const L = (en: string, v: string) => (vi ? v : en);
  if (kind === 'mongodb') return `// ${L('MongoDB: a collection per table; fields with a dot are nested documents (address.city), [] marks arrays (items[].sku).', 'MongoDB: mỗi bảng là một collection; trường có dấu chấm là document lồng nhau (address.city), [] là mảng (items[].sku).')}
// ${L('Export → MongoDB / Mongoose / JSON Schema; Migration → collMod, $rename, indexes.', 'Xuất → MongoDB / Mongoose / JSON Schema; Migration → collMod, $rename, index.')}
Project shop {
  database_type: 'MongoDB'
}

Enum order_status {
  pending
  paid
  shipped
}

Table customers {
  _id objectId [pk]
  name string [not null]
  email string [unique, not null]
  address object
  address.street string
  address.city string [not null]
  address.geo object
  address.geo.lat double
  address.geo.lng double
  tags string[]
  created_at date [default: \`now()\`]
  Note: '${L('Customers and their address (embedded)', 'Khách hàng và địa chỉ (nhúng trong document)')}'
}

Table orders {
  _id objectId [pk]
  customer_id objectId [not null, ref: > customers._id]
  status order_status [not null, default: 'pending']
  items object[] [not null]
  items[].sku string [not null]
  items[].qty int [not null, default: 1]
  items[].price decimal
  total decimal
  created_at date [default: \`now()\`]
  indexes {
    (customer_id, created_at) [name: 'by_customer']
    (created_at) [name: 'ttl_drafts', expireAfterSeconds: 2592000]
  }
}

Table products {
  _id objectId [pk]
  sku string [unique, not null]
  title string [not null]
  description string
  price decimal
  indexes {
    (title, description) [type: text, name: 'search']
  }
}
`;
  if (kind === 'cassandra') return `// ${L('Cassandra / ScyllaDB: one table per query; [partition key] spreads rows over nodes, [clustering key] sorts them.', 'Cassandra / ScyllaDB: mỗi truy vấn một bảng; [partition key] chia dữ liệu theo node, [clustering key] sắp xếp trong partition.')}
// ${L('Fields with a dot become user-defined types (frozen<…>).', 'Trường có dấu chấm thành user-defined type (frozen<…>).')}
Project shop {
  database_type: 'Cassandra'
}

Table shop.orders_by_customer {
  customer_id uuid [partition key]
  created_at timestamp [clustering key: desc]
  order_id timeuuid [clustering key]
  status text
  total decimal
  shipping object
  shipping.city text
  shipping.street text
  items list<frozen<item>>
  customer_name text [static]
  Note: '${L('Orders of one customer, newest first', 'Đơn hàng của một khách, mới nhất trước')}'
}

Table shop.orders_by_day {
  day date [partition key]
  created_at timestamp [clustering key: desc]
  order_id timeuuid [clustering key]
  customer_id uuid
  total decimal
}

Table shop.page_views {
  page text [partition key]
  views counter
}

Dep: shop.orders_by_customer -> shop.orders_by_day [note: '${L('same orders, another query', 'cùng đơn hàng, truy vấn khác')}']
`;
  if (kind === 'dynamodb') return `// ${L('DynamoDB: [partition key] + [sort key]; secondary indexes with type: gsi / lsi. Other attributes are free-form.', 'DynamoDB: [partition key] + [sort key]; index phụ với type: gsi / lsi. Các thuộc tính khác tự do.')}
// ${L('Single-table design: pk / sk hold several entity types.', 'Thiết kế một bảng: pk / sk chứa nhiều loại thực thể.')}
Project shop {
  database_type: 'DynamoDB'
}

Table app_data [billing_mode: 'PAY_PER_REQUEST', ttl_attribute: 'expires_at'] {
  pk string [partition key, note: 'CUSTOMER#<id> | ORDER#<id>']
  sk string [sort key, note: 'PROFILE | ORDER#<date>']
  gsi1pk string
  gsi1sk string
  type string [not null]
  email string
  total number
  items list
  expires_at number
  indexes {
    (gsi1pk, gsi1sk) [name: 'GSI1', type: gsi, projection: 'ALL']
    (pk, total) [name: 'by_total', type: lsi, projection: 'KEYS_ONLY']
  }
}

Table sessions {
  session_id string [partition key]
  user_id string [not null]
  data map
  expires_at number
}
`;
  return `// ${L('Elasticsearch: one table per index; text is analysed, keyword is exact; nested keeps array objects apart.', 'Elasticsearch: mỗi bảng là một index; text được phân tích, keyword so khớp chính xác; nested giữ các object trong mảng riêng biệt.')}
// ${L('Column settings are mapping parameters (analyzer, format, index…).', 'Thiết lập cột là tham số mapping (analyzer, format, index…).')}
Project search {
  database_type: 'Elasticsearch'
}

Table products [number_of_shards: 1, number_of_replicas: 1] {
  sku keyword
  title text [analyzer: 'standard']
  description text
  price scaled_float [scaling_factor: 100]
  in_stock boolean
  created_at date [format: 'strict_date_optional_time']
  brand object
  brand.name keyword
  brand.country keyword
  variants nested
  variants[].color keyword
  variants[].size keyword
  variants[].stock integer
  location geo_point
}

Table logs {
  timestamp date
  level keyword
  message text
  service keyword
  host ip
  trace_id keyword [index: false]
}
`;
}

export function newDbPage(text = sampleDbml(), name = t('Database')) {
  const r = pageFromDbml(createPage(name), text, true);
  addDbPage(r.page);
  return r.ast;
}

/** Import: DBML or SQL DDL becomes a database page (SQL is turned into DBML first). */
export function importDbmlPage(text: string, kind: 'dbml' | 'sql' | 'prisma' | 'rails' | 'jpa' | 'laravel' | NoSqlImport, name?: string) {
  const code = kind === 'sql' ? sqlToDbml(text) : kind === 'prisma' ? prismaToDbml(text) : kind === 'rails' ? railsToDbml(text) : kind === 'jpa' ? jpaToDbml(text) : kind === 'laravel' ? laravelToDbml(text) : kind === 'dbml' ? text : nosqlToDbml(text, kind, name);
  const ast = parseDbml(code);
  if (ast.errors.length) throw new Error(`DBML: ${t('line')} ${ast.errors[0].line}: ${ast.errors[0].message}`);
  const page = pageFromDbml(createPage(name ?? (kind === 'dbml' ? t('Database') : t('Database schema'))), code, true).page;
  // fresh ids (a file can be imported twice); the DBML keys keep code and blocks together
  const fresh = duplicatePageData(page);
  addDbPage({ ...fresh, name: page.name, dbml: code });
}

/** Give an ordinary page with table blocks a DBML panel: its tables become code. */
export function convertToDbPage(pageId = st().pageId) {
  editPageById('Edit as DBML', pageId, (p) => {
    if (p.dbml !== undefined) return undefined;
    const r = dbmlFromPage(p);
    return pageFromDbml(r.page, r.dbml).page;
  });
  st().set({ dbmlOpen: true });
}

/** Show one DiagramView of the code (undefined: every table). Leaving a view shows what it hid. */
export function setDbView(pageId: Id, view: string | undefined) {
  editPageById(view ? 'Show view' : 'Show all tables', pageId, (p) => {
    if (p.dbml === undefined || p.dbmlView === view) return undefined;
    const next: DiagramPage = { ...p };
    if (view === undefined) { delete next.dbmlView; next.nodes = next.nodes.map((n) => (n.dbml && n.hidden ? { ...n, hidden: false } : n)); }
    else next.dbmlView = view;
    return pageFromDbml(next, p.dbml).page;
  });
  setTimeout(() => import('./actions').then((A) => A.fit()), 60);
}

/** Show only a table and the tables `depth` relationships away from it (leaving: setDbView(undefined)). */
export function focusDbTable(pageId: Id, nodeId: Id, depth = 1) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  const n = p?.nodes.find((x) => x.id === nodeId);
  if (!p || p.dbml === undefined || !n?.dbml?.startsWith('table:')) return false;
  setDbView(pageId, focusView(n.dbml.slice(6), depth));
  return true;
}

/** Table rows on a database page: every column, key columns only, or table names only. */
export function setDbDisplay(pageId: Id, mode: 'all' | 'keys' | 'names') {
  editPageById('Table display', pageId, (p) => {
    if (p.dbml === undefined || (p.dbmlDisplay ?? 'all') === mode) return undefined;
    const next: DiagramPage = { ...p };
    if (mode === 'all') delete next.dbmlDisplay; else next.dbmlDisplay = mode;
    return pageFromDbml(next, p.dbml).page;
  });
}

/** A new DiagramView in the code with the selected tables (or the shown ones), and show it. */
export function addDbView(pageId = st().pageId, name?: string) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (p?.dbml === undefined) return;
  const ast = parseDbml(p.dbml);
  if (ast.errors.length) return;
  const sel = st().selection;
  const picked = p.nodes.filter((n) => n.dbml?.startsWith('table:') && sel.has(n.id));
  const tables = (picked.length ? picked : p.nodes.filter((n) => n.dbml?.startsWith('table:') && !n.hidden)).map((n) => n.text.title);
  let view = name?.trim() || 'view';
  const taken = (v: string) => ast.views.some((x) => x.name === v);
  if (taken(view)) { let i = 2; while (taken(`${view}_${i}`)) i++; view = `${view}_${i}`; }
  const block = `DiagramView ${quoteName(view)} {\n  Tables {\n${tables.map((x) => `    ${x.split('.').map(quoteName).join('.')}`).join('\n')}\n  }\n}\n`;
  const text = p.dbml + (p.dbml.endsWith('\n\n') ? '' : p.dbml.endsWith('\n') ? '\n' : '\n\n') + block;
  editPageById('New view', pageId, (page) => pageFromDbml({ ...page, dbmlView: view }, text).page);
  setTimeout(() => import('./actions').then((A) => A.fit()), 60);
}

/** DBML of a page: its own code, or written from its table blocks. */
export function dbmlOf(page: DiagramPage = currentPage(st())) { return page.dbml ?? dbmlFromPage(page).dbml; }
export function sqlOf(dialect: Dialect, page: DiagramPage = currentPage(st())) { return toSql(parseDbml(dbmlOf(page)), dialect); }
export const pageHasTables = (page: DiagramPage) => page.dbml !== undefined || page.nodes.some((n) => n.kind === 'table');

export async function downloadDbml(page: DiagramPage = currentPage(st())) {
  const A = await import('./actions');
  A.download(dbmlOf(page), `${page.name || 'database'}.dbml`, 'text/plain');
}
export async function downloadSql(dialect: Dialect, page: DiagramPage = currentPage(st())) {
  const A = await import('./actions');
  A.download(sqlOf(dialect, page), `${page.name || 'database'}.${dialect}.sql`, 'application/sql');
}

/* ------------------------------------------------- documentation, migrations */

/** dbdocs-style documentation of the page's schema: an offline HTML page (with the diagram) or Markdown. */
export async function downloadDocs(kind: 'html' | 'md', page: DiagramPage = currentPage(st())) {
  const A = await import('./actions');
  const ast = parseDbml(dbmlOf(page));
  const name = page.name || 'database';
  if (kind === 'md') { A.download(docsMarkdown(ast, { title: name, tr: t }), `${name}.md`, 'text/markdown'); return; }
  const { pageToSvg } = await import('../core/io/svg');
  const svg = page.nodes.length ? pageToSvg(page, A.displayDocument(), { padding: 16, dark: false }).svg.replace(/^<\?xml[^>]*>\s*/, '') : undefined;
  const generated = new Date().toLocaleString(getLang() === 'vi' ? 'vi-VN' : 'en-GB');
  A.download(docsHtml(ast, { title: name, svg, tr: t, lang: getLang(), generated }), `${name}.docs.html`, 'text/html');
}

/** Remember the schema as it is now (e.g. what is deployed): migrations are written from it. */
export function setDbBaseline(pageId = st().pageId, label?: string) {
  editPageById('Save schema baseline', pageId, (p) => (p.dbml === undefined ? undefined : { ...p, dbmlBaseline: { text: p.dbml, at: Date.now(), ...(label ? { label } : {}) } }));
}
export function clearDbBaseline(pageId = st().pageId) {
  editPageById('Clear schema baseline', pageId, (p) => { if (!p.dbmlBaseline) return undefined; const next = { ...p }; delete next.dbmlBaseline; return next; });
}
/** Changes and the ALTER script from `fromText` (DBML or SQL) to the page's code now. */
export type MigrationTarget = Dialect | NoSqlMigrationTarget;
const NOSQL_MIGRATION = new Set<string>(['mongodb', 'cql', 'dynamodb', 'elasticsearch']);
export const isNoSqlMigration = (t: MigrationTarget): t is NoSqlMigrationTarget => NOSQL_MIGRATION.has(t);

/** an old schema as DBML: DBML itself, a SQL script, or a NoSQL schema (mongosh, CQL, DynamoDB, mapping) */
export function schemaOf(text: string): DbmlAst {
  const dbml = parseDbml(text);
  if (!text.trim() || (!dbml.errors.length && dbml.tables.length)) return dbml;
  const kind = sniffNoSql(text.trim());
  if (kind && kind !== 'mongo-docs') { try { return parseDbml(nosqlToDbml(text, kind)); } catch { /* not that format after all */ } }
  if (/create\s+table/i.test(text)) return parseDbml(sqlToDbml(text));
  if (kind === 'mongo-docs') { try { return parseDbml(nosqlToDbml(text, kind)); } catch { /* fall through */ } }
  return dbml;
}

/** how a SQL migration is written: a plain script, a Flyway file, a Liquibase changelog, a Laravel migration */
export type MigrationFormat = 'sql' | 'flyway' | 'liquibase' | 'laravel';

/** the script that turns the old schema into the code of the page, for a SQL dialect or a NoSQL database */
export function migrationOf(fromText: string, target: MigrationTarget, page: DiagramPage = currentPage(st()), format: MigrationFormat = 'sql') {
  const from = schemaOf(fromText);
  const to = parseDbml(dbmlOf(page));
  const diff = diffSchemas(from, to);
  const sql = isNoSqlMigration(target) ? nosqlMigration(from, to, target, diff)
    : format === 'liquibase' ? liquibaseChangelog(from, to, diff) : format === 'laravel' ? laravelMigration(from, to, diff) : migrationSql(from, to, target, diff);
  return { diff, sql, errors: from.errors.length + to.errors.length };
}

/** the migration target that suits the code's database_type */
export function defaultMigrationTarget(code: string): MigrationTarget {
  const kind = dbKind(parseDbml(code));
  if (kind === 'mongodb') return 'mongodb';
  if (kind === 'cassandra') return 'cql';
  if (kind === 'dynamodb') return 'dynamodb';
  if (kind === 'elasticsearch') return 'elasticsearch';
  const db = /database_type\s*:\s*'([^']+)'/i.exec(code)?.[1]?.toLowerCase() ?? '';
  return db.includes('mysql') || db.includes('maria') ? 'mysql' : db.includes('sql server') || db.includes('mssql') ? 'mssql' : db.includes('oracle') ? 'oracle' : 'postgres';
}

/** the file a migration script is saved as */
export const migrationFile = (name: string, target: MigrationTarget, format: MigrationFormat = 'sql') =>
  !isNoSqlMigration(target) && format === 'flyway' ? flywayName(name + ' migration')
  : !isNoSqlMigration(target) && format === 'liquibase' ? `${name}.changelog.yaml`
  : !isNoSqlMigration(target) && format === 'laravel' ? `${new Date().toISOString().slice(0, 10).replace(/-/g, '_')}_000000_${flywayName(name).replace(/^V\d+__|\.sql$/g, '')}_migration.php`
  : isNoSqlMigration(target) ? `${name}.migration.${target === 'mongodb' ? 'mongodb.js' : target === 'cql' ? 'cql' : target === 'dynamodb' ? 'dynamodb.sh' : 'es.txt'}` : `${name}.migration.${target}.sql`;

/** Download the code as a NoSQL schema: mongosh, Mongoose, JSON Schema, CQL, DynamoDB, Elasticsearch. */
export async function downloadNoSql(target: NoSqlTarget, page: DiagramPage = currentPage(st())) {
  const A = await import('./actions');
  const ext = nosqlExt(target);
  A.download(toNoSql(parseDbml(dbmlOf(page)), target), `${page.name || 'database'}.${target === 'cql' ? '' : target + '.'}${ext}`, ext === 'json' ? 'application/json' : ext === 'yaml' ? 'application/yaml' : 'text/plain');
}
export { NOSQL_TARGETS, dbKind };


/* ------------------------------------------------- 1.19: tools around the code */

/** Apply text edits to a page's code (a lint fix, sample rows) as one undo step. */
export function editDbmlText(pageId: Id, edits: Edit[], label = 'Edit DBML') {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (p?.dbml === undefined || !edits.length) return;
  const text = applyEdits(p.dbml, edits);
  editPageById(label, pageId, (page) => pageFromDbml(page, text).page);
}

/** Sample rows for the tables (all, or the given "schema.name" keys), as records blocks. */
export function fillSampleData(pageId: Id, rows: number, tables?: string[]) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (p?.dbml === undefined) return 0;
  const ast = parseDbml(p.dbml);
  if (ast.errors.length) return 0;
  const edits = sampleRecords(p.dbml, ast, { rows, tables, lang: getLang() === 'vi' ? 'vi' : 'en', seed: Date.now() % 100000 });
  editDbmlText(pageId, edits, 'Sample data');
  return edits.length;
}

/** The schema read from a database's catalog: a new page, or the code of this page replaced. */
export function importCatalog(text: string, o: CatalogOptions, into?: Id) {
  const r = catalogToDbml(text, o);
  if (into) {
    const p = st().doc.pages.find((x) => x.id === into);
    if (p?.dbml !== undefined) { editPageById('Update from database', into, (page) => pageFromDbml(page, r.dbml).page); return r; }
  }
  newDbPage(r.dbml, o.name || t('Database'));
  return r;
}

/* ---------- compare: colours on the diagram */
/** Colour what changed from `fromText` (an older schema) to the page's code; undefined clears. */
export function compareDbPage(pageId: Id, fromText: string | undefined, label = '') {
  if (fromText === undefined) { st().set({ dbCompare: undefined }); return; }
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (!p) return;
  const from = schemaOf(fromText), to = parseDbml(dbmlOf(p));
  const diff = diffSchemas(from, to);
  const key = (tb: { schema: string; name: string }) => `${tb.schema}.${tb.name}`;
  const tables: Record<string, DbMark> = {}, columns: Record<string, Record<string, DbMark>> = {}, droppedColumns: Record<string, string[]> = {};
  for (const tb of diff.added) tables[key(tb)] = 'add';
  for (const [, pair] of diff.tables) {
    const k = key(pair.to), cols: Record<string, DbMark> = {};
    if (key(pair.from) !== k) tables[k] = 'rename';
    for (const c of pair.to.columns) {
      if (c.name.startsWith('~')) continue;
      const old = [...pair.columns].find(([, n]) => n === c.name)?.[0];
      if (old === undefined) { cols[c.name] = 'add'; continue; }
      if (old !== c.name) { cols[c.name] = 'rename'; continue; }
      const x = pair.from.columns.find((y) => y.name === old)!;
      if (x.type.toLowerCase() !== c.type.toLowerCase() || !!x.notNull !== !!c.notNull || (x.default ?? '') !== (c.default ?? '') || !!x.unique !== !!c.unique || !!x.pk !== !!c.pk) cols[c.name] = 'change';
    }
    const gone = pair.from.columns.filter((c) => !c.name.startsWith('~') && !pair.columns.has(c.name)).map((c) => c.name);
    if (gone.length) droppedColumns[k] = gone;
    if (Object.keys(cols).length) { columns[k] = cols; tables[k] ??= 'change'; }
    if (gone.length) tables[k] ??= 'change';
  }
  st().set({ dbCompare: { pageId, label, tables, columns, dropped: diff.dropped.map((tb) => (tb.schema !== 'public' ? tb.schema + '.' : '') + tb.name), droppedColumns } });
  return diff;
}

/* ---------- code: JPA, Laravel, Liquibase */
export type CodeTarget = 'jpa' | 'laravel' | 'eloquent' | 'liquibase';
export async function downloadCode(target: CodeTarget, o: JpaOptions = {}, page: DiagramPage = currentPage(st())) {
  const A = await import('./actions');
  const ast = parseDbml(dbmlOf(page));
  const name = page.name || 'database';
  const slug = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || 'schema';
  if (target === 'laravel') { const d = new Date(); const p2 = (n: number) => String(n).padStart(2, '0'); A.download(toLaravelMigration(ast), `${d.getFullYear()}_${p2(d.getMonth() + 1)}_${p2(d.getDate())}_000000_create_${slug}_tables.php`, 'text/plain'); return; }
  if (target === 'liquibase') { A.download(liquibaseFull(ast), `${slug}.changelog.yaml`, 'application/yaml'); return; }
  const files = target === 'jpa' ? toJpa(ast, o) : toEloquent(ast);
  const { zipSync, strToU8 } = await import('fflate');
  const zip = zipSync(Object.fromEntries(files.map((f) => [f.path, strToU8(f.text)])));
  A.download(new Blob([zip], { type: 'application/zip' }), `${slug}-${target === 'jpa' ? 'jpa-entities' : 'eloquent-models'}.zip`);
}

/* ---------- Git */
export function setDbGitLink(pageId: Id, link: DbGitLink | undefined) {
  editPageById(link ? 'Link Git file' : 'Unlink Git file', pageId, (p) => {
    if (p.dbml === undefined) return undefined;
    const next: DiagramPage = { ...p };
    if (link) next.dbmlGit = link; else delete next.dbmlGit;
    return next;
  });
}
/** Pull the file into the page (its code replaced, layout kept, one undo step). */
export async function pullDbGit(pageId: Id, token: string) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (!p?.dbmlGit) throw new Error('This page is not linked to a Git file');
  const G = await import('./dbGit');
  if (!feature('gitSync')) throw new G.GitError(t('Git sync is turned off by your administrator'));
  G.checkHost(p.dbmlGit, useServerConfig.getState().git.hosts);
  const r = await G.gitPull(p.dbmlGit, token);
  const link = { ...p.dbmlGit, sha: r.sha, at: Date.now(), hash: G.codeHash(r.text) };
  editPageById('Pull from Git', pageId, (page) => ({ ...pageFromDbml(page, r.text).page, dbmlGit: link }));
  return r;
}
/** Commit the page's code to the file (refused when the file changed since the last pull). */
export async function pushDbGit(pageId: Id, token: string, message: string) {
  const p = st().doc.pages.find((x) => x.id === pageId);
  if (!p?.dbmlGit || p.dbml === undefined) throw new Error('This page is not linked to a Git file');
  const G = await import('./dbGit');
  if (!feature('gitSync')) throw new G.GitError(t('Git sync is turned off by your administrator'));
  G.checkHost(p.dbmlGit, useServerConfig.getState().git.hosts);
  const r = await G.gitPush(p.dbmlGit, token, p.dbml, message, p.dbmlGit.sha);
  const link = { ...p.dbmlGit, sha: r.sha, at: Date.now(), hash: G.codeHash(p.dbml) };
  editPageById('Push to Git', pageId, (page) => ({ ...page, dbmlGit: link }));
  return r;
}
