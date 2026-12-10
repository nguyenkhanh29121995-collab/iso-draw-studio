/**
 * Inspector → Issues: "Validate diagram".
 *
 * Model checks (core/pageCheck) run live as the diagram changes. The button adds what can only be
 * seen on screen — text that does not fit, labels painted over each other — for the page shown, and
 * keeps re-checking it after each edit until the page changes. Database pages also list the schema
 * checks of the code panel (loaded on demand, so the database code stays out of the main bundle).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../i18n';
import { checkPage, insideParent, LEVEL_ORDER, type CheckLevel, type PageCheck } from '../core/pageCheck';
import { deleteItems, moveNodes, setPageProps } from '../core/ops';
import type { DiagramPage, Id } from '../core/types';
import type { LintIssue } from '../core/dbml/lint';
import * as A from '../state/actions';
import { liveSnapshot } from '../state/liveData';
import { currentPage, useEditor } from '../state/store';
import { Section, Seg } from './controls';
import { Icon } from './Icon';

const st = () => useEditor.getState();

interface Found extends PageCheck { pageId: Id; pageName: string; lint?: LintIssue }

type DbLint = { text: string; checks: Found[] };

const LEVEL_TITLE: Record<CheckLevel, string> = { error: 'Errors', warning: 'Warnings', info: 'Suggestions' };
/** rules a person may hide: the ones that can be a deliberate choice */
const HIDEABLE = new Set(['overlap', 'outside-parent', 'duplicate-edge', 'unconnected', 'branch-labels', 'untitled', 'label-overlap', 'text-overflow', 'dbml']);

const say = (c: PageCheck) => {
  const params = { ...c.params };
  if (c.rule === 'binding' && params.warning) {
    const limit = /^Above configured limit \((.+)\)$/.exec(params.warning);
    params.warning = limit ? t('Above configured limit ({n})', { n: limit[1] }) : t(params.warning);
  }
  return t(c.text, params);
};

/** DBML lint of one database page, mapped onto its table shapes */
async function dbChecks(page: DiagramPage): Promise<Found[]> {
  const [{ parseDbml, tableKey }, { lintDbml, fillText }] = await Promise.all([import('../core/dbml/parse'), import('../core/dbml/lint')]);
  const text = page.dbml ?? '';
  const ast = parseDbml(text);
  const base = { pageId: page.id, pageName: page.name };
  if (ast.errors.length) return [{ ...base, key: 'dbml:parse', rule: 'dbml', level: 'error', id: page.id, ids: [], text: 'The database code has {n} error(s) — open the code panel to fix them.', params: { n: String(ast.errors.length) } }];
  return lintDbml(text, ast).map((issue) => {
    const table = ast.tables.find((tb) => issue.start >= tb.range.start && issue.start <= tb.range.end);
    const node = table ? page.nodes.find((n) => n.dbml === 'table:' + tableKey(table)) : undefined;
    return { ...base, key: `dbml:${issue.rule}:${fillText(issue.text)}`, rule: 'dbml', level: issue.level, id: node?.id ?? page.id, ids: node ? [node.id] : [],
      text: issue.text.template, params: Object.fromEntries(Object.entries(issue.text.params).map(([k, v]) => [k, String(v)])), lint: issue };
  });
}

export function IssuesPanel() {
  const page = useEditor(currentPage);
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const mode = useEditor((s) => s.mode);
  const source = useEditor(liveSnapshot);
  const [allPages, setAllPages] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number>();
  const [screen, setScreen] = useState<{ pageId: Id; checks: Found[] }>();
  const [db, setDb] = useState<Record<Id, DbLint>>({});
  const [flash, setFlash] = useState(0);

  const pages = useMemo(() => (allPages ? doc.pages : doc.pages.filter((p) => p.id === page.id)), [allPages, doc.pages, page.id]);
  const model = useMemo(() => {
    const d = source ? { ...doc, dataSnapshot: source } : doc;
    return pages.flatMap((p) => checkPage(p, d).map((c) => ({ ...c, pageId: p.id, pageName: p.name } as Found)));
  }, [pages, doc, source]);

  // schema checks of database pages (lazy: only when such a page is in view)
  useEffect(() => {
    let live = true;
    const todo = pages.filter((p) => p.dbml !== undefined && db[p.id]?.text !== p.dbml);
    if (!todo.length) return;
    void Promise.all(todo.map(async (p) => [p.id, { text: p.dbml!, checks: await dbChecks(p).catch(() => []) }] as const)).then((rows) => {
      if (live) setDb((prev) => ({ ...prev, ...Object.fromEntries(rows) }));
    });
    return () => { live = false; };
  }, [pages, db]);

  // what is on screen: re-checked after edits while this page stays the one checked
  const runScreen = () => {
    const checks = (A.env.renderer?.labelIssues() ?? []).map((i) => ({
      key: `${i.ids.length > 1 ? 'label-overlap' : 'text-overflow'}:${i.ids.join(':')}`, rule: (i.ids.length > 1 ? 'label-overlap' : 'text-overflow') as PageCheck['rule'],
      level: 'warning' as const, id: i.id, ids: i.ids, text: i.text, params: i.params, pageId: page.id, pageName: page.name
    }));
    setScreen({ pageId: page.id, checks });
  };
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!checkedAt || screen?.pageId !== page.id) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => requestAnimationFrame(runScreen), 500);
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, mode]);

  const validate = () => { runScreen(); setCheckedAt(Date.now()); setFlash((n) => n + 1); };

  const hidden = useMemo(() => new Map(doc.pages.map((p) => [p.id, new Set(p.checkIgnore ?? [])])), [doc.pages]);
  const all: Found[] = useMemo(() => {
    const dbFound = pages.flatMap((p) => (p.dbml !== undefined && db[p.id]?.text === p.dbml ? db[p.id].checks : []));
    const shown = screen && pages.some((p) => p.id === screen.pageId) ? screen.checks : [];
    return [...model, ...dbFound, ...shown].sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]);
  }, [model, db, screen, pages]);
  const isHidden = (c: Found) => hidden.get(c.pageId)?.has(c.key) ?? false;
  const visible = all.filter((c) => showHidden || !isHidden(c));
  const hiddenCount = all.length - all.filter((c) => !isHidden(c)).length;
  const count = (level: CheckLevel) => all.filter((c) => c.level === level && !isHidden(c)).length;
  const counts = { error: count('error'), warning: count('warning'), info: count('info') };
  const total = counts.error + counts.warning + counts.info;

  const show = (c: Found) => {
    const editor = st();
    if (editor.pageId !== c.pageId) editor.setPage(c.pageId);
    const ids = c.ids.length ? c.ids : [c.id];
    const target = doc.pages.find((p) => p.id === c.pageId);
    const known = ids.filter((id) => target?.nodes.some((n) => n.id === id) || target?.edges.some((e) => e.id === id));
    if (!known.length) { if (c.rule === 'dbml') editor.set({ dbmlOpen: true }); return; }
    editor.select(known);
    requestAnimationFrame(() => {
      const nodes = known.filter((id) => target?.nodes.some((n) => n.id === id));
      if (nodes.length) A.zoomSelection();
      else { const point = A.env.renderer?.midpointOf(known[0]); if (point) A.env.renderer?.focus(point); }
    });
  };
  const hover = (c?: Found) => {
    if (!c) { if (st().hover) st().set({ hover: undefined }); return; }
    if (c.pageId === st().pageId && c.ids[0]) st().set({ hover: c.ids.find((id) => currentPage(st()).nodes.some((n) => n.id === id)) });
  };
  const fix = async (c: Found) => {
    const p = doc.pages.find((x) => x.id === c.pageId);
    if (!p) return;
    if (c.fix === 'drop-edge') st().run(deleteItems(p.id, [c.id]));
    else if (c.fix === 'move-inside') {
      const n = p.nodes.find((x) => x.id === c.id), parent = n?.parentId ? p.nodes.find((x) => x.id === n.parentId) : undefined;
      const to = n && parent ? insideParent(n, parent) : undefined;
      if (n && to) st().run(moveNodes(p.id, [n.id], to.x - n.transform.x, to.y - n.transform.y));
    } else if (c.lint?.fix) {
      const D = await import('../state/dbml');
      D.editDbmlText(p.id, c.lint.fix.edits(), c.lint.fix.label);
    }
  };
  const toggleHide = (c: Found) => {
    const p = doc.pages.find((x) => x.id === c.pageId);
    if (!p) return;
    const keys = new Set(p.checkIgnore ?? []);
    if (keys.has(c.key)) keys.delete(c.key); else keys.add(c.key);
    st().run(setPageProps(p.id, { checkIgnore: [...keys] }));
  };
  const fixLabel = (c: Found) => c.fix === 'drop-edge' ? t('Delete the extra one') : c.fix === 'move-inside' ? t('Move it inside') : c.lint?.fix ? t(c.lint.fix.text.template, Object.fromEntries(Object.entries(c.lint.fix.text.params).map(([k, v]) => [k, String(v)]))) : undefined;

  const time = checkedAt ? new Date(checkedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '';
  const summary = total
    ? t('{e} error(s) · {w} warning(s) · {i} suggestion(s)', { e: counts.error, w: counts.warning, i: counts.info })
    : t('No issues found.');

  return <Section title={t('Page checks')}>
    <div className="checks-head">
      <button type="button" className="btn primary" onClick={validate}><Icon name="check" size={14} /> {checkedAt ? t('Check again') : t('Validate diagram')}</button>
      {doc.pages.length > 1 && <Seg small value={allPages ? 'all' : 'page'} onChange={(v) => setAllPages(v === 'all')} options={[['page', t('This page')], ['all', t('All pages')]]} />}
    </div>
    <p key={flash} className={`checks-status${flash ? ' flash' : ''}${total ? '' : ' ok'}`} aria-live="polite">
      {!total && <Icon name="check" size={14} />}<span>{summary}</span>
      {checkedAt ? <span className="muted when">{t('checked at {time}', { time })}</span> : null}
    </p>
    {!checkedAt && <p className="muted small">{t('Connections, overlaps, frames, flow branches, data bindings and the timeline are checked as you edit. Validate also checks the text on screen (does it fit, do labels overlap).')}</p>}
    {(['error', 'warning', 'info'] as const).map((level) => {
      const items = visible.filter((c) => c.level === level);
      if (!items.length) return null;
      return <div key={level} className={`checks-group ${level}`}>
        <h4>{t(LEVEL_TITLE[level])} <span className="muted">{items.length}</span></h4>
        {items.slice(0, 200).map((c) => {
          const off = isHidden(c);
          const label = fixLabel(c);
          return <div key={c.pageId + c.key} className={`check-item${off ? ' off' : ''}`} onMouseEnter={() => hover(c)} onMouseLeave={() => hover()}>
            <i aria-hidden="true" className={`lvl ${level}`}>{level === 'error' ? '×' : level === 'warning' ? '!' : 'i'}</i>
            <div className="check-body">
              {allPages && <b>{c.pageName}</b>}
              <div>{say(c)}</div>
              <div className="acts">
                <button type="button" className="btn xs" onClick={() => show(c)}>{t('Go to')}</button>
                {label && !readOnly && <button type="button" className="btn xs" onClick={() => { void fix(c); }}>{label}</button>}
                {HIDEABLE.has(c.rule) && !readOnly && <button type="button" className="btn xs quiet" title={off ? t('Show this finding again') : t('Hide this finding on this page (it stays hidden for everyone)')} onClick={() => toggleHide(c)}>{off ? t('Unhide') : t('Hide')}</button>}
              </div>
            </div>
          </div>;
        })}
        {items.length > 200 && <p className="muted small">{t('+{n} more — fix these first', { n: items.length - 200 })}</p>}
      </div>;
    })}
    {hiddenCount > 0 && <button type="button" className="btn xs quiet" onClick={() => setShowHidden(!showHidden)}>{showHidden ? t('Hide the hidden findings') : t('Show {n} hidden finding(s)', { n: hiddenCount })}</button>}
  </Section>;
}
