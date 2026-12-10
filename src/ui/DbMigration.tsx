/**
 * Migration script dialog for a database page: compare the code now with a saved baseline, another
 * database page, or a pasted schema (DBML, SQL, mongosh, CQL, DynamoDB, mapping), list what changed and
 * show the script for the database: SQL dialects (ALTER …) or NoSQL (collMod, ALTER TABLE, update-table, _mapping).
 */
import { useMemo, useState } from 'react';
import { getLang, t } from '../i18n';
import { DIALECTS } from '../core/dbml/sql';
import { NOSQL_MIGRATIONS } from '../core/dbml/nosql-migrate';
import type { SchemaChange } from '../core/dbml/diff';
import * as D from '../state/dbml';
import { currentPage, useEditor } from '../state/store';
import { Modal } from './modal';
import { Select } from './Select';
import { Icon } from './Icon';

const st = () => useEditor.getState();
const SIGN = { add: '+', drop: '−', change: '~', rename: '→' } as const;

export function changeText(c: SchemaChange) {
  const what = t(c.object === 'enum value' ? 'enum value' : c.object);
  if (c.kind === 'rename') return t('{what} {name} renamed to {to}', { what, name: c.name, to: c.detail ?? '' });
  const detail = c.detail?.replace(/^(\d+) columns$/, (_, n: string) => t('{n} columns', { n }));
  return `${what} ${c.name}${detail ? ': ' + detail : ''}`;
}

export function DbMigration() {
  const page = useEditor(currentPage);
  const pages = useEditor((s) => s.doc.pages);
  const others = pages.filter((p) => p.dbml !== undefined && p.id !== page.id);
  const [source, setSource] = useState<string>(page.dbmlBaseline ? 'baseline' : others[0] ? 'page:' + others[0].id : 'paste');
  const [pasted, setPasted] = useState('');
  const [dialect, setDialect] = useState<D.MigrationTarget>(() => D.defaultMigrationTarget(page.dbml ?? ''));
  const nosql = D.isNoSqlMigration(dialect);
  const [format, setFormat] = useState<D.MigrationFormat>('sql');
  const fromText = source === 'baseline' ? page.dbmlBaseline?.text ?? '' : source.startsWith('page:') ? pages.find((p) => 'page:' + p.id === source)?.dbml ?? '' : pasted;
  const result = useMemo(() => (fromText.trim() || source !== 'paste' ? D.migrationOf(fromText, dialect, page, nosql ? 'sql' : format) : undefined), [fromText, dialect, page, source, format, nosql]);
  const fromLabel = source === 'baseline' ? t('Saved baseline ({when})', { when: page.dbmlBaseline ? new Date(page.dbmlBaseline.at).toLocaleDateString(getLang() === 'vi' ? 'vi-VN' : 'en-GB') : '' }) : source.startsWith('page:') ? t('Page: {name}', { name: pages.find((p) => 'page:' + p.id === source)?.name ?? '' }) : t('Pasted schema');
  const showOnDiagram = () => { D.compareDbPage(page.id, fromText, fromLabel); st().set({ dialog: null }); };
  const destructive = result?.diff.changes.filter((c) => c.destructive).length ?? 0;
  const when = page.dbmlBaseline ? new Date(page.dbmlBaseline.at).toLocaleString(getLang() === 'vi' ? 'vi-VN' : 'en-GB') : '';
  const copy = () => void navigator.clipboard?.writeText(result?.sql ?? '').then(() => st().notify(t('Script copied')), () => undefined);
  const save = async () => { const A = await import('../state/actions'); A.download(result?.sql ?? '', D.migrationFile(page.name || 'database', dialect, nosql ? 'sql' : format), nosql || format === 'laravel' ? 'text/plain' : format === 'liquibase' ? 'application/yaml' : 'application/sql'); };
  return (
    <Modal title={t('Migration script')} wide fixed foot={<>
      <button type="button" className="btn" onClick={() => D.setDbBaseline(page.id)} title={t('Remember the code as it is now (for example what is deployed); later scripts start from it')}><Icon name="check" size={15} /> {t('Save baseline now')}</button>
      {page.dbmlBaseline && <button type="button" className="btn" onClick={() => { D.clearDbBaseline(page.id); setSource(others[0] ? 'page:' + others[0].id : 'paste'); }}>{t('Clear baseline')}</button>}
      <span className="grow" />
      <button type="button" className="btn" disabled={!result?.diff.changes.length || !!result?.errors} title={t('Colour what changed on the diagram: new green, changed amber, renamed blue')} onClick={showOnDiagram}><Icon name="eye" size={15} /> {t('Show on diagram')}</button>
      <button type="button" className="btn" disabled={!result?.diff.changes.length} onClick={copy}><Icon name="copy" size={15} /> {t('Copy')}</button>
      <button type="button" className="btn primary" disabled={!result?.diff.changes.length} onClick={() => void save()}><Icon name="download" size={15} /> {nosql || format !== 'sql' && format !== 'flyway' ? t('Download') : t('Download .sql')}</button>
    </>}>
      <div className="mig">
        <div className="mig-row">
          <label className="field"><span>{t('From')}</span>
            <Select value={source} onChange={(e) => setSource(e.target.value)} aria-label={t('From')}>
              {page.dbmlBaseline && <option value="baseline">{t('Saved baseline ({when})', { when })}</option>}
              {others.map((p) => <option key={p.id} value={'page:' + p.id}>{t('Page: {name}', { name: p.name })}</option>)}
              <option value="paste">{t('Pasted DBML or SQL…')}</option>
            </Select>
          </label>
          <span className="mig-arrow">→ <b>{page.name}</b> <span className="muted">({t('the code now')})</span></span>
          <label className="field"><span>{t('Database')}</span>
            <Select value={dialect} onChange={(e) => setDialect(e.target.value as D.MigrationTarget)} aria-label={t('Database')}>
              {DIALECTS.map(([d, n]) => <option key={d} value={d}>SQL · {n}</option>)}
              {NOSQL_MIGRATIONS.map(([d, n]) => <option key={d} value={d}>NoSQL · {n}</option>)}
            </Select>
          </label>
          {!nosql && <label className="field"><span>{t('Format')}</span>
            <Select value={format} onChange={(e) => setFormat(e.target.value as D.MigrationFormat)} aria-label={t('Format')}>
              <option value="sql">{t('SQL script')}</option>
              <option value="flyway">{t('Flyway (V…__name.sql)')}</option>
              <option value="liquibase">{t('Liquibase changelog (YAML)')}</option>
              <option value="laravel">{t('Laravel migration (PHP)')}</option>
            </Select>
          </label>}
        </div>
        {source === 'paste' && <textarea className="mig-paste" value={pasted} onChange={(e) => setPasted(e.target.value)} spellCheck={false} placeholder={t('Paste the old schema: DBML, a CREATE TABLE script, or a NoSQL schema (mongosh, CQL, DynamoDB, Elasticsearch mapping)')} />}
        {!page.dbmlBaseline && source !== 'baseline' && <p className="muted small">{t('Tip: “Save baseline now” after each release, and the next script starts from there.')}</p>}
        {result && (result.errors ? <p className="dbml-error">{t('One of the two schemas has syntax errors — fix them first.')}</p>
          : !result.diff.changes.length ? <p className="muted"><Icon name="check" size={14} /> {t('No changes: the schemas are the same.')}</p>
            : <>
              <p className="mig-sum">{t('{n} change(s)', { n: result.diff.changes.length })}{destructive ? <span className="mig-warn"> · {t('{n} drop data — back up first', { n: destructive })}</span> : null}</p>
              <ul className="mig-list">{result.diff.changes.map((c, i) => <li key={i} className={'mig-' + c.kind + (c.destructive ? ' mig-destructive' : '')}><b>{SIGN[c.kind]}</b> {changeText(c)}</li>)}</ul>
              <pre className="mig-sql" aria-label={t('Migration script')}>{result.sql}</pre>
            </>)}
      </div>
    </Modal>
  );
}

