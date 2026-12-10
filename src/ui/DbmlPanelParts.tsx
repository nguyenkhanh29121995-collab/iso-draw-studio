/**
 * Pieces of the DBML panel: the table finder, the schema check list (with its fixes), and the
 * banner shown while the diagram is coloured by a comparison with an older schema.
 */
import { useMemo, useState } from 'react';
import { t } from '../i18n';
import { tableKey, type DbmlAst } from '../core/dbml/parse';
import { fillText, type LintIssue, type LintText } from '../core/dbml/lint';
import { currentPage, useEditor } from '../state/store';
import * as D from '../state/dbml';
import { Icon } from './Icon';

const st = () => useEditor.getState();
/** a lint text in the editor's language: the template translated, the names filled in */
export const sayLint = (x: LintText) => fillText({ template: t(x.template), params: x.params });

/** Find a table by name (or a column): Enter or a click selects it and brings it into view. */
export function TableFinder({ ast, onPick }: { ast: DbmlAst; onPick: (key: string) => void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    const out: { key: string; label: string; detail: string; score: number }[] = [];
    for (const tb of ast.tables) {
      const name = (tb.schema !== 'public' ? tb.schema + '.' : '') + tb.name;
      const n = name.toLowerCase();
      if (n.includes(s)) out.push({ key: tableKey(tb), label: name, detail: t('{n} columns', { n: tb.columns.length }), score: n === s ? 0 : n.startsWith(s) ? 1 : 2 });
      else {
        const col = tb.columns.find((c) => c.name.toLowerCase().includes(s));
        if (col) out.push({ key: tableKey(tb), label: name, detail: `· ${col.name}`, score: 3 });
      }
    }
    return out.sort((a, b) => a.score - b.score || a.label.localeCompare(b.label)).slice(0, 12);
  }, [q, ast]);
  const pick = (i: number) => { const h = hits[i]; if (!h) return; onPick(h.key); setQ(''); };
  return (
    <div className="dbml-find">
      <Icon name="search" size={14} />
      <input value={q} placeholder={t('Find a table or column…')} aria-label={t('Find a table')} spellCheck={false}
        onChange={(e) => { setQ(e.target.value); setActive(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(hits.length - 1, a + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          else if (e.key === 'Enter') { e.preventDefault(); pick(active); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setQ(''); e.currentTarget.blur(); }
        }} />
      {hits.length > 0 && <ul className="dbml-find-list" role="listbox" aria-label={t('Tables')}>
        {hits.map((h, i) => <li key={h.key + h.detail} role="option" aria-selected={i === active} className={i === active ? 'on' : ''}
          onMouseDown={(e) => { e.preventDefault(); pick(i); }} onMouseEnter={() => setActive(i)}><b>{h.label}</b><em>{h.detail}</em></li>)}
      </ul>}
    </div>
  );
}

/** The schema check list: each finding jumps to its code; a fix button where the fix is mechanical. */
export function LintDrawer({ issues, stale, readOnly, showInfo, setShowInfo, onJump, onFix, onClose }: {
  issues: LintIssue[]; stale: boolean; readOnly: boolean; showInfo: boolean; setShowInfo: (v: boolean) => void;
  onJump: (i: LintIssue) => void; onFix: (i: LintIssue) => void; onClose: () => void;
}) {
  const shown = issues.filter((i) => showInfo || i.level === 'warning');
  const warnings = issues.filter((i) => i.level === 'warning').length, infos = issues.length - warnings;
  return (
    <section className="dbml-lint" aria-label={t('Schema check')}>
      <header>
        <b><Icon name="check" size={14} /> {t('Schema check')}</b>
        <span className="muted small">{t('{w} warnings · {i} tips', { w: warnings, i: infos })}</span>
        <span className="grow" />
        <label className="chk small"><input type="checkbox" checked={showInfo} onChange={(e) => setShowInfo(e.target.checked)} /><span>{t('Tips')}</span></label>
        <button type="button" className="ib" aria-label={t('Close')} title={t('Close')} onClick={onClose}><Icon name="close" size={14} /></button>
      </header>
      {!shown.length ? <p className="muted small"><Icon name="check" size={13} /> {issues.length ? t('Only tips left — tick Tips to see them.') : t('Nothing to point out.')}</p>
        : <ul>{shown.slice(0, 300).map((i, k) => (
          <li key={k + i.rule + i.start} className={'lint-' + i.level}>
            <button type="button" className="lint-msg" onClick={() => onJump(i)} title={t('Go to line {n}', { n: i.line })}>
              <i aria-hidden="true">{i.level === 'warning' ? '!' : 'i'}</i><span className="lint-line">{i.line}</span>{sayLint(i.text)}
            </button>
            {i.fix && !readOnly && <button type="button" className="btn xs" disabled={stale} title={stale ? t('Wait until the code is checked again') : undefined} onClick={() => onFix(i)}>{sayLint(i.fix.text)}</button>}
          </li>))}{shown.length > 300 && <li className="muted small">{t('+{n} more — fix these first', { n: shown.length - 300 })}</li>}</ul>}
    </section>
  );
}

/** While the diagram is coloured by a comparison: what changed, and a way out. */
export function CompareBanner() {
  const cmp = useEditor((s) => s.dbCompare);
  const pageId = useEditor((s) => s.pageId);
  if (!cmp || cmp.pageId !== pageId) return null;
  const n = (m: string) => Object.values(cmp.tables).filter((x) => x === m).length;
  const cols = Object.values(cmp.columns).reduce((a, c) => a + Object.keys(c).length, 0);
  const goneCols = Object.values(cmp.droppedColumns).reduce((a, c) => a + c.length, 0);
  const tip = [...cmp.dropped.map((x) => t('Table dropped: {name}', { name: x })), ...Object.entries(cmp.droppedColumns).flatMap(([k, list]) => list.map((c) => t('Column dropped: {name}', { name: `${k.replace(/^public\./, '')}.${c}` })))].join('\n');
  return (
    <div className="dbml-compare" role="status" title={tip || undefined}>
      <span className="dot add" /> {t('{n} new', { n: n('add') })}
      <span className="dot change" /> {t('{n} changed', { n: n('change') + n('rename') })}
      {cols > 0 && <span className="muted">· {t('{n} columns', { n: cols })}</span>}
      {(cmp.dropped.length > 0 || goneCols > 0) && <span className="drop">· {t('{n} dropped', { n: cmp.dropped.length + goneCols })}</span>}
      <span className="grow" />
      <span className="muted small" title={cmp.label}>{t('vs {what}', { what: cmp.label })}</span>
      <button type="button" className="btn xs" onClick={() => D.compareDbPage(currentPage(st()).id, undefined)}>{t('Stop comparing')}</button>
    </div>
  );
}
