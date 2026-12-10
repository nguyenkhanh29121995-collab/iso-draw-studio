/**
 * Inspector extras for a table drawn from DBML: its sample data (records), column checks and custom
 * properties, and its data lineage. Read from the page's code; loaded only on database pages.
 */
import { useMemo } from 'react';
import { t } from '../i18n';
import { parseDbml, tableKey } from '../core/dbml/parse';
import type { DiagramNode } from '../core/types';
import { currentPage, useEditor } from '../state/store';
import { Section } from './controls';

export function DbTableExtras({ n }: { n: DiagramNode }) {
  const code = useEditor((s) => currentPage(s).dbml ?? '');
  const ast = useMemo(() => parseDbml(code), [code]);
  const table = ast.tables.find((x) => 'table:' + tableKey(x) === n.dbml);
  if (!table) return null;
  const rec = table.records;
  const extra = table.columns.filter((c) => c.checks.length || c.props.length);
  const from: string[] = [], into: string[] = [];
  for (const d of ast.deps) for (const e of d.edges) {
    if (!e.from.table || !e.to.table) continue;
    const end = (tb: typeof table, c?: string) => (tb.schema !== 'public' ? tb.schema + '.' : '') + tb.name + (c ? '.' + c : '');
    if (e.to.table === table) from.push(`${end(e.from.table, e.from.column)} → ${e.to.column ?? '*'}`);
    if (e.from.table === table) into.push(`${e.from.column ?? '*'} → ${end(e.to.table, e.to.column)}`);
  }
  return <>
    <Section title={`${t('Indexes')} (${table.indexes.length})`}>
      {table.indexes.length ? <ul className="db-index-list">{table.indexes.map((idx, i) => <li key={`${idx.range.start}:${i}`}>
        <div className="db-index-head"><strong>{idx.name || `${t('Index')} ${i + 1}`}</strong><span className="chip">{idx.pk ? 'PK' : idx.unique ? 'Unique' : 'Index'}</span></div>
        <div className="db-index-cols">{idx.columns.map((c, j) => <code key={j}>{c.name ?? c.expr}{c.order ? ` ${c.order.toUpperCase()}` : ''}</code>)}</div>
        {idx.type && <div className="muted small">{t('Type')}: {idx.type}</div>}
        {idx.note && <p className="muted small">{idx.note}</p>}
        {idx.props.length > 0 && <div className="db-index-cols">{idx.props.map((prop, j) => <code key={j}>{prop.key}: {prop.value}</code>)}</div>}
      </li>)}</ul> : <p className="muted small">{t('No indexes defined.')}</p>}
      <p className="muted small">{t('Edit indexes in the page DBML code.')}</p>
    </Section>
    {rec && rec.rows.length > 0 && <Section title={t('Sample data ({n} rows)', { n: rec.rows.length })}>
      <div className="db-records">
        <table>
          <thead><tr>{rec.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{rec.rows.slice(0, 30).map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} className={v.kind === 'null' ? 'muted' : ''}>{v.kind === 'null' ? 'null' : v.text}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {rec.example && <p className="muted small">{t('Example rows: kept in the code, not written as INSERTs')}</p>}
    </Section>}
    {extra.length > 0 && <Section title={t('Checks and properties')}>
      <ul className="db-facts">{extra.map((c) => <li key={c.name}><b>{c.name}</b>{c.checks.map((x, i) => <code key={i}>CHECK {x}</code>)}{c.props.map((p) => <span key={p.key}>{p.key}: {p.value}</span>)}</li>)}</ul>
    </Section>}
    {(from.length > 0 || into.length > 0) && <Section title={t('Data lineage')}>
      <ul className="db-facts">
        {from.map((x) => <li key={'f' + x}><span className="muted">{t('built from')}</span> {x}</li>)}
        {into.map((x) => <li key={'i' + x}><span className="muted">{t('feeds')}</span> {x}</li>)}
      </ul>
    </Section>}
  </>;
}
