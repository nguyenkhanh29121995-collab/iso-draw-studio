/**
 * Editing a table on the canvas: a double-click on its heading renames the table, on a row edits
 * that column ("name type"), right over the cell in 2D and 3D. Tab / Shift+Tab move between rows
 * (Tab on the last row adds a column), Enter saves, Esc cancels. On a database page the change goes
 * back into the code like any other canvas edit (core/dbml/patch.ts).
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { t } from '../i18n';
import { updateNodes } from '../core/ops';
import { shownColumns, tableRowsHeight, tableCapacity } from '../core/tableLayout';
import type { DiagramNode, Id, TableColumn } from '../core/types';
import { editColumn, leafOf, parentOf, quoteLeaf } from '../core/tableEdit';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';

const st = () => useEditor.getState();

const freshName = (columns: TableColumn[], prefix: string) => {
  for (let i = 1; ; i++) { const n = `${prefix}column_${i}`; if (!columns.some((c) => c.name === n)) return n; }
};

export function TableCellEditor({ id }: { id: Id }) {
  const node = useEditor((s) => currentPage(s).nodes.find((n) => n.id === id)) as DiagramNode;
  const editing = useEditor((s) => s.editingColumn);
  const column = editing?.id === node.id && node.columns?.some((c) => c.name === editing.column) ? editing.column : undefined;
  const col = column ? node.columns!.find((c) => c.name === column)! : undefined;
  const initial = col ? `${quoteLeaf(leafOf(col.name))} ${col.type}`.trim() : node.text.title;
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  /** a column just added with Tab: its whole text is typed over */
  const added = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    done.current = false;
    el.value = initial; el.focus();
    // a column: select the name, the type stays as it is unless typed over
    if (col && added.current !== col.name) el.setSelectionRange(0, quoteLeaf(leafOf(col.name)).length); else el.select();
  }, [node.id, column]); // eslint-disable-line react-hooks/exhaustive-deps

  // follow the cell on screen (camera moves, zoom, 3D)
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const r = A.env.renderer, el = wrap.current; if (!r || !el) return;
    if (column) r.revealTableColumn(node.id, column);
    return r.onFrame(() => {
      const label = r.labelElement(node.id);
      const cell = label && (column ? label.querySelector<HTMLElement>(`.col[data-col="${CSS.escape(column)}"]`) : label.querySelector<HTMLElement>('.table-heading'));
      const base = (el.offsetParent as HTMLElement | null)?.getBoundingClientRect();
      if (!cell || !base) return;
      const box = cell.getBoundingClientRect();
      el.style.width = Math.max(200, Math.min(420, box.width + 16)) + 'px';
      el.style.transform = `translate(${box.left + box.width / 2 - base.left}px, ${box.top + box.height / 2 - base.top}px) translate(-50%, calc(18px - 100%))`;
    });
  }, [node.id, column]);

  /** save; then optionally go to another row ('next' past the last row adds a column) */
  const commit = (ok: boolean, go?: 'next' | 'prev') => {
    if (done.current) return;
    done.current = true;
    const s = st(), pid = s.pageId;
    const value = ref.current?.value ?? '';
    const rows = shownColumns(node).map((c) => c.name);
    const at = column ? rows.indexOf(column) : -1;
    let target = go === 'next' ? rows[at + 1] : go === 'prev' ? (at > 0 ? rows[at - 1] : undefined) : undefined;
    let renamed = column;
    if (ok && value.trim() && value !== initial) {
      if (column) {
        const next = editColumn(node.columns ?? [], column, value);
        if (next) { renamed = next[node.columns!.findIndex((c) => c.name === column)].name; s.run(updateNodes(pid, [id], (n) => { n.columns = next; }, 'Edit column')); }
      } else s.run(updateNodes(pid, [id], (n) => { n.text = { ...n.text, title: value.trim() }; }, 'Rename table'));
    }
    // Tab on the last row (or on the heading of an empty table): a new column to type into
    if (go === 'next' && !target && !node.collapsed && (node.tableRows ?? 'all') !== 'none') {
      const now = s.doc.pages.find((p) => p.id === s.pageId)?.nodes.find((n) => n.id === id);
      const cols = now?.columns ?? [];
      const name = freshName(cols, renamed ? parentOf(renamed) : '');
      const after = renamed ? cols.findIndex((c) => c.name === renamed) : -1;
      s.run(updateNodes(pid, [id], (n) => {
        const list = [...(n.columns ?? [])];
        list.splice(after + 1, 0, { name, type: 'varchar' });
        // a table drawn at its natural height grows by one row
        if (n.transform.height <= tableRowsHeight(shownColumns({ ...n, columns: n.columns }).length, tableCapacity(n)) + .5) n.transform.height = tableRowsHeight(shownColumns({ ...n, columns: list }).length, tableCapacity(n));
        n.columns = list;
      }, 'Add column'));
      target = name; added.current = name;
    } else if (go === 'next' && !column) target = rows[0];
    if (go && target) { st().set({ editingId: id, editingColumn: { id, column: target } }); return; }
    if (go === 'prev' && !column) { done.current = false; return; }
    if (go === 'prev' && at === 0) { st().set({ editingId: id, editingColumn: undefined }); return; }
    st().set({ editingId: undefined, editingColumn: undefined });
  };

  if (!node) return null;
  return <div ref={wrap} className="cell-editor-wrap">
    <input ref={ref} className="cell-editor" aria-label={col ? t('Edit column') : t('Rename table')} spellCheck={false}
      placeholder={col ? t('name type') : t('Table name')}
      onBlur={() => commit(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); commit(true); }
        else if (e.key === 'Escape') { e.preventDefault(); commit(false); }
        else if (e.key === 'Tab') { e.preventDefault(); commit(true, e.shiftKey ? 'prev' : 'next'); }
      }} />
    <span className="cell-hint">{cellHint()}</span>
  </div>;
}

/** where a column editor would type: tests and the guide use it */
export const cellHint = () => t('Enter saves · Tab next row (adds one after the last) · Esc cancels');
export type { Id };
