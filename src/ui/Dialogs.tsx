import { Loading } from './Loading';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { QuickIntro } from './QuickIntro';
import { useOrg } from '../state/org';
import { EmptyState } from './EmptyState';
import { boundsOf } from '../core/model';
import { DEFAULT_SHORTCUTS, normalizeCombo, prettyKeys } from '../core/shortcuts';
import { shapeDef } from '../core/shapes';
import { TEMPLATES } from '../core/templates';
import { loadAdminLanguage, t } from '../i18n';
import { pageToSvg } from '../core/io/svg';
import { CommandPalette } from './CommandPalette';
import { TourDialog } from './TourDialog';
import { feature, useServerConfig, useTemplateFilter } from '../state/config';
import * as A from '../state/actions';
import { registry } from '../state/commands';
import { listProjects, type ProjectMeta } from '../state/persistence';
import { currentPage, history, useEditor } from '../state/store';
import { countMatches, replaceAllText, updateEdges, updateNodes } from '../core/ops';
import { Seg } from './controls';
import { Select } from './Select';
// loaded when first opened (code-splitting): the account / share / versions dialogs and the user guide
const CloudDialog = lazy(() => import('./CloudDialogs').then((m) => ({ default: m.CloudDialog })));
const GuideBody = lazy(() => import('./Guide').then((m) => ({ default: m.GuideBody })));
import { createTeamProject, listCloud, myGroups, openCloudProject, trashCloud, useCloud, type CloudProject, type MyGroup } from '../state/cloud';

// Admin panel and AI dialog are opened rarely: load their code on demand.
// v1.23: the panel's own words (Vietnamese) come with it
const AdminDialog = lazy(() => Promise.all([import('./AdminDialog'), loadAdminLanguage().catch(() => undefined)]).then(([m]) => ({ default: m.AdminDialog })));
const AiDialog = lazy(() => import('./AiDialog').then((m) => ({ default: m.AiDialog })));
const DbMigration = lazy(() => import('./DbMigration').then((m) => ({ default: m.DbMigration })));
const DbCatalog = lazy(() => import('./DbTools').then((m) => ({ default: m.DbCatalog })));
const DbQuery = lazy(() => import('./DbTools').then((m) => ({ default: m.DbQuery })));
const DbSample = lazy(() => import('./DbTools').then((m) => ({ default: m.DbSample })));
const DbAi = lazy(() => import('./DbTools').then((m) => ({ default: m.DbAi })));
const DbGit = lazy(() => import('./DbTools').then((m) => ({ default: m.DbGit })));
const LoadingModal = () => <div className="scrim"><div className="dlg" style={{ padding: '10px 20px', width: 'auto' }}><Loading /></div></div>;
import { Icon } from './Icon';

const st = () => useEditor.getState();
// v1.33: Modal and close live in ./modal (small, loaded with the app); this module is loaded on first use
export { close, Modal } from './modal';
import { close, Modal } from './modal';

export function Dialogs() {
  const d = useEditor((s) => s.dialog);
  if (!d) return null;
  if (d === 'palette') return feature('commandPalette') ? <CommandPalette /> : null;
  if (d === 'tour') return <TourDialog />;
  if (d === 'intro') return <QuickIntro />;
  if (d === 'admin') return <Suspense fallback={<LoadingModal />}><AdminDialog /></Suspense>;
  if (d === 'ai') return <Suspense fallback={<LoadingModal />}><AiDialog /></Suspense>;
  if (d === 'dbMigration') return <Suspense fallback={<LoadingModal />}><DbMigration /></Suspense>;
  if ((d === 'dbAi' && !feature('schemaAssistant')) || (d === 'dbGit' && !feature('gitSync'))) return null;
  if (d === 'dbCatalog' || d === 'dbQuery' || d === 'dbSample' || d === 'dbAi' || d === 'dbGit') {
    const Tool = { dbCatalog: DbCatalog, dbQuery: DbQuery, dbSample: DbSample, dbAi: DbAi, dbGit: DbGit }[d];
    return <Suspense fallback={<LoadingModal />}><Tool /></Suspense>;
  }
  if (d === 'account' || d === 'share' || d === 'pageEditors' || d === 'versions' || d === 'trash' || d === 'conflict') return <Suspense fallback={null}><CloudDialog d={d} /></Suspense>;
  return { templates: feature('templates') ? <Templates /> : null, import: feature('importFiles') ? <ImportDlg /> : null, export: <ExportDlg />, shortcuts: <Shortcuts />, settings: <SettingsDlg />, projects: <Projects />, rename: <Rename />, find: <Find />, history: <HistoryDlg />, editStyle: <EditStyle />, editData: <EditData />, guide: feature('userGuide') ? <Modal title={t('User guide')} wide><Suspense fallback={<p className="muted">{t('Loading…')}</p>}><GuideBody /></Suspense></Modal> : null, templatesOff: null }[d];
}

const TPL_THUMBS = new Map<string, string | null>();
function templateThumb(id: string, doc: Parameters<typeof pageToSvg>[1]): string | null {
  if (TPL_THUMBS.has(id)) return TPL_THUMBS.get(id)!;
  let url: string | null = null;
  try {
    const t = TEMPLATES.find((x) => x.id === id);
    const page = t?.build();
    if (page && page.nodes.length) {
      const { svg } = pageToSvg(page, doc, { transparent: true, padding: 14 });
      url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }
  } catch { url = null; }
  TPL_THUMBS.set(id, url);
  return url;
}

/** Templates the organisation published (Admin → Templates & libraries), shown first. */
function OrgTemplates() {
  const all = useOrg((s) => s.assets);
  const list = all.filter((a) => a.kind === 'template');
  const [busy, setBusy] = useState<string | null>(null);
  if (!list.length) return null;
  return <section className="org-tpls">
    <h4 className="sub-h"><Icon name="layers" size={14} /> {t('From your organisation')}</h4>
    <div className="tpls">
      {list.map((a) => <button key={a.id} type="button" className="tpl org" disabled={busy !== null}
        onClick={() => { setBusy(a.id); A.newPageFromOrgTemplate(a.id).then(close, (e: Error) => { setBusy(null); useEditor.getState().notify(e.message); }); }}>
        <span className="tpl-i org-badge"><Icon name="layers" size={22} /></span>
        <b>{a.name}</b><span className="muted">{a.description || t('{n} shapes', { n: a.items })}</span>
        {busy === a.id && <span className="muted small">…</span>}
      </button>)}
    </div>
  </section>;
}

function Templates() {
  const [cat, setCat] = useState('all');
  const doc = useEditor((s) => s.doc);
  const ok = useTemplateFilter();
  const orgCount = useOrg((s) => s.assets.filter((a) => a.kind === 'template').length);
  // only what the administrator allows this user (Admin → Templates)
  const allowed = TEMPLATES.filter((x) => ok(x.id));
  const dbml = ok('dbml'), nosql = ok('nosql');
  const cats = ([['architecture', t('Architecture')], ['flowchart', t('Flowchart')], ['general', t('General')]] as [string, string][])
    .filter(([c]) => allowed.some((x) => x.category === c) || (c === 'general' && (dbml || nosql)));
  const shown = cats.some(([c]) => c === cat) ? cat : 'all';
  const list = allowed.filter((x) => shown === 'all' || x.category === shown);
  const dbHere = shown === 'all' || shown === 'general';
  const nothing = !allowed.length && !dbml && !nosql;
  return (
    <Modal title={t('New page from template')} wide fixed>
      <OrgTemplates />
      {cats.length > 1 && <Seg value={shown} onChange={setCat} options={[['all', t('All')], ...cats]} />}
      {nothing ? <p className="muted">{orgCount ? t('The built-in templates are turned off by the administrator — the organisation templates above are available.') : t('No templates are available — the administrator has turned them off.')}</p> : <div className="tpls">
        {dbHere && dbml && <button type="button" className="tpl tpl-db" onClick={() => { void import('../state/dbml').then((D) => D.newDbPage()); close(); }}>
          <span className="tpl-i"><Icon name="database" size={22} /><Icon name="code" size={22} /></span>
          <b>{t('Database diagram (DBML)')}</b><span className="muted">{t('Write tables in DBML like dbdiagram.io — the diagram draws itself, and canvas edits go back into the code. Exports SQL.')}</span>
        </button>}
        {dbHere && nosql && <div className="tpl tpl-db tpl-nosql" role="group" aria-label={t('NoSQL database diagram')}>
          <span className="tpl-i"><Icon name="database" size={22} /><Icon name="layers" size={22} /></span>
          <b>{t('NoSQL database diagram')}</b><span className="muted">{t('Nested documents, partition / sort keys and indexes; exports mongosh, Mongoose, CQL, DynamoDB or mappings, and migration scripts.')}</span>
          <span className="tpl-acts">{([['mongodb', 'MongoDB'], ['cassandra', 'Cassandra'], ['dynamodb', 'DynamoDB'], ['elasticsearch', 'Elasticsearch']] as const).map(([k, l]) =>
            <button key={k} type="button" className="btn sm" onClick={() => { void import('../state/dbml').then((D) => D.newDbPage(D.sampleNoSql(k), l)); close(); }}>{l}</button>)}</span>
        </div>}
        {list.map((x) => {
          const thumb = templateThumb(x.id, doc);
          return (
            <button key={x.id} type="button" className="tpl" onClick={() => { void A.newPageFromTemplate(x.id); close(); }}>
              {thumb
                ? <span className="tpl-prev"><img src={thumb} alt="" loading="lazy" /></span>
                : <span className="tpl-i">{x.icons.slice(0, 4).map((i) => <Icon key={i} name={i} size={22} />)}</span>}
              <b>{x.name}</b><span className="muted">{x.description}</span>
            </button>
          );
        })}
      </div>}
      <p className="muted small">{t('Templates add new pages without replacing your current work. The Studio showcase adds three connected pages. To start a new project, use the project menu.')}</p>
    </Modal>
  );
}

/** A small preview picture of a built-in template (cached), for the Templates dialog and Admin → Templates. */
export function templatePreview(id: string, doc: Parameters<typeof pageToSvg>[1]) { return templateThumb(id, doc); }

const EXAMPLES: Record<string, string> = {
  'docker-compose': `services:
  web:
    image: nginx:1.27
    ports: ["80:80"]
    depends_on: [api]
  api:
    build: ./api
    depends_on: [db, redis]
  worker:
    build: ./worker
    depends_on: [redis, db]
  db:
    image: postgres:16
    volumes: [pgdata:/var/lib/postgresql/data]
  redis:
    image: redis:7
volumes:
  pgdata:
`,
  kubernetes: `apiVersion: networking.k8s.io/v1
kind: Ingress
metadata: { name: shop }
spec:
  rules:
    - http:
        paths:
          - path: /
            backend: { service: { name: shop-svc, port: { number: 80 } } }
---
apiVersion: v1
kind: Service
metadata: { name: shop-svc }
spec:
  selector: { app: shop }
---
apiVersion: apps/v1
kind: Deployment
metadata: { name: shop }
spec:
  replicas: 3
  template:
    metadata:
      labels: { app: shop }
    spec:
      containers:
        - name: shop
          image: shop:1.4
          envFrom: [{ configMapRef: { name: shop-config } }]
---
apiVersion: v1
kind: ConfigMap
metadata: { name: shop-config }
`,
  'Sequence': 'sequenceDiagram\n  actor U as User\n  participant W as Web app\n  participant A as API\n  participant D as Database\n  U->>W: Open order page\n  W->>A: GET /orders/42\n  loop Retry up to 3 times\n    A->>D: SELECT order\n    D-->>A: row\n  end\n  alt found\n    A-->>W: 200 order JSON\n  else missing\n    A-->>W: 404\n  end\n  Note right of W: Renders the page\n  W-->>U: Order details',
  'Mind map (Markdown)': '# Iso Draw Studio\n## Draw\n- Shapes & icons\n- Connectors\n  - Orthogonal\n  - Curved\n- Sub-diagrams\n## Share\n- Links\n- [HTML viewer](https://example.com)\n- PDF\n## Collaborate\n- Comments\n- Live editing\n- Versions',
  Mermaid: 'flowchart LR\n  A[Client] --> B{{API Gateway}}\n  B --> C[Orders]\n  B --> D[Users]\n  C --> E[(Postgres)]\n  D --> E\n  C -.-> F[/Queue/]',
  CSV: 'id,label,type,parent,fill,targets\nweb,Web App,desktop,,#d9ebff,api\napi,API,gateway,,#e0f4e8,svc;db\nsvc,Service,microservice,,#efe7fb,db\ndb,Database,database,,#fff1d6,',
  SQL: 'CREATE TABLE users (\n  id INT PRIMARY KEY,\n  email VARCHAR(120)\n);\nCREATE TABLE orders (\n  id INT PRIMARY KEY,\n  user_id INT REFERENCES users(id),\n  total DECIMAL\n);',
  MongoDB: '[\n  { "_id": { "$oid": "65f1c2a9e4b0a1b2c3d4e5f6" }, "name": "Lan", "email": "lan@example.com",\n    "address": { "city": "Hà Nội", "zip": "100000" },\n    "orders": [ { "sku": "A-1", "qty": 2 } ], "tags": ["vip"] },\n  { "_id": { "$oid": "65f1c2a9e4b0a1b2c3d4e5f7" }, "name": "Minh", "email": "minh@example.com",\n    "address": { "city": "Đà Nẵng" }, "orders": [], "tags": [] }\n]',
  CQL: "CREATE KEYSPACE shop WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1};\n\nCREATE TABLE shop.orders_by_user (\n  user_id uuid,\n  created_at timestamp,\n  order_id timeuuid,\n  total decimal,\n  tags set<text>,\n  PRIMARY KEY ((user_id), created_at, order_id)\n) WITH CLUSTERING ORDER BY (created_at DESC, order_id ASC);",
  DBML: 'Table users {\n  id integer [pk, increment]\n  email varchar [unique, not null]\n}\n\nTable posts {\n  id integer [pk]\n  title varchar\n  user_id integer [not null]\n}\n\nRef: posts.user_id > users.id\n'
};

function ImportDlg() {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // v1.23: the text importers are their own chunk, fetched when this dialog opens
  const [io, setIo] = useState<typeof import('../core/io/text-import') | null>(null);
  useEffect(() => { let live = true; void import('../core/io/text-import').then((m) => { if (live) setIo(m); }); return () => { live = false; }; }, []);
  const kind = useMemo(() => (io && text.trim() ? io.sniffText(text) : null), [io, text]);
  const KIND_LABEL: Record<string, string> = { jpa: 'JPA entities (Java)', laravel: 'Laravel migrations', 'mongo-docs': t('MongoDB documents'), 'mongo-schema': 'MongoDB $jsonSchema', mongoose: 'Mongoose', cql: 'CQL (Cassandra / ScyllaDB)', dynamodb: 'DynamoDB', elasticsearch: 'Elasticsearch mapping' };
  const fileRef = useRef<HTMLInputElement>(null);
  const go = async () => { setBusy(true); try { const n = await A.importText(text); st().notify(t('Imported {n} page(s)', { n })); close(); } catch (e) { st().notify((e as Error).message); } finally { setBusy(false); } };
  return (
    <Modal title={t('Import')} wide foot={<><span className="muted">{kind ? t('Detected') + ': ' + (KIND_LABEL[kind] ?? kind) : t('Paste text or choose a file')}</span><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" disabled={!kind || kind === 'unknown' || busy} onClick={go}>{t('Import as new page')}</button></>}>
      <div className="acts">
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" size={16} /> {t('Open file…')}</button>
        {feature('diagramGeneration') && <button type="button" className="btn" title={t('Describe the diagram, the AI drafts it')} onClick={() => st().set({ dialog: 'ai' })}><Icon name="brain" size={16} /> {t('Generate with AI…')}</button>}
        <button type="button" className="btn" title={t('Run a query on the database, paste the result: tables, keys and relationships')} onClick={() => st().set({ dialog: 'dbCatalog' })}><Icon name="database" size={16} /> {t('From a running database…')}</button>
        <span className="muted">.vsdx · .gliffy · .drawio · .xml · .isodraw.json · .mmd (flowchart / sequence) · .md (mind map) · .csv · .sql · .dbml · .prisma · schema.rb · .yml (compose/k8s) · MongoDB (.json, mongosh, Mongoose) · .cql · DynamoDB · Elasticsearch · JPA (.java) · Laravel (.php) · images</span>
        <input ref={fileRef} type="file" hidden accept=".vsdx,.gliffy,.drawio,.xml,.json,.ndjson,.jsonl,.js,.ts,.cql,.java,.php,.mmd,.md,.csv,.sql,.dbml,.prisma,.rb,.txt,.yml,.yaml,image/*" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { await A.importFile(f); close(); } catch (err) { st().notify((err as Error).message); } }} />
      </div>
      <textarea className="code" rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Paste draw.io XML, Mermaid flowchart, CSV (nodes or edge list), SQL CREATE TABLE, MongoDB documents or schema, CQL, DynamoDB, Elasticsearch mappings, docker-compose.yml, Kubernetes manifests, or Iso Draw JSON…')} spellCheck={false} />
      <div className="acts"><span className="muted">{t('Examples')}:</span>{Object.keys(EXAMPLES).map((k) => <button key={k} type="button" className="btn sm" onClick={() => setText(EXAMPLES[k])}>{k}</button>)}</div>
    </Modal>
  );
}

/** formats that can hold several pages: they export the page on screen unless "All pages" is picked */
const MULTI_PAGE = new Set(['pdf', 'pdfvector', 'html', 'drawio', 'json']);
function ExportDlg() {
  const [fmt, setFmt] = useState('png');
  const [dialect, setDialect] = useState<'postgres' | 'mysql' | 'mssql' | 'oracle' | 'oracle11'>('postgres');
  const [codeTarget, setCodeTarget] = useState<'jpa' | 'laravel' | 'eloquent' | 'liquibase'>('jpa');
  const [pkg, setPkg] = useState(() => { try { return localStorage.getItem('isodraw.jpaPackage') || 'com.example.app.entity'; } catch { return 'com.example.app.entity'; } });
  const [lombok, setLombok] = useState(true);
  const [docsKind, setDocsKind] = useState<'html' | 'md'>('html');
  const [nosqlTarget, setNosqlTarget] = useState<'mongodb' | 'mongoose' | 'jsonschema' | 'cql' | 'dynamodb-cfn' | 'dynamodb-cli' | 'elasticsearch'>(() => {
    const code = currentPage(st()).dbml ?? '';
    const db = /database_type\s*:\s*'([^']+)'/i.exec(code)?.[1]?.toLowerCase() ?? '';
    return /cassandra|scylla|keyspaces/.test(db) ? 'cql' : /dynamo/.test(db) ? 'dynamodb-cfn' : /elastic|opensearch/.test(db) ? 'elasticsearch' : 'mongodb';
  });
  const [scale, setScale] = useState(2), [transparent, setTransparent] = useState(false), [fitAll, setFit] = useState(true), [all, setAll] = useState(false), [editable, setEditable] = useState(true), [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark');
  const go = async () => {
    try {
      if (fmt === 'png') await A.exportPng({ scale, transparent, fit: fitAll, editable });
      else if (fmt === 'svg') A.exportSvg({ transparent, scale: 1, dark });
      else if (fmt === 'pdfvector') A.printVectorPdf(all, dark);
      else if (fmt === 'pdf') await A.exportPdf(all);
      else if (fmt === 'html') A.exportHtml({ dark, whole: all });
      else if (fmt === 'drawio') A.exportDrawio({ whole: all });
      else if (fmt === 'dbml') await (await import('../state/dbml')).downloadDbml();
      else if (fmt === 'sql') await (await import('../state/dbml')).downloadSql(dialect);
      else if (fmt === 'dbdocs') await (await import('../state/dbml')).downloadDocs(docsKind);
      else if (fmt === 'nosql') await (await import('../state/dbml')).downloadNoSql(nosqlTarget);
      else if (fmt === 'code') { try { localStorage.setItem('isodraw.jpaPackage', pkg); } catch { /* storage unavailable */ } await (await import('../state/dbml')).downloadCode(codeTarget, { pkg, lombok }); }
      else A.exportJson({ whole: all });
      close();
    } catch (e) { st().notify('Export failed: ' + (e as Error).message); }
  };
  const info: Record<string, string> = {
    png: 'Raster image of the current view style (3D isometric or 2D), labels included.',
    svg: 'Vector, 2D top view. Opens in any browser or editor; animated flow is kept.',
    pdfvector: 'Print vector shapes and text in 2D. Choose Save as PDF in the browser print dialog.',
    pdf: 'Rendered from the 3D/2D view: the page on screen, or one PDF page per diagram page.',
    html: 'Single offline file with pan/zoom, tooltips and links — great to share read-only.',
    drawio: 'Open in diagrams.net / draw.io. Layers, groups, containers, metadata and waypoints are kept; 3D elevation is stored in style.',
    json: 'Full-fidelity Iso Draw document (assets, interactions). Re-import any time.',
    dbml: 'The page\'s tables and relationships as DBML (dbdiagram.io). Database pages export their own code.',
    sql: 'CREATE TABLE statements with keys, indexes and foreign keys for the database you pick.',
    code: 'Application code from the tables: JPA entities for Spring Boot (with relations, enums, Lombok), a Laravel migration, Eloquent models, or a Liquibase changelog.',
    nosql: 'The tables as a NoSQL schema: collections with $jsonSchema validators and indexes (MongoDB), Mongoose models, JSON Schema, CQL tables and types (Cassandra / ScyllaDB), DynamoDB tables, or Elasticsearch mappings.',
    dbdocs: 'Database documentation like dbdocs.io: every table, column, key, note, relationship and lineage step, searchable, with the diagram — one offline file.'
  };
  const pageCount = useEditor((s) => s.doc.pages.length);
  const pageName = useEditor((s) => s.doc.pages.find((p) => p.id === s.pageId)?.name ?? '');
  const tablesHere = useEditor((s) => { const p = s.doc.pages.find((x) => x.id === s.pageId); return !!p && (p.dbml !== undefined || p.nodes.some((n) => n.kind === 'table')); });
  return (
    <Modal title={t('Export')} foot={<><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" onClick={go}><Icon name="download" size={16} /> {t('Export')}</button></>}>
      <div className="fmts">{[['png', 'PNG'], ['svg', 'SVG'], ['pdf', 'PDF'], ['pdfvector', 'Vector PDF'], ['html', 'HTML viewer'], ['drawio', 'draw.io'], ['json', 'JSON'], ...(tablesHere ? [['dbml', 'DBML'], ['sql', 'SQL'], ['nosql', 'NoSQL'], ['code', t('Code')], ['dbdocs', t('DB docs')]] : [])].map(([k, l]) => <button key={k} type="button" className={'fmt' + (fmt === k ? ' on' : '')} aria-pressed={fmt === k} onClick={() => setFmt(k)}>{l}</button>)}</div>
      <p className="muted">{t(info[fmt])}</p>
      {fmt === 'dbdocs' && <div className="field"><span>{t('Format')}</span><Seg small value={docsKind} onChange={(v) => setDocsKind(v as typeof docsKind)} options={[['html', 'HTML'], ['md', 'Markdown']]} /></div>}
      {fmt === 'nosql' && <label className="field"><span>{t('Database system')}</span><Select value={nosqlTarget} onChange={(e) => setNosqlTarget(e.target.value as typeof nosqlTarget)} aria-label={t('Database system')}>
        {([['mongodb', 'MongoDB — mongosh (validator + indexes)'], ['mongoose', 'MongoDB — Mongoose'], ['jsonschema', 'JSON Schema'], ['cql', 'Cassandra / ScyllaDB — CQL'], ['dynamodb-cfn', 'DynamoDB — CloudFormation'], ['dynamodb-cli', 'DynamoDB — AWS CLI'], ['elasticsearch', 'Elasticsearch — mappings']] as const).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </Select></label>}
      {fmt === 'sql' && <div className="field"><span>{t('Database system')}</span><Seg small value={dialect} onChange={(v) => setDialect(v as typeof dialect)} options={[['postgres', 'PostgreSQL'], ['mysql', 'MySQL'], ['mssql', 'SQL Server'], ['oracle', 'Oracle'], ['oracle11', 'Oracle 11g']]} /></div>}
      {fmt === 'code' && <>
        <label className="field"><span>{t('Code type')}</span><Select value={codeTarget} onChange={(e) => setCodeTarget(e.target.value as typeof codeTarget)} aria-label={t('Code type')}>
          <option value="jpa">{t('JPA entities — Spring Boot 3 / Hibernate 6 (.zip)')}</option>
          <option value="laravel">{t('Laravel migration (.php)')}</option>
          <option value="eloquent">{t('Eloquent models (.zip)')}</option>
          <option value="liquibase">{t('Liquibase changelog (.yaml)')}</option>
        </Select></label>
        {codeTarget === 'jpa' && <>
          <label className="field"><span>{t('Java package')}</span><input value={pkg} onChange={(e) => setPkg(e.target.value)} spellCheck={false} /></label>
          <label className="chk"><input type="checkbox" checked={lombok} onChange={(e) => setLombok(e.target.checked)} /><span>{t('Lombok (@Getter, @Setter) instead of written getters and setters')}</span></label>
        </>}
      </>}
      {fmt === 'png' && <>
        <div className="field"><span>{t('Scale')}</span><Seg small value={String(scale)} onChange={(v) => setScale(+v)} options={[['1', '1×'], ['2', '2×'], ['3', '3×'], ['4', '4×']]} /></div>
        <label className="chk"><input type="checkbox" checked={fitAll} onChange={(e) => setFit(e.target.checked)} /><span>{t('Whole page (otherwise current view)')}</span></label>
        <label className="chk"><input type="checkbox" checked={editable} onChange={(e) => setEditable(e.target.checked)} /><span>{t('Editable PNG — include the diagram (re-open it here or in diagrams.net)')}</span></label>
      </>}
      {(fmt === 'png' || fmt === 'svg') && <label className="chk"><input type="checkbox" checked={transparent} onChange={(e) => setTransparent(e.target.checked)} /><span>{t('Transparent background')}</span></label>}
      {/* what goes out: the diagram on screen (default) or every page of the project */}
      {MULTI_PAGE.has(fmt) && pageCount > 1 && <div className="field"><span>{t('Pages')}</span>
        <Seg small value={all ? 'all' : 'page'} onChange={(v) => setAll(v === 'all')} options={[['page', t('This page') + ' — ' + pageName], ['all', t('All pages') + ` (${pageCount})`]]} /></div>}
      {(fmt === 'svg' || fmt === 'pdfvector' || fmt === 'html') && <label className="chk"><input type="checkbox" checked={dark} onChange={(e) => setDark(e.target.checked)} /><span>{fmt === 'html' ? t('Open in dark mode (the viewer has a light/dark switch)') : t('Dark theme')}</span></label>}
      {(fmt === 'png' || fmt === 'pdf') && <p className="muted small">{t('PNG and PDF follow the app theme you are using now (switch it under Settings).')}</p>}
    </Modal>
  );
}

function Shortcuts() {
  const [edit, setEdit] = useState<string | null>(null);
  const [, force] = useState(0);
  const groups = useMemo(() => { const m = new Map<string, typeof DEFAULT_SHORTCUTS>(); for (const s of DEFAULT_SHORTCUTS) (m.get(s.group) ?? m.set(s.group, []).get(s.group)!).push(s); return [...m]; }, []);
  return (
    <Modal title={t('Keyboard shortcuts')} wide fixed>
      <p className="muted small">{t('Click a shortcut to rebind it, then press the new key combination (Esc cancels). Mouse: wheel = zoom · Space/middle-drag = pan · right-drag = orbit (3D) · drag on empty canvas = marquee select · double-click shape = edit text · double-click empty canvas = quick add.')}</p>
      <div className="sc-grid">
        {groups.map(([g, list]) => (
          <div key={g}><h4>{t(g)}</h4>
            {list.filter((s, i) => list.findIndex((x) => x.id === s.id) === i).map((s) => (
              <div className="sc" key={s.id}><span>{t(s.label)}</span>
                {edit === s.id
                  ? <input autoFocus className="kbd-in" placeholder={t('Press keys…')} onKeyDown={(e) => { e.preventDefault(); e.stopPropagation(); if (e.key === 'Escape') { setEdit(null); return; } if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return; const combo = normalizeCombo([e.ctrlKey || e.metaKey ? 'Mod' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join('+')); const clash = registry.setBinding(s.id, combo); st().setSettings({ shortcuts: { ...st().settings.shortcuts, [s.id]: combo } }); if (clash) st().notify(`Also used by “${clash}”`); setEdit(null); force((x) => x + 1); }} onBlur={() => setEdit(null)} />
                  : <button type="button" className="kbd-b" onClick={() => setEdit(s.id)}>{registry.keysFor(s.id) ? <kbd>{prettyKeys(registry.keysFor(s.id)!)}</kbd> : <span className="muted">—</span>}</button>}
              </div>
            ))}
          </div>
        ))}
      </div>
      <button type="button" className="btn" onClick={() => { registry.reset(); st().setSettings({ shortcuts: {} }); force((x) => x + 1); }}>{t('Reset all to defaults')}</button>
    </Modal>
  );
}

function SettingsDlg() {
  const s = useEditor((x) => x.settings);
  const set = (p: Partial<typeof s>) => st().setSettings(p);
  const box = (k: 'grid' | 'snap' | 'guides' | 'minimap' | 'flow' | 'autoGrow' | 'rulers' | 'showComments' | 'fpsMeter' | 'onePanel', l: string) => <label className="chk"><input type="checkbox" checked={s[k]} onChange={(e) => set({ [k]: e.target.checked })} /><span>{l}</span></label>;
  return (
    <Modal title={t('Settings')} fixed>
      <div className="field"><span>{t('Language')}</span><Seg value={s.language} onChange={(v) => { if (v !== s.language) set({ language: v }); }} options={[['en', 'English'], ['vi', 'Tiếng Việt']]} /></div>
      <div className="field"><span>{t('Theme')}</span><Seg value={s.theme} onChange={(v) => { set({ theme: v }); document.documentElement.dataset.theme = v; }} options={[['paper', t('Paper')], ['dark', t('Dark')], ['contrast', t('High contrast')]]} /></div>
      <div className="field"><span>{t('3D shape style')}</span><Seg value={s.artStyle} onChange={(v) => set({ artStyle: v })} options={[['anime', t('Anime (cel shading)')], ['paper', t('Paper (soft)')]]} /></div>
      <label className="field"><span>{t('Your name (shown on comments)')}</span><input defaultValue={s.author} placeholder={t('e.g. Minh')} maxLength={60} onBlur={(e) => set({ author: e.target.value.trim() })} /></label>
      {box('grid', t('Show grid'))}{box('snap', t('Snap to grid'))}{box('guides', t('Smart guides'))}{box('minimap', t('Minimap'))}{box('flow', t('Animated connector flow'))}{box('autoGrow', t('Containers grow to fit dropped shapes'))}{box('rulers', t('Rulers in 2D view'))}{box('showComments', t('Show comment pins'))}{box('fpsMeter', t('FPS meter (measure speed on this computer)'))}
      {box('onePanel', t('One side panel at a time on screens narrower than 1440 px'))}
      <p className="muted small">{t('Projects are saved automatically in this browser (IndexedDB). Export JSON or draw.io to keep a copy elsewhere.')}</p>
    </Modal>
  );
}

function Projects() {
  const cloud = useCloud();
  const [tab, setTab] = useState<'local' | 'cloud' | 'team' | 'shared'>(cloud.status === 'signedIn' ? 'cloud' : 'local');
  const [list, setList] = useState<ProjectMeta[] | null>(null);
  const [remote, setRemote] = useState<CloudProject[] | null>(null);
  const [groups, setGroups] = useState<MyGroup[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [pins, setPins] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('isodraw.pins') ?? '[]'); } catch { return []; } });
  const togglePin = (id: string) => setPins((prev) => {
    const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
    try { localStorage.setItem('isodraw.pins', JSON.stringify(next)); } catch { /* ignore */ }
    return next;
  });
  const match = (name: string) => !q.trim() || name.toLowerCase().includes(q.trim().toLowerCase());
  const order = <T extends { id: string; name: string; updatedAt: number }>(rows: T[]) =>
    rows.filter((p) => match(p.name)).sort((a, b) => (pins.includes(b.id) ? 1 : 0) - (pins.includes(a.id) ? 1 : 0) || b.updatedAt - a.updatedAt);
  const Pin = ({ id }: { id: string }) => (
    <button type="button" className={'ib pin' + (pins.includes(id) ? ' on' : '')} aria-label={t('Pin project')} title={t('Pin project')} onClick={() => togglePin(id)}>{pins.includes(id) ? '★' : '☆'}</button>
  );
  const cur = useEditor((s) => s.doc.id);
  const teams = feature('groupProjects');
  const load = () => {
    void listProjects().then(setList).catch(() => setList([]));
    if (cloud.status === 'signedIn') {
      void listCloud().then(setRemote).catch((e) => setErr(e.message));
      if (teams) void myGroups().then((r) => setGroups(r.groups)).catch(() => setGroups([]));
    }
  };
  useEffect(load, [cloud.status]); // eslint-disable-line react-hooks/exhaustive-deps
  // older servers send no scope: owner = mine, the rest = shared
  const scopeOf = (p: CloudProject) => p.scope ?? (p.role === 'owner' ? 'mine' : 'shared');
  const mine = remote?.filter((p) => scopeOf(p) === 'mine') ?? [], team = remote?.filter((p) => scopeOf(p) === 'team') ?? [], shared = remote?.filter((p) => scopeOf(p) === 'shared') ?? [];
  const showTeam = teams && (team.length > 0 || (groups?.length ?? 0) > 0);
  const roleText = (p: CloudProject) => p.role === 'owner' ? t('Owner') : p.role === 'manage' ? t('can manage') : p.role === 'edit' ? t('can edit') : t('view only');
  const cloudRows = (rows: CloudProject[]) => order(rows).map((p) => (
    <div key={p.id} className={'prow' + (p.id === cur ? ' on' : '')}>
      <Pin id={p.id} />
      <button type="button" className="pmain" onClick={() => { openCloudProject(p.id).then(close).catch((e) => setErr(e.message)); }}><b>{p.name}</b>
        <span className="muted">{t('{n} page(s)', { n: p.pages })} · {new Date(p.updatedAt).toLocaleString()}{scopeOf(p) === 'shared' ? ` · ${p.ownerName} · ${roleText(p)}` : scopeOf(p) === 'team' ? ` · ${roleText(p)}` : ''}</span></button>
      {p.role === 'owner' && p.id !== cur && feature('trash') && <button type="button" className="ib danger" aria-label={t('Move to trash {name}', { name: p.name })} title={t('Move to trash')} onClick={async () => { await trashCloud(p.id); load(); useEditor.getState().notify(t('“{name}” moved to the trash', { name: p.name })); }}><Icon name="trash" size={16} /></button>}
    </div>
  ));
  /** team projects under their group's name, and a new project for a group */
  const teamTab = () => {
    const byGroup = new Map<string, { name: string; rows: CloudProject[] }>();
    for (const g of groups ?? []) byGroup.set(g.id, { name: g.name, rows: [] });
    for (const p of team) { const k = p.groupId ?? ''; const e = byGroup.get(k) ?? { name: p.groupName ?? t('Team'), rows: [] }; e.rows.push(p); byGroup.set(k, e); }
    const makers = (groups ?? []).filter((g) => g.canMakeTeam);
    return <>
      {makers.length > 0 && <NewTeamProject groups={makers} onError={setErr} />}
      {!byGroup.size && <EmptyState art="shared" title={t('You are not in any group yet')}>{t('An administrator adds people to groups. Projects of your groups appear here.')}</EmptyState>}
      {[...byGroup.entries()].map(([gid, g]) => <section key={gid || 'none'} className="team-block">
        <h4 className="sub-h"><Icon name="users" size={15} /> {g.name} <span className="muted small">({g.rows.length})</span></h4>
        <div className="plist">{g.rows.length ? cloudRows(g.rows) : <p className="muted small">{t('No team projects in this group yet.')}</p>}</div>
      </section>)}
    </>;
  };
  const tabs: [typeof tab, string][] = [['cloud', t('Mine ({n})', { n: mine.length })], ...(showTeam ? [['team', t('Team ({n})', { n: team.length })] as [typeof tab, string]] : []),
    ['shared', t('Shared with me ({n})', { n: shared.length })], ['local', t('This browser ({n})', { n: list?.length ?? 0 })]];
  return (
    <Modal title={t('Projects')} fixed foot={<>{cloud.status === 'signedIn' && feature('trash') && <button type="button" className="btn" onClick={() => useEditor.getState().set({ dialog: 'trash' })}><Icon name="trash" size={14} /> {t('Trash')}</button>}<span className="grow" /><button type="button" className="btn" onClick={() => { void A.newProject('blank'); close(); }}>{t('+ Blank project')}</button><button type="button" className="btn primary" onClick={() => { void A.newProject('architecture'); close(); }}>{t('+ From architecture sample')}</button></>}>
      {cloud.status === 'signedIn'
        ? <Seg value={tab} onChange={setTab} options={tabs} />
        : <p className="muted small">{cloud.status === 'offline' ? t('Local mode: projects are stored in this browser.') : <>{t('Projects are stored in this browser. ')}<button type="button" className="link" onClick={() => useEditor.getState().set({ dialog: 'account' })}>{t('Sign in')}</button> {t('to sync them across devices and share links.')}</>}</p>}
      {err && <p className="err">{err}</p>}
      <input className="psearch" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search projects…')} aria-label={t('Search projects…')} />
      {tab === 'local' || cloud.status !== 'signedIn' ? <>
        {!list && <p className="muted">{t('Loading…')}</p>}
        {list && !list.length && <EmptyState art="projects" title={t('No saved projects yet.')}>{t('Start from a blank page or a template — everything is saved automatically.')}</EmptyState>}
        <div className="plist">{list && order(list).map((p) => (
          <div key={p.id} className={'prow' + (p.id === cur ? ' on' : '')}>
            <Pin id={p.id} />
            <button type="button" className="pmain" onClick={() => { void A.openProject(p.id); close(); }}><b>{p.name}</b><span className="muted">{t('{n} page(s)', { n: p.pages })} · {new Date(p.updatedAt).toLocaleString()}{cloud.remote[p.id] ? ' · ' + t('synced') : ''}</span></button>
            {p.id !== cur && <button type="button" className="ib danger" aria-label={t('Delete {name}', { name: p.name })} onClick={async () => { if (confirm(cloud.remote[p.id] ? t('Delete the copy of “{name}” in this browser? The cloud copy is kept.', { name: p.name }) : t('Delete the copy of “{name}” in this browser? This cannot be undone.', { name: p.name }))) { await A.removeProject(p.id); load(); } }}><Icon name="trash" size={16} /></button>}
          </div>
        ))}</div>
      </> : tab === 'team' ? (!remote ? <p className="muted">{t('Loading…')}</p> : teamTab())
        : <div className="plist">{!remote ? <p className="muted">{t('Loading…')}</p> : (tab === 'cloud' ? mine : shared).length ? cloudRows(tab === 'cloud' ? mine : shared) : (tab === 'cloud' ? <EmptyState art="projects" title={t('No cloud projects yet')}>{t('Nothing yet — the project you have open syncs automatically.')}</EmptyState> : <EmptyState art="shared" title={t('Nothing shared with you yet')}>{t('Projects others share with you (via an edit or view link) appear here.')}</EmptyState>)}</div>}
    </Modal>
  );
}

/** v1.24: a new project that belongs to one of my groups from the start */
function NewTeamProject({ groups, onError }: { groups: MyGroup[]; onError(e: string): void }) {
  const def = useServerConfig((s) => s.sharing?.teamDefaultRole ?? 'edit');
  const [gid, setGid] = useState(groups[0].id), [name, setName] = useState(''), [role, setRole] = useState<'view' | 'edit'>(def), [busy, setBusy] = useState(false);
  const make = async () => {
    if (busy) return;
    setBusy(true); onError('');
    try { await createTeamProject(gid, name || t('Untitled diagram'), role); close(); }
    catch (e) { onError((e as Error).message); } finally { setBusy(false); }
  };
  return <form className="team-new" onSubmit={(e) => { e.preventDefault(); void make(); }}>
    <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('New team project name…')} aria-label={t('New team project name…')} maxLength={120} />
    {groups.length > 1
      ? <Select value={gid} onChange={(e) => setGid(e.target.value)} aria-label={t('Group')}>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</Select>
      : <span className="chip">{groups[0].name}</span>}
    <Select value={role} onChange={(e) => setRole(e.target.value as 'view' | 'edit')} aria-label={t('Group members can')}>
      <option value="edit">{t('Members can edit')}</option><option value="view">{t('Members can view')}</option></Select>
    <button type="submit" className="btn primary" disabled={busy}>{busy ? '…' : t('Create team project')}</button>
  </form>;
}

function Rename() {
  const name = useEditor((s) => s.doc.name);
  const [v, setV] = useState(name);
  const ok = () => { A.renameProject(v); close(); };
  return <Modal title={t('Rename project')} foot={<><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" onClick={ok}>{t('Rename')}</button></>}><input className="big" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} aria-label={t('Project name')} /></Modal>;
}

function Find() {
  const [q, setQ] = useState('');
  const [allPages, setAll] = useState(false);
  const [rep, setRep] = useState(''), [showReplace, setShowReplace] = useState(false), [matchCase, setMatchCase] = useState(false), [wholeWord, setWholeWord] = useState(false), [inData, setInData] = useState(false);
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId);
  const opts = { pageIds: allPages ? undefined : [pageId], matchCase, wholeWord, includeData: inData };
  const matches = useMemo(() => countMatches(doc, q, opts), [doc, q, allPages, pageId, matchCase, wholeWord, inData]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = useMemo(() => {
    const t = q.trim().toLowerCase(); if (!t) return [];
    const out: { pageId: string; pageName: string; id: string; title: string; kind: string }[] = [];
    for (const p of doc.pages) {
      if (!allPages && p.id !== pageId) continue;
      for (const n of p.nodes) {
        const hay = [n.id, n.type, n.text.title, n.text.subtitle, n.tooltip, n.link, ...n.tags.map((x) => '#' + x), ...Object.entries(n.data).flat()].join(' ').toLowerCase();
        if (hay.includes(t)) out.push({ pageId: p.id, pageName: p.name, id: n.id, title: n.text.title || shapeDef(n.type).name, kind: n.kind === 'group' ? 'Group' : shapeDef(n.type).name });
      }
      for (const e of p.edges) if ([e.id, e.label, e.tooltip, ...e.tags, ...Object.values(e.data)].join(' ').toLowerCase().includes(t)) out.push({ pageId: p.id, pageName: p.name, id: e.id, title: e.label || 'Connector', kind: 'Connector' });
    }
    return out.slice(0, 200);
  }, [q, allPages, doc, pageId]);
  const go = (h: typeof hits[number]) => {
    if (h.pageId !== st().pageId) st().setPage(h.pageId);
    st().select([h.id]); close();
    const p = st().doc.pages.find((x) => x.id === h.pageId)!; const n = p.nodes.find((x) => x.id === h.id);
    if (n) { const b = boundsOf(n); A.env.renderer?.focus({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); }
  };
  return (
    <Modal title={t('Find & replace')}>
      <input className="big" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Name, text, ID, #tag, type, metadata…')} aria-label={t('Search')} onKeyDown={(e) => e.key === 'Enter' && hits[0] && go(hits[0])} />
      <label className="chk"><input type="checkbox" checked={allPages} onChange={(e) => setAll(e.target.checked)} /><span>{t('Search all pages')}</span></label>
      <details className="replace" open={showReplace} onToggle={(e) => setShowReplace((e.target as HTMLDetailsElement).open)}>
        <summary>{t('Replace')}</summary>
        <div className="share-new"><input value={rep} onChange={(e) => setRep(e.target.value)} placeholder={t('Replace with…')} aria-label={t('Replace with')} />
          <button type="button" className="btn primary" disabled={!q || !matches} onClick={() => { st().run(replaceAllText(q, rep, opts)); st().notify(t('Replaced {n} match(es)', { n: matches })); }}>{t('Replace all')} ({matches})</button></div>
        <label className="chk"><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} /><span>{t('Match case')}</span></label>
        <label className="chk"><input type="checkbox" checked={wholeWord} onChange={(e) => setWholeWord(e.target.checked)} /><span>{t('Whole words')}</span></label>
        <label className="chk"><input type="checkbox" checked={inData} onChange={(e) => setInData(e.target.checked)} /><span>{t('Also in data properties')}</span></label>
        <p className="muted small">Replaces in shape titles, subtitles and connector labels{allPages ? ' on every page' : ' on this page'}. One undo step.</p>
      </details>
      <div className="hits">{hits.map((h) => <button key={h.pageId + h.id} type="button" className="hit" onClick={() => go(h)}><b>{h.title}</b><span className="muted">{h.kind}{allPages ? ' · ' + h.pageName : ''}</span></button>)}
        {q && !hits.length && <EmptyState art="search" title={t('No matches.')}>{t('Try another word, a tag or a shape type.')}</EmptyState>}</div>
    </Modal>
  );
}

/** Undo history as a list; click an entry to jump there (draw.io has no equivalent, Figma/Photoshop do). */
function HistoryDlg() {
  useEditor((s) => s.doc); // re-render on change
  const { past, future } = history.entries();
  const rows = [{ label: t('Opened document'), i: -past.length }, ...past.map((l, i) => ({ label: t(l), i: i + 1 - past.length })), ...future.map((l, i) => ({ label: t(l), i: i + 1 }))];
  return (
    <Modal title={t('History')}>
      <p className="muted small">{past.length} step(s) to undo · {future.length} to redo. Click a step to go back or forward to it. Up to 200 steps are kept for this session.</p>
      <div className="hist">{rows.map((r, idx) => (
        <button key={idx} type="button" className={r.i === 0 ? 'cur' : r.i > 0 ? 'fut' : ''} onClick={() => A.jumpHistory(r.i)} aria-current={r.i === 0 ? 'step' : undefined}>
          <span className="n">{idx}</span><span>{r.label}</span>
        </button>
      ))}</div>
    </Modal>
  );
}

/** draw.io "Edit Style": raw, validated JSON of the style of the selection. */
function EditStyle() {
  const s = st(), p = currentPage(s);
  const nodes = p.nodes.filter((n) => s.selection.has(n.id) && n.kind !== 'group');
  const edges = p.edges.filter((e) => s.selection.has(e.id));
  const isNode = nodes.length > 0;
  const base: Record<string, unknown> = isNode ? { style: nodes[0].style, textStyle: nodes[0].textStyle, depth: nodes[0].transform.depth, z: nodes[0].transform.z } : edges[0] ? { style: edges[0].style, router: edges[0].router } : {};
  const [text, setText] = useState(() => JSON.stringify(base, null, 2));
  const [err, setErr] = useState('');
  const apply = () => {
    let v: Record<string, unknown>;
    try { v = JSON.parse(text); } catch (e) { setErr('Invalid JSON: ' + (e as Error).message); return; }
    // only known keys with matching primitive types are accepted
    const check = (obj: unknown, ref: Record<string, unknown>, path: string) => {
      if (!obj || typeof obj !== 'object') throw new Error(path + ' must be an object');
      for (const [k, x] of Object.entries(obj as Record<string, unknown>)) {
        if (!(k in ref)) throw new Error(`Unknown key ${path}.${k}`);
        const want = typeof ref[k];
        if (ref[k] !== null && x !== null && typeof x !== want) throw new Error(`${path}.${k} must be ${want}`);
      }
    };
    try {
      for (const k of Object.keys(v)) if (!(k in base)) throw new Error('Unknown key ' + k);
      check(v.style, base.style as Record<string, unknown>, 'style');
      if (v.textStyle) check(v.textStyle, base.textStyle as Record<string, unknown>, 'textStyle');
    } catch (e) { setErr((e as Error).message); return; }
    if (isNode) st().run(updateNodes(s.pageId, nodes.map((n) => n.id), (n) => {
      n.style = { ...n.style, ...(v.style as object) }; if (v.textStyle) n.textStyle = { ...n.textStyle, ...(v.textStyle as object) };
      n.transform = { ...n.transform, ...(typeof v.depth === 'number' ? { depth: Math.max(0, v.depth) } : {}), ...(typeof v.z === 'number' ? { z: Math.max(0, v.z) } : {}) };
    }, 'Edit style'));
    else st().run(updateEdges(s.pageId, edges.map((e) => e.id), (e) => { e.style = { ...e.style, ...(v.style as object) }; if (typeof v.router === 'string' && ['orthogonal', 'straight', 'curved', 'manual'].includes(v.router)) e.router = v.router as typeof e.router; }, 'Edit style'));
    close();
  };
  if (!isNode && !edges.length) return <Modal title={t('Edit style')}><p className="muted">{t('Select a shape or connector first.')}</p></Modal>;
  return (
    <Modal title={`Edit style — ${isNode ? nodes.length + ' shape(s)' : edges.length + ' connector(s)'}`} wide foot={<><span className="muted small">{t('Applies to the whole selection · Ctrl+Enter to apply')}</span><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" onClick={apply}>{t('Apply')}</button></>}>
      <textarea className="code" rows={18} value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setErr(''); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); apply(); } }} aria-label={t('Style JSON')} />
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}

/** draw.io "Edit Data" (Ctrl+M): ID, tooltip, link, tags and free key/value properties. */
function EditData() {
  const s = st(), p = currentPage(s);
  const id = [...s.selection][0];
  const node = p.nodes.find((n) => n.id === id), edge = p.edges.find((e) => e.id === id);
  const item = node ?? edge;
  const [rows, setRows] = useState<[string, string][]>(() => Object.entries(item?.data ?? {}));
  const [tooltip, setTooltip] = useState(item?.tooltip ?? '');
  const [link, setLink] = useState(node?.link ?? '');
  const [tags, setTags] = useState(item?.tags.join(', ') ?? '');
  const [err, setErr] = useState('');
  if (!item) return <Modal title={t('Edit data')}><p className="muted">{t('Select a shape or connector first.')}</p></Modal>;
  const apply = () => {
    if (link && !/^(https?:\/\/|#page:)/i.test(link)) { setErr('Link must start with https:// or #page:'); return; }
    const keys = rows.map((r) => r[0].trim()).filter(Boolean);
    if (new Set(keys).size !== keys.length) { setErr('Property names must be unique'); return; }
    const data = Object.fromEntries(rows.filter((r) => r[0].trim()).map(([k, v]) => [k.trim(), v]));
    const tagList = tags.split(/[\s,]+/).filter(Boolean).slice(0, 30);
    if (node) st().run(updateNodes(s.pageId, [node.id], (n) => { n.data = data; n.tooltip = tooltip || undefined; n.link = link || undefined; n.tags = tagList; }, 'Edit data'));
    else st().run(updateEdges(s.pageId, [edge!.id], (e) => { e.data = data; e.tooltip = tooltip || undefined; e.tags = tagList; }, 'Edit data'));
    close();
  };
  return (
    <Modal title={t('Edit data')} foot={<><span className="grow" /><button type="button" className="btn" onClick={close}>{t('Cancel')}</button><button type="button" className="btn primary" onClick={apply}>{t('Apply')}</button></>}>
      <div className="field"><span>ID</span><div className="idrow"><code>{item.id}</code><button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(item.id).then(() => st().notify('ID copied'))}>{t('Copy')}</button></div></div>
      <label className="field"><span>{t('Tooltip')}</span><textarea rows={2} value={tooltip} onChange={(e) => setTooltip(e.target.value)} /></label>
      {node && <label className="field"><span>{t('Link (https://… or #page:Page name)')}</span><input value={link} onChange={(e) => setLink(e.target.value)} inputMode="url" /></label>}
      <label className="field"><span>{t('Tags')}</span><input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="frontend, critical" /></label>
      <div className="field"><span>{t('Properties')}</span>
        {rows.map(([k, v], i) => <div className="kv" key={i}><input value={k} placeholder="name" aria-label={t('Property name')} onChange={(e) => setRows(rows.map((r, j) => (j === i ? [e.target.value, r[1]] : r)))} /><input value={v} placeholder="value" aria-label={t('Property value')} onChange={(e) => setRows(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))} /><button type="button" className="ib" aria-label={t('Remove property')} onClick={() => setRows(rows.filter((_, j) => j !== i))}>×</button></div>)}
        <button type="button" className="btn" onClick={() => setRows([...rows, ['', '']])}>+ Property</button>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
    </Modal>
  );
}
