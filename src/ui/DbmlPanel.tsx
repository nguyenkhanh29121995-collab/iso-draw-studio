/**
 * The DBML code beside the canvas (dbdiagram.io style). Typing redraws the diagram a moment later;
 * edits made on the canvas come back into the text (core/dbml/patch.ts). Mistakes are marked in the
 * gutter and listed below; the diagram keeps its last good state until the code parses again.
 * Selecting a table on the canvas shows its code; the caret in a table's code highlights the table.
 * Editor help: suggestions while typing (Ctrl+Space), Ctrl/⌘+click or F12 to a definition, F2 to
 * rename everywhere, Shift+Alt+F to format, Ctrl+/ to comment lines. Views, table display, docs and
 * migration scripts are in the bar above the code.
 */
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react';
import { t } from '../i18n';
import { moveCaret } from '../collab/textmerge';
import { parseDbml, tableKey, type DbmlAst, type Diag } from '../core/dbml/parse';
import { DIALECTS, type Dialect } from '../core/dbml/sql';
import { dbKind, NOSQL_TARGETS, type NoSqlTarget } from '../core/dbml/nosql';
import { acceptCompletion, completeAt, type CompletionResult } from '../core/dbml/complete';
import { DbmlHighlighter } from './dbmlHighlight';
import { lintDbml, type LintIssue } from '../core/dbml/lint';
import { parseFocus } from '../core/dbml/reconcile';
import { refAtCaret } from '../core/dbml/patch';
import { sqlToDbml } from '../core/dbml/sql-import';
import { CompareBanner, LintDrawer, TableFinder } from './DbmlPanelParts';
import { formatDbml, toggleComment } from '../core/dbml/format';
import { applyEdits, definitionOf, renameSymbol, symbolAt, type Symbol as DbSymbol } from '../core/dbml/refactor';
import * as D from '../state/dbml';
import { feature } from '../state/config';
import { ArrangeMenu } from './DbArrange';
import { currentPage, useEditor } from '../state/store';
import { Icon } from './Icon';
import { Select } from './Select';

const st = () => useEditor.getState();
const W_KEY = 'isodraw.dbmlWidth';
const readWidth = () => { try { return Math.max(280, Math.min(900, Number(localStorage.getItem(W_KEY)) || 430)); } catch { return 430; } };

/* ---------------------------------------------------------------- messages */
/** Parser messages are English templates; quoted names are kept as they are and the rest is translated. */
function say(message: string): string {
  const vals: string[] = [];
  const key = message.replace(/"([^"]*)"/g, (_, v: string) => { vals.push(v); return `"{${vals.length - 1}}"`; });
  return vals.reduce((out, v, i) => out.replaceAll(`{${i}}`, v), t(key));
}
/** lines drawn above and below the ones on screen */
const OVERSCAN = 60;

const KIND_MARK: Record<string, string> = { keyword: 'K', snippet: '{}', type: 'T', enum: 'E', table: '▦', column: 'c', setting: '[]', value: '=', group: 'G', note: 'N', schema: 'S', op: '→' };

/* ---------------------------------------------------------------- the panel */
/** The text a paste put in (`before` → `after`), when it is SQL DDL rather than DBML: its range in
 *  `after` and the DBML for it. */
function pastedSql(before: string, after: string): { start: number; end: number; dbml: string; tables: number } | undefined {
  let a = 0;
  const max = Math.min(before.length, after.length);
  while (a < max && before[a] === after[a]) a++;
  let b = 0;
  while (b < max - a && before[before.length - 1 - b] === after[after.length - 1 - b]) b++;
  const piece = after.slice(a, after.length - b);
  if (!/\bcreate\s+(?:or\s+replace\s+)?(?:global\s+temporary\s+)?table\b/i.test(piece) || !parseDbml(piece).errors.length) return undefined;
  try {
    const dbml = sqlToDbml(piece);
    const tables = parseDbml(dbml).tables.length;
    return tables ? { start: a, end: after.length - b, dbml, tables } : undefined;
  } catch { return undefined; }
}

export function DbmlPanel() {
  const pageId = useEditor((s) => s.pageId);
  const code = useEditor((s) => currentPage(s).dbml ?? '');
  const readOnly = useEditor((s) => s.readOnly);
  const selection = useEditor((s) => s.selection);
  const [text, setText] = useState(code);
  const [arrangeAt, setArrangeAt] = useState<DOMRect | null>(null);
  const [width, setWidth] = useState(readWidth);
  const area = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const sent = useRef(code);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const caret = useRef<[number, number] | null>(null);
  const [focusRange, setFocusRange] = useState<{ from: number; to: number } | null>(null);
  const [complete, setComplete] = useState<(CompletionResult & { at: number; active: number }) | null>(null);
  const [ask, setAsk] = useState<{ label: string; value: string; at?: number; run: (v: string) => void } | null>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const good = useRef<DbmlAst | null>(null);
  const page = useEditor(currentPage);
  const view = page.dbmlView, display = page.dbmlDisplay ?? 'all';
  const [lintOpen, setLintOpen] = useState(() => { try { return localStorage.getItem('isodraw.dbmlLint') === '1'; } catch { return false; } });
  const [showInfo, setShowInfo] = useState(true);
  const openLint = (v: boolean) => { setLintOpen(v); try { localStorage.setItem('isodraw.dbmlLint', v ? '1' : '0'); } catch { /* storage unavailable */ } };

  // the page's code changed elsewhere (canvas edit, undo, a collaborator): show it, caret kept
  useLayoutEffect(() => {
    if (code === sent.current) return;
    clearTimeout(timer.current); // an external revision supersedes queued local text
    const el = area.current, before = text;
    sent.current = code;
    const focused = !!el && document.activeElement === el;
    const sel = focused && el ? [el.selectionStart, el.selectionEnd] as [number, number] : null;
    setText(code);
    if (sel) caret.current = [moveCaret(before, code, sel[0]), moveCaret(before, code, sel[1])];
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps
  // the textarea is not a controlled one: React would also rewrite its 400 KB default value on every
  // keystroke. Typing changes the element itself; code put in from elsewhere is written into it here.
  useLayoutEffect(() => {
    const el = area.current; if (!el) return;
    const cur = el.value;
    if (cur !== text) {
      // only the part that changed is replaced: no relayout of the whole text, scroll position kept
      const n = Math.min(cur.length, text.length);
      let p = 0; while (p < n && cur.charCodeAt(p) === text.charCodeAt(p)) p++;
      let q = 0; while (q < n - p && cur.charCodeAt(cur.length - 1 - q) === text.charCodeAt(text.length - 1 - q)) q++;
      el.setRangeText(text.slice(p, text.length - q), p, cur.length - q, 'preserve');
    }
    if (caret.current) { el.setSelectionRange(caret.current[0], caret.current[1]); caret.current = null; }
  }, [text]);
  // another page: its own code, nothing pending
  useEffect(() => { clearTimeout(timer.current); sent.current = code; setText(code); }, [pageId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => clearTimeout(timer.current), []);

  // a big schema is parsed when typing pauses, not on every keystroke
  const [later, setLater] = useState(text);
  useEffect(() => { if (text.length < 50_000) return; const h = setTimeout(() => setLater(text), 250); return () => clearTimeout(h); }, [text]);
  const parsed = useDeferredValue(text.length < 50_000 ? text : later);
  const ast = useMemo(() => parseDbml(parsed), [parsed]);
  if (!ast.errors.length) good.current = ast; // suggestions use the last code that parsed
  const problems: (Diag & { level: 'error' | 'warning' })[] = useMemo(() => [...ast.errors.map((d) => ({ ...d, message: say(d.message), level: 'error' as const })), ...ast.warnings.map((d) => ({ ...d, message: say(d.message), level: 'warning' as const }))], [ast]);
  // colours: only the lines on screen (and a margin) are drawn, recoloured from the edit on
  const hl = useRef(new DbmlHighlighter());
  const [win, setWin] = useState({ a: 0, b: 120 });
  hl.current.update(text);
  const lineCount = hl.current.lineCount;
  const shown = hl.current.lines(win.a, win.b);
  const lineHeight = () => (area.current ? parseFloat(getComputedStyle(area.current).lineHeight) || 19 : 19);
  /** the drawn window follows the scroll position */
  const follow = () => {
    const el = area.current; if (!el) return;
    const lh = lineHeight(), first = Math.floor(Math.max(0, el.scrollTop - 8) / lh), count = Math.ceil(el.clientHeight / lh) + 1;
    if (first < win.a + 8 && win.a > 0 || first + count > win.b - 8) setWin({ a: Math.max(0, first - OVERSCAN), b: first + count + OVERSCAN });
  };
  // schema checks on the code that parsed (fixes wait until it is the code on screen)
  const issues = useMemo(() => (ast.errors.length ? [] : lintDbml(parsed, ast)), [ast, parsed]);
  const lintWarnings = issues.filter((i) => i.level === 'warning').length;
  const marks = useMemo(() => { const m = new Map<number, (typeof problems)[number]>(); for (const p of problems) if (!m.has(p.line) || p.level === 'error') m.set(p.line, p); return m; }, [problems]);

  // The Inspector reads the selected edge directly from the document store. Select
  // the precise Ref being edited, but only after that text has actually reconciled.
  const selectRef = (applied: DbmlAst, value: string, onBlur = false) => {
    const el = area.current, state = st();
    if (!el || (!onBlur && document.activeElement !== el) || state.pageId !== pageId || el.value !== value || currentPage(state).dbml !== value) return;
    const edge = refAtCaret(currentPage(state), applied, el.selectionStart);
    if (!edge) return;
    if (state.selection.size !== 1 || !state.selection.has(edge.id)) state.select([edge.id]);
    if (state.inspectorTab !== 'style') state.set({ inspectorTab: 'style' });
  };
  const commit = (value: string, now = false, onBlur = false) => {
    clearTimeout(timer.current);
    const go = () => {
      if (st().pageId !== pageId) return;
      if (currentPage(st()).dbml === value) return;
      sent.current = value;
      const applied = D.applyDbml(pageId, value);
      selectRef(applied, value, onBlur);
    };
    // the diagram follows a pause in typing; a big schema waits a little longer
    if (now) go(); else timer.current = setTimeout(go, value.length > 150_000 ? 900 : value.length > 50_000 ? 600 : 350);
  };
  const change = (value: string) => { setText(value); commit(value); };
  // the arrange bar on the canvas asks for what is being typed to be applied first
  const latest = useRef(text); latest.current = text;
  useEffect(() => {
    const flush = () => { if (sent.current !== latest.current) commit(latest.current, true); };
    addEventListener('isodraw:dbml-flush', flush);
    return () => removeEventListener('isodraw:dbml-flush', flush);
  }, [pageId]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------------- suggestions */
  const suggest = (value: string, at: number, explicit = false) => {
    const r = completeAt(value, at, good.current ?? parseDbml(''), explicit);
    setComplete(r ? { ...r, at, active: 0 } : null);
  };
  const accept = (i = complete?.active ?? 0) => {
    if (!complete) return;
    const item = complete.items[i]; if (!item) return;
    const r = acceptCompletion(text, complete, item);
    caret.current = [r.caret, r.caret];
    setComplete(null);
    change(r.text);
    // after a table name in a Ref / Dep, the columns come next
    if (item.kind === 'table' && /^(ref|dep)\b|ref:|dep:/i.test(text.slice(text.lastIndexOf('\n', complete.from - 1) + 1, complete.from))) setTimeout(() => suggest(r.text, r.caret), 0);
  };
  /** pixel position of an offset in the code (monospace, no wrapping) */
  const caretXY = (at: number) => {
    const el = area.current; if (!el) return { x: 0, y: 0 };
    const before = text.slice(0, at), line = before.split('\n').length - 1, col = [...before.slice(before.lastIndexOf('\n') + 1)].reduce((n, ch) => n + (ch === '\t' ? 2 : 1), 0);
    const cw = (probe.current?.getBoundingClientRect().width ?? 75) / 10, lh = parseFloat(getComputedStyle(el).lineHeight) || 19;
    return { x: 12 + col * cw - el.scrollLeft, y: 8 + (line + 1) * lh - el.scrollTop };
  };

  /* ---------------- go to definition, rename, format, comments */
  const select = (from: number, to: number) => {
    const el = area.current; if (!el) return;
    el.focus(); el.setSelectionRange(from, to);
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 19, line = text.slice(0, from).split('\n').length;
    if ((line - 1) * lh < el.scrollTop || line * lh > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, (line - 4) * lh);
    sync();
  };
  const goToDefinition = (at: number) => {
    const sym = symbolAt(text, ast, at); if (!sym) return false;
    const def = definitionOf(sym);
    if (at >= def.start && at <= def.end && (sym.kind === 'table' || sym.kind === 'column')) {
      // already at the definition: show the table on the canvas
      const n = currentPage(st()).nodes.find((x) => x.dbml === 'table:' + tableKey(sym.table));
      if (n) { st().select([n.id]); void import('../state/actions').then((A) => A.zoomSelection()); }
      return true;
    }
    select(def.start, def.end);
    return true;
  };
  const rename = (at: number) => {
    if (readOnly) return;
    if (ast.errors.length) { st().notify(t('Fix the syntax errors before renaming')); return; }
    const sym: DbSymbol | undefined = symbolAt(text, ast, at);
    if (!sym) { st().notify(t('Put the caret on a table, column, enum or group name to rename it')); return; }
    const current = sym.kind === 'table' ? sym.table.name : sym.kind === 'column' ? sym.column : sym.kind === 'enum' ? sym.en.name : sym.group.name;
    const what = t(sym.kind === 'table' ? 'table' : sym.kind === 'column' ? 'column' : sym.kind === 'enum' ? 'enum' : 'TableGroup');
    setAsk({ label: t('Rename {what} “{name}” everywhere', { what, name: current }), value: current, at: sym.range.start, run: (v) => {
      const name = v.trim(); if (!name || name === current) return;
      const edits = renameSymbol(text, ast, sym, name);
      const next = applyEdits(text, edits);
      caret.current = [sym.range.start, sym.range.start];
      setText(next); commit(next, true);
      st().notify(t('Renamed in {n} place(s)', { n: edits.length }));
    } });
  };
  const format = () => {
    if (readOnly) return;
    if (ast.errors.length) { st().notify(t('Fix the syntax errors before formatting')); return; }
    const next = formatDbml(text);
    if (next === text) { st().notify(t('The code is already formatted')); return; }
    const el = area.current, at = el?.selectionStart ?? 0;
    caret.current = [moveCaret(text, next, at), moveCaret(text, next, at)];
    setText(next); commit(next, true);
  };
  const comment = (from: number, to: number) => {
    const r = toggleComment(text, from, to);
    caret.current = [r.from, r.to];
    change(r.text);
  };

  // a table selected on the canvas: its code is shown and marked
  useEffect(() => {
    if (selection.size !== 1) { setFocusRange(null); return; }
    const id = [...selection][0], n = currentPage(st()).nodes.find((x) => x.id === id);
    if (!n?.dbml) { setFocusRange(null); return; }
    const a = good.current && parsed === sent.current ? good.current : parseDbml(sent.current);
    const range = n.dbml.startsWith('table:') ? a.tables.find((x) => 'table:' + tableKey(x) === n.dbml)?.range
      : n.dbml.startsWith('group:') ? a.groups.find((x) => 'group:' + x.name === n.dbml)?.range
        : a.notes.find((x) => 'note:' + x.name === n.dbml)?.range;
    if (!range) { setFocusRange(null); return; }
    const from = sent.current.slice(0, range.start).split('\n').length, to = sent.current.slice(0, range.end).split('\n').length;
    setFocusRange({ from, to });
    const el = area.current;
    if (el && document.activeElement !== el) {
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 19;
      const top = (from - 1) * lh, bottom = to * lh;
      if (top < el.scrollTop || bottom > el.scrollTop + el.clientHeight) el.scrollTop = Math.max(0, top - lh * 2);
      sync();
    }
  }, [selection]); // eslint-disable-line react-hooks/exhaustive-deps

  // the caret inside a table's code: that table lights up (with its relationships) on the canvas
  const onCaret = () => {
    const el = area.current; if (!el || document.activeElement !== el) return;
    // When text is still pending (or the deferred AST is stale), commit will
    // select the Ref after parsing. Never resolve a changed operator against old code.
    if (parsed === el.value && currentPage(st()).dbml === el.value) selectRef(ast, el.value);
    const at = el.selectionStart, tbl = ast.tables.find((x) => at >= x.range.start && at <= x.range.end);
    const node = tbl ? currentPage(st()).nodes.find((n) => n.dbml === 'table:' + tableKey(tbl)) : undefined;
    if (st().hover !== node?.id) st().set({ hover: node?.id, hoverCol: undefined });
  };

  const sync = () => {
    const el = area.current; if (!el) return;
    if (layer.current) layer.current.style.transform = `translate(${-el.scrollLeft}px, ${-el.scrollTop}px)`;
    if (gutter.current) gutter.current.style.transform = `translateY(${-el.scrollTop}px)`;
  };
  useLayoutEffect(sync);

  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const { selectionStart: a, selectionEnd: b, value } = el;
    const put = (insert: string, from = a, to = b, caretAt = from + insert.length) => {
      e.preventDefault();
      const next = value.slice(0, from) + insert + value.slice(to);
      caret.current = [caretAt, caretAt];
      change(next);
    };
    if (complete) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = complete.items.length; setComplete({ ...complete, active: (complete.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n }); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setComplete(null); return; }
    }
    if (e.key === ' ' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); suggest(value, a, true); return; }
    if (e.key === 'F12') { e.preventDefault(); goToDefinition(a); return; }
    if (e.key === 'F2') { e.preventDefault(); rename(a); return; }
    if ((e.key === 'f' || e.key === 'F') && e.shiftKey && e.altKey) { e.preventDefault(); format(); return; }
    if (e.key === '/' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!readOnly) comment(a, b); return; }
    if (e.key === 'Tab' && !e.shiftKey) { put('  '); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const ls = value.lastIndexOf('\n', a - 1) + 1, indent = /^[ \t]*/.exec(value.slice(ls))![0];
      const opens = /[{[]\s*$/.test(value.slice(ls, a));
      if (opens && value[b] === '}') { put(`\n${indent}  \n${indent}`, a, b, a + indent.length + 3); return; }
      put('\n' + indent + (opens ? '  ' : '')); return;
    }
    if (e.key === '}' ) {
      const ls = value.lastIndexOf('\n', a - 1) + 1;
      if (a === b && /^[ \t]+$/.test(value.slice(ls, a))) put('}', Math.max(ls, a - 2), a); // close a block at its indentation
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { if (!e.defaultPrevented) { e.preventDefault(); if (!readOnly) { commit(value, true); window.dispatchEvent(new Event('isodraw:save')); } } }
  };

  const lintJump = (i: LintIssue) => { select(i.start, i.end); const n = ast.tables.find((tb) => i.start >= tb.range.start && i.start <= tb.range.end); const node = n ? currentPage(st()).nodes.find((x) => x.dbml === 'table:' + tableKey(n)) : undefined; if (node) st().set({ hover: node.id, hoverCol: undefined }); };
  const lintFix = (i: LintIssue) => { if (!i.fix || readOnly || parsed !== text) return; const next = applyEdits(text, i.fix.edits()); setText(next); commit(next, true); };
  /** a table found by name: selected on the canvas, its code shown */
  const findTable = (key: string) => {
    const n = currentPage(st()).nodes.find((x) => x.dbml === 'table:' + key);
    if (!n) return;
    if (n.hidden && view !== undefined) D.setDbView(pageId, undefined);
    st().select([n.id]);
    void import('../state/actions').then((A) => A.zoomSelection());
  };
  const selectedTable = (() => { if (selection.size !== 1) return undefined; const id = [...selection][0]; const n = page.nodes.find((x) => x.id === id); return n?.dbml?.startsWith('table:') ? n : undefined; })();
  const focus = parseFocus(view);
  const jump = (d: Diag) => { const el = area.current; if (!el) return; el.focus(); el.setSelectionRange(d.start, Math.max(d.start, d.end)); const lh = parseFloat(getComputedStyle(el).lineHeight) || 19; el.scrollTop = Math.max(0, (d.line - 4) * lh); sync(); };

  const drag = useRef<{ x: number; w: number } | null>(null);
  const resize = {
    onPointerDown: (e: RPointerEvent<HTMLDivElement>) => { drag.current = { x: e.clientX, w: width }; e.currentTarget.setPointerCapture(e.pointerId); },
    onPointerMove: (e: RPointerEvent<HTMLDivElement>) => { if (drag.current) setWidth(Math.max(280, Math.min(900, drag.current.w + e.clientX - drag.current.x))); },
    onPointerUp: () => { drag.current = null; try { localStorage.setItem(W_KEY, String(width)); } catch { /* storage unavailable */ } }
  };

  const tables = ast.tables.length, refs = ast.refs.length, deps = ast.deps.reduce((n, d) => n + d.edges.length, 0);
  const errors = problems.filter((p) => p.level === 'error');
  // a NoSQL model lists its own database's formats first
  const kind = dbKind(ast);
  const KIND_OF: Record<NoSqlTarget, string> = { mongodb: 'mongodb', mongoose: 'mongodb', jsonschema: 'mongodb', cql: 'cassandra', 'dynamodb-cfn': 'dynamodb', 'dynamodb-cli': 'dynamodb', elasticsearch: 'elasticsearch' };
  const nosqlOptions = [...NOSQL_TARGETS].sort((a, b) => Number(KIND_OF[b[0]] === kind) - Number(KIND_OF[a[0]] === kind)).map(([d, name]) => <option key={d} value={'nosql:' + d}>{name}</option>);
  const sqlOptions = DIALECTS.map(([d, name]) => <option key={d} value={d}>{t('SQL — {db}', { db: name })}</option>);
  return (
    <section className="dbml-panel" style={{ width }} aria-label={t('DBML code')}>
      <header className="dbml-head">
        <b><Icon name="database" size={15} /> DBML</b>
        <span className="grow" />
        <button type="button" data-arr-trigger="" className={'ib' + (arrangeAt ? ' on' : '')} title={t('Auto-arrange') + ' — ' + t('pick an algorithm (1–4)')} aria-label={t('Auto-arrange')} aria-haspopup="menu" aria-expanded={!!arrangeAt} disabled={readOnly || !!errors.length}
          onClick={(e) => setArrangeAt(arrangeAt ? null : e.currentTarget.getBoundingClientRect())}><Icon name="layout" size={15} /></button>
        {arrangeAt && <ArrangeMenu anchor={arrangeAt} place="down" onClose={() => setArrangeAt(null)} onPick={(k) => { commit(text, true); D.arrangeDbPage(pageId, k); }} />}
        <Select className="dbml-export" aria-label={t('Export')} value="" onChange={(e) => {
          const v = e.target.value;
          if (v === 'dbml') void D.downloadDbml();
          else if (v === 'copy') void navigator.clipboard?.writeText(text).then(() => st().notify(t('DBML copied')), () => undefined);
          else if (v === 'docs-html') void D.downloadDocs('html');
          else if (v === 'docs-md') void D.downloadDocs('md');
          else if (v === 'migration') st().set({ dialog: 'dbMigration' });
          else if (v.startsWith('nosql:')) void D.downloadNoSql(v.slice(6) as NoSqlTarget);
          else if (v.startsWith('code:')) void D.downloadCode(v.slice(5) as D.CodeTarget, { pkg: `com.example.${(ast.project?.name ?? 'app').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'app'}.entity`, lombok: true });
          else if (v) void D.downloadSql(v as Dialect);
        }}>
          <option value="" disabled>{t('Export')}</option>
          <option value="dbml">{t('DBML file (.dbml)')}</option>
          <option value="copy">{t('Copy DBML')}</option>
          {kind === 'sql' ? sqlOptions : nosqlOptions}
          {kind === 'sql' ? nosqlOptions : sqlOptions}
          <option value="migration">{t('Migration script…')}</option>
          {kind === 'sql' && <>
            <option value="code:jpa">{t('Code — JPA entities (Spring Boot, .zip)')}</option>
            <option value="code:laravel">{t('Code — Laravel migration')}</option>
            <option value="code:eloquent">{t('Code — Eloquent models (.zip)')}</option>
            <option value="code:liquibase">{t('Code — Liquibase changelog')}</option>
          </>}
          <option value="docs-html">{t('Documentation (HTML)')}</option>
          <option value="docs-md">{t('Documentation (Markdown)')}</option>
        </Select>
        <Select className="dbml-tools" aria-label={t('Tools')} value="" onChange={(e) => {
          const v = e.target.value;
          if (v === 'lint') openLint(!lintOpen);
          else if (v.startsWith('related') && selectedTable) D.focusDbTable(pageId, selectedTable.id, Number(v.slice(7)) || 1);
          else if (v === 'compare') st().set({ dialog: 'dbMigration' });
          else if (v === 'query') st().set({ dialog: 'dbQuery' });
          else if (v === 'sample') st().set({ dialog: 'dbSample' });
          else if (v === 'catalog') st().set({ dialog: 'dbCatalog' });
          else if (v === 'ai') st().set({ dialog: 'dbAi' });
          else if (v === 'git') st().set({ dialog: 'dbGit' });
        }}>
          <option value="" disabled>{t('Tools')}</option>
          <option value="lint">{lintOpen ? t('Hide the schema check') : t('Schema check')}</option>
          <option value="related1" disabled={!selectedTable}>{t('Related tables of the selected one (1 step)')}</option>
          <option value="related2" disabled={!selectedTable}>{t('Related tables of the selected one (2 steps)')}</option>
          <option value="compare">{t('Compare and colour changes…')}</option>
          <option value="query">{t('SELECT query for tables…')}</option>
          <option value="sample">{t('Sample data…')}</option>
          <option value="catalog">{t('Read a running database…')}</option>
          {feature('schemaAssistant') && <option value="ai">{t('AI assistant…')}</option>}
          {feature('gitSync') && <option value="git">{t('Sync with Git…')}</option>}
        </Select>
        <a className="ib" href="https://dbml.dbdiagram.io/docs" target="_blank" rel="noopener noreferrer" title={t('DBML syntax')} aria-label={t('DBML syntax')}><Icon name="help" size={15} /></a>
        <button type="button" className="ib" title={t('Hide the code')} aria-label={t('Hide the code')} onClick={() => st().set({ dbmlOpen: false })}><Icon name="close" size={15} /></button>
      </header>
      <div className="dbml-bar">
        <Select className="dbml-view" aria-label={t('Diagram view')} value={view ?? ''} disabled={readOnly || !!errors.length} onChange={(e) => {
          const v = e.target.value;
          if (v === '+') setAsk({ label: t('Name of the new view (with the selected tables, or the ones shown)'), value: 'view', run: (name) => D.addDbView(pageId, name) });
          else D.setDbView(pageId, v || undefined);
        }}>
          <option value="">{t('All tables')}</option>
          {ast.views.map((v) => <option key={v.name} value={v.name}>{t('View: {name}', { name: v.name })}</option>)}
          {focus && <option value={view}>{t('Related to {table} ({n} step(s))', { table: focus.table.replace(/^public\./, ''), n: focus.depth })}</option>}
          {view !== undefined && !focus && !ast.views.some((v) => v.name === view) && <option value={view}>{t('View: {name}', { name: view })} ({t('missing')})</option>}
          <option value="+">{t('+ New view from the selection…')}</option>
        </Select>
        <Select className="dbml-display" aria-label={t('Table rows')} value={display} disabled={readOnly} onChange={(e) => D.setDbDisplay(pageId, e.target.value as 'all' | 'keys' | 'names')}>
          <option value="all">{t('All columns')}</option>
          <option value="keys">{t('Key columns only')}</option>
          <option value="names">{t('Table names only')}</option>
        </Select>
        <button type="button" className="ib" title={t('Format code (Shift+Alt+F)')} aria-label={t('Format code')} disabled={readOnly || !!errors.length} onClick={format}><Icon name="alignLeft" size={15} /></button>
        <button type="button" className="ib" title={t('Rename (F2)')} aria-label={t('Rename')} disabled={readOnly || !!errors.length} onClick={() => rename(area.current?.selectionStart ?? 0)}><Icon name="tag" size={15} /></button>
      </div>
      <div className="dbml-row">
        <TableFinder ast={ast} onPick={findTable} />
        {selectedTable && !readOnly && <button type="button" className="btn xs" title={t('Show only this table and the tables related to it')} onClick={() => D.focusDbTable(pageId, selectedTable.id, focus && focus.table === selectedTable.dbml!.slice(6) ? focus.depth + 1 : 1)}><Icon name="target" size={13} /> {t('Related')}</button>}
        {focus && <button type="button" className="btn xs" onClick={() => D.setDbView(pageId, undefined)}>{t('All tables')}</button>}
      </div>
      <CompareBanner />
      <div className="dbml-editor">
        <div className="dbml-gutter" aria-hidden="true"><div ref={gutter}>
          <div style={{ height: `calc(${win.a} * var(--dbml-lh))` }} />
          {Array.from({ length: Math.max(0, Math.min(win.b, lineCount) - win.a) }, (_, k) => { const i = win.a + k; return <div key={i} title={marks.get(i + 1)?.message} className={(marks.get(i + 1) ? 'dbml-' + marks.get(i + 1)!.level : '') + (focusRange && i + 1 >= focusRange.from && i + 1 <= focusRange.to ? ' dbml-focus' : '')}>{i + 1}</div>; })}
          <div style={{ height: `calc(${Math.max(0, lineCount - win.b)} * var(--dbml-lh))` }} />
        </div></div>
        <div className="dbml-code">
          <div className="dbml-layer" ref={layer} aria-hidden="true">
            {focusRange && <div className="dbml-band" style={{ top: `calc(${focusRange.from - 1} * var(--dbml-lh) + 8px)`, height: `calc(${focusRange.to - focusRange.from + 1} * var(--dbml-lh))` }} />}
            <pre style={{ paddingTop: `calc(${win.a} * var(--dbml-lh) + 8px)` }} dangerouslySetInnerHTML={{ __html: shown.map((line, i) => marks.get(win.a + i + 1)?.level === 'error' ? '<span class="dbml-line-error">' + line + '</span>' : line).join('\n') + '\n' }} />
          </div>
          <textarea ref={area} defaultValue={text} spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off" wrap="off"
            readOnly={readOnly} aria-label={t('DBML code')} aria-autocomplete="list" aria-expanded={!!complete}
            onChange={(e) => {
              let value = e.target.value, at = e.target.selectionStart;
              const how = (e.nativeEvent as InputEvent).inputType;
              if (how === 'insertFromPaste' || how === 'insertFromDrop') {
                // SQL DDL pasted into the DBML code: turned into DBML (the rest of the code stays)
                const sql = pastedSql(text, value);
                if (sql) {
                  e.target.setRangeText(sql.dbml, sql.start, sql.end, 'end');
                  value = e.target.value; at = e.target.selectionStart;
                  st().notify(t('The pasted SQL was turned into DBML ({n} table(s))', { n: sql.tables }));
                }
                // a paste is finished input: draw it now, no suggestion list
                setText(value); commit(value, true); setComplete(null);
                return;
              }
              change(value);
              const typed = value.length > text.length ? value.slice(at - 1, at) : '';
              if (typed && /[\p{L}\p{N}_.[]/u.test(typed)) suggest(value, at);
              else if (typed === ' ') suggest(value, at); // a column's type, an operator, a setting's value…
              else if (complete && value.length < text.length) suggest(value, at); else if (complete) setComplete(null);
            }}
            onScroll={() => { sync(); follow(); if (complete) setComplete(null); }} onKeyDown={key}
            onMouseDown={(e: RMouseEvent<HTMLTextAreaElement>) => { if (complete) setComplete(null); if (e.ctrlKey || e.metaKey) e.currentTarget.dataset.jump = '1'; }}
            onMouseUp={(e: RMouseEvent<HTMLTextAreaElement>) => { const el = e.currentTarget; if (el.dataset.jump) { delete el.dataset.jump; if (el.selectionStart === el.selectionEnd) goToDefinition(el.selectionStart); } }}
            onSelect={onCaret} onClick={onCaret} onFocus={onCaret} onBlur={() => { commit(area.current?.value ?? text, true, true); setTimeout(() => setComplete(null), 120); if (st().hover) st().set({ hover: undefined }); }} />
          <span ref={probe} className="dbml-probe" aria-hidden="true">MMMMMMMMMM</span>
          {complete && (() => {
            const p = caretXY(complete.from), h = Math.min(236, complete.items.length * 24 + 10);
            const room = (area.current?.clientHeight ?? 400) - p.y, lh = area.current ? parseFloat(getComputedStyle(area.current).lineHeight) || 19 : 19;
            // no room under the caret line: above it
            const top = room < h + 6 && p.y - lh > h ? p.y - lh - h - 2 : p.y + 2;
            return (
            <ul className="dbml-complete" role="listbox" aria-label={t('Suggestions')} style={{ left: Math.max(4, Math.min(p.x, width - 290)), top }}>
              {complete.items.map((c, i) => <li key={c.kind + c.label} role="option" aria-selected={i === complete.active} className={i === complete.active ? 'on' : ''}
                onMouseDown={(e) => { e.preventDefault(); accept(i); }} onMouseEnter={() => setComplete({ ...complete, active: i })}>
                <i className={'ck-' + c.kind}>{KIND_MARK[c.kind]}</i><span>{c.label}</span>{c.detail && <em>{c.kind === 'op' || c.kind === 'setting' ? t(c.detail) : c.detail}</em>}
              </li>)}
            </ul>); })()}
          {ask && (() => {
            const p = ask.at !== undefined ? caretXY(ask.at) : { x: 12, y: 8 };
            const below = (area.current?.clientHeight ?? 400) - p.y > 80;
            return (
            <form className="dbml-ask" style={{ left: Math.max(4, Math.min(p.x, width - 300)), top: below ? p.y + 2 : Math.max(4, p.y - 100) }} onSubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('v') as HTMLInputElement).value; const run = ask.run; setAsk(null); run(v); area.current?.focus(); }}>
              <label>{ask.label}<input name="v" defaultValue={ask.value} autoFocus onFocus={(e) => e.currentTarget.select()} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setAsk(null); area.current?.focus(); } }} /></label>
              <button type="submit" className="btn sm primary">{t('OK')}</button>
            </form>); })()}
        </div>
      </div>
      {lintOpen && <LintDrawer issues={issues} stale={parsed !== text} readOnly={readOnly} showInfo={showInfo} setShowInfo={setShowInfo} onJump={lintJump} onFix={lintFix} onClose={() => openLint(false)} />}
      <footer className="dbml-foot" role="status">
        {!errors.length && <button type="button" className={'dbml-lint-btn' + (lintWarnings ? ' warn' : '')} aria-pressed={lintOpen} title={t('Schema check')} onClick={() => openLint(!lintOpen)}>
          {lintWarnings ? <>⚠ {lintWarnings}</> : <Icon name="check" size={12} />}{issues.length - lintWarnings ? <span className="muted"> · ⓘ {issues.length - lintWarnings}</span> : null}
        </button>}
        {problems.length
          ? <ul>{problems.slice(0, 4).map((p, i) => <li key={i} className={'dbml-' + p.level}><button type="button" onClick={() => jump(p)}>{t('Line {n}', { n: p.line })}: {p.message}</button></li>)}{problems.length > 4 && <li className="muted">+{problems.length - 4}</li>}</ul>
          : <span className="muted"><Icon name="check" size={13} /> {t('{t} tables · {r} relationships', { t: tables, r: refs })}{deps ? ' · ' + t('{n} lineage steps', { n: deps }) : ''}{focus ? ' · ' + t('Related to {table} ({n} step(s))', { table: focus.table.replace(/^public\./, ''), n: focus.depth }) : view ? ' · ' + t('View: {name}', { name: view }) : ''}</span>}
      </footer>
      <div className="dbml-resize" role="separator" aria-orientation="vertical" aria-label={t('Resize')} {...resize} />
    </section>
  );
}
