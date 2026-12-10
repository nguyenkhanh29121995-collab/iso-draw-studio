/**
 * Tool dialogs of a database page: read a running database (catalog query, pasted result), a SELECT
 * over chosen tables, sample data, the AI assistant for the schema, and sync with a Git file.
 * Loaded on demand with the rest of the database code.
 */
import { useEffect, useMemo, useState } from 'react';
import { getLang, t } from '../i18n';
import { parseDbml, tableKey } from '../core/dbml/parse';
import { DIALECTS, type Dialect } from '../core/dbml/sql';
import { diffSchemas } from '../core/dbml/diff';
import { CATALOG_DBS, catalogQuery, catalogToDbml, type CatalogDb } from '../core/dbml/catalog';
import { selectQuery } from '../core/dbml/query';
import type { DbGitLink } from '../core/types';
import * as D from '../state/dbml';
import * as C from '../state/cloud';
import * as G from '../state/dbGit';
import { useServerConfig } from '../state/config';
import { currentPage, useEditor } from '../state/store';
import { close, Modal } from './modal';
import { changeText } from './DbMigration';
import { Select } from './Select';
import { Icon } from './Icon';

const st = () => useEditor.getState();
const copy = (text: string, what = t('Copied')) => void navigator.clipboard?.writeText(text).then(() => st().notify(what), () => undefined);

/* ------------------------------------------------------------------ catalog */

export function DbCatalog() {
  const page = useEditor(currentPage);
  const [db, setDb] = useState<CatalogDb>(() => { const x = D.defaultMigrationTarget(page.dbml ?? ''); return x === 'mysql' || x === 'mssql' || x === 'oracle' ? x : 'postgres'; });
  const [pasted, setPasted] = useState('');
  const [lower, setLower] = useState(true);
  const [name, setName] = useState(() => (page.dbml !== undefined ? page.name : t('Database')));
  const [into, setInto] = useState<'new' | 'this'>('new');
  const query = catalogQuery(db);
  const preview = useMemo(() => {
    if (!pasted.trim()) return undefined;
    try { return catalogToDbml(pasted, { db, lowercase: db.startsWith('oracle') && lower, name }); } catch (e) { return { error: (e as Error).message }; }
  }, [pasted, db, lower, name]);
  const go = () => {
    try {
      const r = D.importCatalog(pasted, { db, lowercase: db.startsWith('oracle') && lower, name }, into === 'this' && page.dbml !== undefined ? page.id : undefined);
      st().notify(t('Read {t} tables and {r} relationships', { t: r.tables, r: r.refs }));
      close();
    } catch (e) { st().notify((e as Error).message); }
  };
  return (
    <Modal title={t('Read a running database')} wide fixed foot={<>
      <span className="muted small">{preview && 'tables' in preview ? t('{t} tables · {r} relationships', { t: preview.tables, r: preview.refs }) : t('Nothing leaves your computer but what you paste here — no password is asked for.')}</span>
      <span className="grow" />
      <button type="button" className="btn" onClick={close}>{t('Cancel')}</button>
      <button type="button" className="btn primary" disabled={!preview || 'error' in preview} onClick={go}><Icon name="database" size={15} /> {into === 'this' ? t('Replace this page\'s code') : t('Import as new page')}</button>
    </>}>
      <div className="dbt">
        <div className="dbt-row">
          <label className="field"><span>{t('Database')}</span>
            <Select value={db} onChange={(e) => setDb(e.target.value as CatalogDb)} aria-label={t('Database')}>{CATALOG_DBS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          </label>
          <label className="field"><span>{t('Name')}</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
          {page.dbml !== undefined && <label className="field"><span>{t('Into')}</span>
            <Select value={into} onChange={(e) => setInto(e.target.value as 'new' | 'this')} aria-label={t('Into')}><option value="new">{t('A new page')}</option><option value="this">{t('This page (layout kept)')}</option></Select>
          </label>}
        </div>
        <p className="dbt-step"><b>1.</b> {t('Run this query in your SQL client (DBeaver, SQL Developer, psql, SSMS…) on the database:')}</p>
        <div className="dbt-code"><pre>{query}</pre><button type="button" className="btn sm" onClick={() => copy(query, t('Query copied'))}><Icon name="copy" size={14} /> {t('Copy query')}</button></div>
        <p className="dbt-step"><b>2.</b> {t('Copy every row of the result together with the column names (tab- or comma-separated, psql / mysql output or JSON) and paste it here:')}</p>
        <textarea className="dbt-paste" value={pasted} onChange={(e) => setPasted(e.target.value)} spellCheck={false} placeholder={'kind\ttable_schema\ttable_name\tcolumn_name\tposition\tdata_type\t…'} />
        {db.startsWith('oracle') && <label className="chk"><input type="checkbox" checked={lower} onChange={(e) => setLower(e.target.checked)} /><span>{t('Write Oracle names in lower case')}</span></label>}
        {preview && 'error' in preview && <p className="dbml-error">{t(preview.error)}</p>}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ SELECT */

export function DbQuery() {
  const page = useEditor(currentPage);
  const ast = useMemo(() => parseDbml(D.dbmlOf(page)), [page]);
  const sel = useEditor((s) => s.selection);
  const fromSelection = page.nodes.filter((n) => sel.has(n.id) && n.dbml?.startsWith('table:')).map((n) => n.dbml!.slice(6));
  const [keys, setKeys] = useState<string[]>(fromSelection.length ? fromSelection : ast.tables.slice(0, 1).map(tableKey));
  const [dialect, setDialect] = useState<Dialect>(() => { const x = D.defaultMigrationTarget(page.dbml ?? ''); return (DIALECTS.some((d) => d[0] === x) ? x : 'postgres') as Dialect; });
  const [limit, setLimit] = useState(100);
  const [filter, setFilter] = useState('');
  const chosen = keys.map((k) => ast.tables.find((tb) => tableKey(tb) === k)).filter((x): x is NonNullable<typeof x> => !!x);
  const r = useMemo(() => selectQuery(ast, chosen, dialect, limit), [ast, chosen.map(tableKey).join(), dialect, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (k: string) => setKeys((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]));
  const shown = ast.tables.filter((tb) => !filter || tb.name.toLowerCase().includes(filter.toLowerCase()));
  return (
    <Modal title={t('SELECT query for tables')} wide fixed foot={<>
      <span className="muted small">{t('Tables not related directly are joined through the tables between them.')}</span>
      <span className="grow" />
      <button type="button" className="btn" onClick={close}>{t('Close')}</button>
      <button type="button" className="btn primary" disabled={!r.sql} onClick={() => copy(r.sql, t('Query copied'))}><Icon name="copy" size={15} /> {t('Copy query')}</button>
    </>}>
      <div className="dbt dbt-split">
        <div className="dbt-side">
          <input className="dbt-filter" value={filter} placeholder={t('Find a table…')} onChange={(e) => setFilter(e.target.value)} />
          <ul className="dbt-tables">
            {shown.map((tb) => { const k = tableKey(tb); const i = keys.indexOf(k); return (
              <li key={k}><label className="chk"><input type="checkbox" checked={i >= 0} onChange={() => toggle(k)} /><span>{tb.schema !== 'public' ? tb.schema + '.' : ''}{tb.name}{i === 0 && keys.length > 1 ? <em className="muted"> · FROM</em> : null}</span></label></li>); })}
          </ul>
        </div>
        <div className="dbt-main">
          <div className="dbt-row">
            <label className="field"><span>{t('Database')}</span><Select value={dialect} onChange={(e) => setDialect(e.target.value as Dialect)} aria-label={t('Database')}>{DIALECTS.map(([d, n]) => <option key={d} value={d}>{n}</option>)}</Select></label>
            <label className="field"><span>{t('Rows at most')}</span><input type="number" min={1} max={100000} value={limit} onChange={(e) => setLimit(Math.max(1, Math.min(100000, Number(e.target.value) || 100)))} /></label>
          </div>
          {r.unreachable.length > 0 && <p className="dbml-error">{t('No relationship path to: {list}', { list: r.unreachable.join(', ') })}</p>}
          <pre className="mig-sql dbt-out">{r.sql || t('Tick the tables to query (the first one is the FROM table).')}</pre>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ sample data */

export function DbSample() {
  const page = useEditor(currentPage);
  const sel = useEditor((s) => s.selection);
  const picked = page.nodes.filter((n) => sel.has(n.id) && n.dbml?.startsWith('table:')).map((n) => n.dbml!.slice(6));
  const [rows, setRows] = useState(5);
  const [scope, setScope] = useState<'all' | 'selected'>(picked.length ? 'selected' : 'all');
  const ast = useMemo(() => parseDbml(page.dbml ?? ''), [page.dbml]);
  const go = () => {
    const n = D.fillSampleData(page.id, rows, scope === 'selected' ? picked : undefined);
    st().notify(n ? t('Sample data written for {n} table(s)', { n }) : t('Nothing to fill — fix the code errors first'));
    close();
  };
  return (
    <Modal title={t('Sample data')} foot={<>
      <span className="grow" />
      <button type="button" className="btn" onClick={close}>{t('Cancel')}</button>
      <button type="button" className="btn primary" disabled={!!ast.errors.length || page.dbml === undefined} onClick={go}>{t('Write sample rows')}</button>
    </>}>
      <p className="muted">{t('Writes a records block of plausible rows into each table: names, e-mails, phone numbers, dates, amounts, enum values, and keys that point at rows of their parent tables. Existing records blocks of those tables are replaced. The SQL export turns them into INSERT statements.')}</p>
      <div className="dbt-row">
        <label className="field"><span>{t('Rows per table')}</span><input type="number" min={1} max={200} value={rows} onChange={(e) => setRows(Math.max(1, Math.min(200, Number(e.target.value) || 5)))} /></label>
        <label className="field"><span>{t('Tables')}</span>
          <Select value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'selected')} aria-label={t('Tables')}>
            <option value="all">{t('All tables ({n})', { n: ast.tables.length })}</option>
            <option value="selected" disabled={!picked.length}>{t('Selected tables ({n})', { n: picked.length })}</option>
          </Select>
        </label>
      </div>
      <p className="muted small">{getLang() === 'vi' ? 'Tên người, địa chỉ, thành phố viết bằng tiếng Việt.' : 'Names, streets and cities are written in English.'}</p>
    </Modal>
  );
}

/* ------------------------------------------------------------------ AI */

const AI_IDEAS_VI = ['Thêm created_at, updated_at cho mọi bảng', 'Thêm bảng audit_log ghi lại ai sửa gì', 'Thêm index cho các khoá ngoại', 'Tách địa chỉ ra bảng riêng', 'Viết note mô tả cho từng bảng'];
const AI_IDEAS_EN = ['Add created_at and updated_at to every table', 'Add an audit_log table recording who changed what', 'Index every foreign key', 'Move addresses into their own table', 'Write a note describing each table'];

export function DbAi() {
  const enabled = C.useCloud((s) => s.ai);
  const signedIn = C.useCloud((s) => s.status === 'signedIn');
  const page = useEditor(currentPage);
  const code = page.dbml ?? '';
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const review = useMemo(() => {
    if (result === null) return undefined;
    const a = parseDbml(code), b = parseDbml(result);
    return { errors: b.errors, diff: diffSchemas(a, b) };
  }, [result, code]);
  const ask = async () => {
    setErr(''); setBusy(true); setResult(null);
    try { setResult(await C.aiDbml(prompt, code)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const apply = () => { if (result === null) return; D.applyDbml(page.id, result); st().notify(t('Applied — Ctrl+Z undoes it')); close(); };
  if (enabled === false) return (
    <Modal title={t('AI assistant for the schema')}>
      <p>{t('AI is not enabled on this server yet.')}</p>
      <p className="muted small">{t('Add this to the .env file next to docker-compose.yml:')}</p>
      <pre className="code-sample">{'AI_API_KEY=sk-...        # Anthropic or OpenAI key\nAI_PROVIDER=anthropic    # or: openai'}</pre>
    </Modal>
  );
  const ideas = getLang() === 'vi' ? AI_IDEAS_VI : AI_IDEAS_EN;
  return (
    <Modal title={t('AI assistant for the schema')} wide fixed foot={<>
      <span className="muted small">{signedIn ? t('The assistant sends the code of this page to the AI provider set up on the server.') : t('Sign in first (guest works too).')}</span>
      <span className="grow" />
      <button type="button" className="btn" onClick={close}>{t('Cancel')}</button>
      {result === null
        ? <button type="button" className="btn primary" disabled={busy || prompt.trim().length < 4 || !signedIn} onClick={() => void ask()}>{busy ? t('Working…') : t('Ask')}</button>
        : <><button type="button" className="btn" onClick={() => setResult(null)}>{t('Discard')}</button>
          <button type="button" className="btn primary" disabled={!!review?.errors.length || !review?.diff.changes.length} onClick={apply}><Icon name="check" size={15} /> {t('Apply to the code')}</button></>}
    </>}>
      <div className="dbt">
        <label className="field"><span>{t('What should change in the schema?')}</span>
          <textarea rows={3} value={prompt} maxLength={2000} autoFocus spellCheck={false} placeholder={t('Example: add a payments table linked to orders, with method, amount and status')}
            onChange={(e) => { setPrompt(e.target.value); setErr(''); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && prompt.trim().length >= 4 && !busy) void ask(); }} />
        </label>
        <div className="acts"><span className="muted small">{t('Ideas')}:</span>{ideas.map((x) => <button key={x} type="button" className="btn sm" onClick={() => setPrompt(x)}>{x}</button>)}</div>
        {err && <p className="err" role="alert">{err}</p>}
        {review && <>
          {review.errors.length > 0 && <p className="dbml-error">{t('The answer has syntax errors (line {n}: {m}) — ask again or rephrase.', { n: review.errors[0].line, m: review.errors[0].message })}</p>}
          {!review.errors.length && !review.diff.changes.length && <p className="muted">{t('The answer changes nothing in the schema.')}</p>}
          {review.diff.changes.length > 0 && <>
            <p className="mig-sum">{t('{n} change(s)', { n: review.diff.changes.length })}{review.diff.changes.some((c) => c.destructive) ? <span className="mig-warn"> · {t('includes drops')}</span> : null}</p>
            <ul className="mig-list">{review.diff.changes.map((c, i) => <li key={i} className={'mig-' + c.kind + (c.destructive ? ' mig-destructive' : '')}><b>{{ add: '+', drop: '−', change: '~', rename: '→' }[c.kind]}</b> {changeText(c)}</li>)}</ul>
          </>}
          <details className="dbt-details"><summary>{t('The new code')}</summary><pre className="mig-sql">{result}</pre></details>
        </>}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Git */

export function DbGit() {
  const page = useEditor(currentPage);
  const saved = page.dbmlGit;
  const [link, setLink] = useState<DbGitLink>(() => saved ?? { provider: 'github', repo: '', branch: 'main', path: 'schema.dbml' });
  const [token, setToken] = useState(() => (saved ? G.readToken(saved) : ''));
  const [remember, setRemember] = useState(() => (saved ? G.tokenRemembered(saved) : false));
  const [message, setMessage] = useState(() => t('Update database schema'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  useEffect(() => { if (saved) setLink(saved); }, [saved]);
  const dirtyLink = !saved || saved.provider !== link.provider || saved.repo !== link.repo || saved.branch !== link.branch || saved.path !== link.path || (saved.baseUrl ?? '') !== (link.baseUrl ?? '');
  const hosts = useServerConfig((x) => x.git.hosts);
  const hostOk = G.hostAllowed({ provider: link.provider, baseUrl: link.baseUrl?.trim() || undefined }, hosts);
  const valid = hostOk && !!link.repo.trim() && !!link.branch.trim() && !!link.path.trim() && (!link.baseUrl || /^https:\/\//.test(link.baseUrl));
  const localChanged = !!saved?.hash && page.dbml !== undefined && G.codeHash(page.dbml) !== saved.hash;
  const keep = () => { const l = { ...link, repo: link.repo.trim().replace(/^\/|\/$/g, ''), path: link.path.trim().replace(/^\//, ''), baseUrl: link.baseUrl?.trim() || undefined, ...(dirtyLink ? { sha: undefined, at: undefined, hash: undefined } : {}) }; D.setDbGitLink(page.id, l); G.saveToken(l, token, remember); return l; };
  const run = async (what: 'pull' | 'push') => {
    setErr(''); setBusy(true);
    try {
      if (dirtyLink || !saved) keep(); else G.saveToken(saved, token, remember);
      if (what === 'pull') {
        if (localChanged && !confirm(t('This page has changes that are not in the repository. Pulling replaces them (Ctrl+Z brings them back). Pull anyway?'))) return;
        await D.pullDbGit(page.id, token);
        st().notify(t('Pulled {path}', { path: link.path }));
      } else {
        await D.pushDbGit(page.id, token, message.trim() || t('Update database schema'));
        st().notify(t('Pushed to {branch}', { branch: link.branch }));
      }
    } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
  };
  const fromUrl = (v: string) => { setUrl(v); const p = G.parseGitUrl(v); if (p) setLink((l) => ({ ...l, ...Object.fromEntries(Object.entries(p).filter(([, x]) => x !== undefined)) } as DbGitLink)); };
  return (
    <Modal title={t('Sync with a Git file')} wide foot={<>
      {saved && <button type="button" className="btn" onClick={() => { D.setDbGitLink(page.id, undefined); G.saveToken(saved, '', false); setToken(''); }}>{t('Unlink')}</button>}
      <span className="grow" />
      <button type="button" className="btn" disabled={busy || !valid} onClick={() => void run('pull')}><Icon name="download" size={15} /> {t('Pull')}</button>
      <button type="button" className="btn primary" disabled={busy || !valid || !token} title={!token ? t('Pushing needs an access token with write access') : undefined} onClick={() => void run('push')}><Icon name="upload" size={15} /> {t('Push')}</button>
    </>}>
      <div className="dbt">
        <label className="field"><span>{t('Repository or file URL (fills in the fields)')}</span><input value={url} placeholder="https://github.com/acme/app/blob/main/db/schema.dbml" onChange={(e) => fromUrl(e.target.value)} /></label>
        <div className="dbt-row">
          <label className="field"><span>{t('Host')}</span>
            <Select value={link.provider} onChange={(e) => setLink({ ...link, provider: e.target.value as DbGitLink['provider'] })} aria-label={t('Host')}><option value="github">GitHub</option><option value="gitlab">GitLab</option></Select>
          </label>
          <label className="field"><span>{t('Server (self-hosted only)')}</span><input value={link.baseUrl ?? ''} placeholder={link.provider === 'gitlab' ? 'https://gitlab.company.vn' : 'https://github.company.com'} onChange={(e) => setLink({ ...link, baseUrl: e.target.value })} /></label>
        </div>
        {hosts.length > 0 && <p className={hostOk ? 'small muted' : 'err'}>{hostOk ? t('Allowed Git hosts: {hosts}', { hosts: hosts.join(', ') }) : t('{host} is not an allowed Git host. Your administrator allows: {hosts}', { host: G.gitHostOf({ provider: link.provider, baseUrl: link.baseUrl?.trim() || undefined }) || '?', hosts: hosts.join(', ') })}</p>}
        <div className="dbt-row">
          <label className="field"><span>{link.provider === 'github' ? t('Repository (owner/name)') : t('Project (group/name or id)')}</span><input value={link.repo} placeholder={link.provider === 'github' ? 'acme/app' : 'team/backend'} onChange={(e) => setLink({ ...link, repo: e.target.value })} /></label>
          <label className="field"><span>{t('Branch')}</span><input value={link.branch} onChange={(e) => setLink({ ...link, branch: e.target.value })} /></label>
          <label className="field"><span>{t('File')}</span><input value={link.path} placeholder="db/schema.dbml" onChange={(e) => setLink({ ...link, path: e.target.value })} /></label>
        </div>
        <div className="dbt-row">
          <label className="field"><span>{t('Access token')}</span><input type="password" autoComplete="off" value={token} placeholder={link.provider === 'github' ? 'github_pat_… (Contents: read & write)' : 'glpat-… (api / write_repository)'} onChange={(e) => setToken(e.target.value)} /></label>
          <label className="field"><span>{t('Commit message')}</span><input value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        </div>
        <label className="chk"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>{t('Remember the token in this browser (otherwise it is forgotten when the tab closes)')}</span></label>
        <p className="muted small">{t('The token stays in this browser and is sent only to the Git host — not saved in the diagram, not sent to this app\'s server. A public repository can be pulled without one.')}</p>
        {saved && <p className="dbt-status">
          <a href={G.webUrl(saved)} target="_blank" rel="noopener noreferrer"><Icon name="link" size={13} /> {saved.repo}/{saved.path}@{saved.branch}</a>
          {saved.at ? <span className="muted"> · {t('last sync {when}', { when: new Date(saved.at).toLocaleString(getLang() === 'vi' ? 'vi-VN' : 'en-GB') })}</span> : <span className="muted"> · {t('not synced yet')}</span>}
          {localChanged && <span className="mig-warn"> · {t('changed here since')}</span>}
        </p>}
        {err && <p className="err" role="alert">{err}</p>}
      </div>
    </Modal>
  );
}
