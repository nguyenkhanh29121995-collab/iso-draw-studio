import { Select } from './Select';
import { t } from '../i18n';
import { useMemo, useRef, useState, type PointerEvent, type ReactElement } from 'react';
import { isNodeOnLockedLayer } from '../core/layerLock';
import { isPageFullyLocked } from '../core/layerLock';
import { ancestorsOf, boundsOf, centerOf, descendantsOf, isNodeLocked, isNodeVisible } from '../core/model';
import { addLayer, duplicateLayer, moveLayer, moveOutlineNode, moveToLayer, outlineDestination, type OutlineDrop, removeLayer, setActiveLayer, setPageProps, updateLayer, updateNodes } from '../core/ops';
import type { DiagramNode, Id, TableColumn } from '../core/types';
import { shownColumns } from '../core/tableLayout';
import * as A from '../state/actions';
import { currentPage, useEditor } from '../state/store';
import { ContextMenu, type CtxTarget } from './ContextMenu';
import { Icon } from './Icon';

const st = () => useEditor.getState();

/** draw.io "Layers" + "Outline" in one tree: layers → nested groups / containers → shapes. */
export function LayersPanel() {
  const doc = useEditor((s) => s.doc), pageId = useEditor((s) => s.pageId), selection = useEditor((s) => s.selection), tagFilter = useEditor((s) => s.tagFilter);
  const page = currentPage({ doc, pageId });
  const readOnly = useEditor((s) => s.readOnly || s.present);
  const dragged = useRef<{ id: Id; x: number; y: number; active: boolean } | null>(null);
  const draggedClick = useRef(false);
  const [hoverDrop, setHoverDrop] = useState<OutlineDrop | null>(null);
  const [context, setContext] = useState<CtxTarget | null>(null);
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Set<Id>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<Id | null>(null);
  // tables start folded (a schema can have hundreds); their columns show when opened or when the filter finds one
  const [openTables, setOpenTables] = useState<Set<Id>>(new Set());
  const hover = useEditor((s) => s.hover), hoverCol = useEditor((s) => s.hoverCol);
  const tags = useMemo(() => [...new Set(page.nodes.flatMap((n) => n.tags))].sort(), [page]);
  const kids = useMemo(() => { const m = new Map<string, DiagramNode[]>(); for (const n of page.nodes) { const k = n.parentId ?? 'root:' + n.layerId; (m.get(k) ?? m.set(k, []).get(k)!).push(n); } return m; }, [page]);
  const qq = q.trim().toLowerCase();
  const colMatches = (c: TableColumn) => (c.name + ' ' + c.type).toLowerCase().includes(qq);
  const selfMatches = (n: DiagramNode) => (n.text.title + ' ' + (n.text.subtitle ?? '') + ' ' + n.tags.join(' ') + ' ' + n.type + ' ' + n.id).toLowerCase().includes(qq);
  const matches = (n: DiagramNode): boolean => !qq || selfMatches(n) || !!n.columns?.some(colMatches) || (kids.get(n.id) ?? []).some(matches);
  const toggle = (id: Id) => setClosed((c) => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const pid = page.id;

  const resolveDrop = (x: number, y: number): OutlineDrop | null => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-outline-id]');
    if (!row?.dataset.outlineId) return null;
    const id = row.dataset.outlineId;
    if (row.dataset.outlineKind === 'layer') return { id, kind: 'layer' };
    const r = row.getBoundingClientRect(), fraction = (y - r.top) / r.height;
    const inside = row.dataset.outlineKind === 'parent' && fraction > .25 && fraction < .75;
    return { id, kind: inside ? 'inside' : fraction < .5 ? 'before' : 'after' };
  };
  const moveDrag = (e: PointerEvent<HTMLElement>) => {
    const drag = dragged.current;
    if (!drag || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (!drag.active && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return;
    drag.active = true;
    draggedClick.current = true;
    const drop = resolveDrop(e.clientX, e.clientY);
    setHoverDrop((last) => {
      if (!drop || !outlineDestination(page, drag.id, drop)) return null;
      return last?.id === drop.id && last.kind === drop.kind ? last : drop;
    });
  };
  const finishDrag = (e: PointerEvent<HTMLElement>, commit: boolean) => {
    const drag = dragged.current;
    if (!drag) return;
    dragged.current = null;
    setHoverDrop(null);
    const drop = commit && drag.active ? resolveDrop(e.clientX, e.clientY) : null;
    if (drop && st().run(moveOutlineNode(pid, drag.id, drop)) && (drop.kind === 'inside' || drop.kind === 'layer')) {
      setClosed((last) => { const next = new Set(last); next.delete(drop.id); return next; });
    }
  };
  const dropClass = (id: Id) => hoverDrop?.id === id ? ' drop-' + hoverDrop.kind : '';

  /** One column of a table: hover lights up its relationships on the canvas, a click shows the
   *  table, a double-click edits the column right on the canvas (TableCellEditor). */
  const columnRow = (n: DiagramNode, c: TableColumn, depth: number): ReactElement => {
    const parts = c.name.split('.'), nest = parts.length - 1, leaf = parts[nest];
    const hot = hover === n.id && hoverCol === c.name;
    const onCanvas = shownColumns(n).some((x) => x.name === c.name) && !n.hidden;
    const flags = [c.pk && 'PK', c.key === 'partition' ? 'P' : c.key === 'sort' ? 'S' : c.key === 'clustering' ? 'C' : '', c.fk && 'FK', c.notNull && !c.pk && 'NN', c.unique && !c.pk && 'U'].filter(Boolean).join(' ');
    return (
      <div key={n.id + '\u0000' + c.name} role="treeitem" aria-selected={false}>
        <div className={'row col-row' + (hot ? ' hot' : '')} style={{ paddingLeft: 8 + depth * 16 + nest * 12 }}
          title={`${c.name}: ${c.type}${c.fk ? ` → ${c.fk}` : ''}${c.note ? `\n${c.note}` : ''}`}
          onMouseEnter={() => st().set({ hover: n.id, hoverCol: c.name })}
          onMouseLeave={() => { if (st().hover === n.id && st().hoverCol === c.name) st().set({ hover: undefined, hoverCol: undefined }); }}
          onClick={() => { st().select([n.id]); if (A.env.renderer && isNodeVisible(page, n, tagFilter)) { A.env.renderer.revealTableColumn(n.id, c.name); const b = boundsOf(n); A.env.renderer.focus({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); } }}
          onDoubleClick={() => {
            if (readOnly || isNodeLocked(page, n) || !onCanvas) return;
            st().select([n.id]);
            st().set({ editingId: n.id, editingColumn: { id: n.id, column: c.name } });
          }}>
          <span className="tw" />
          {nest > 0 && <span className="col-tree" aria-hidden="true">└</span>}
          <Icon name={c.pk || c.key ? 'key' : c.fk ? 'link' : 'columnDot'} size={13} />
          <span className="nm">{leaf}</span>
          <span className="col-type">{c.type}{flags && <em>{flags}</em>}</span>
        </div>
      </div>
    );
  };

  const nodeRow = (n: DiagramNode, depth: number): ReactElement | null => {
    if (!matches(n)) return null;
    const children = (kids.get(n.id) ?? []).slice().reverse();
    const columns = n.kind === 'table' ? n.columns ?? [] : [];
    // filtering by a column name: the table opens on just the columns that match
    const colsShown = qq && !selfMatches(n) ? columns.filter(colMatches) : columns;
    const tableOpen = columns.length > 0 && (openTables.has(n.id) || (!!qq && colsShown.length > 0 && !selfMatches(n)));
    const expandable = children.length > 0 || columns.length > 0;
    const isOpen = columns.length ? tableOpen : !closed.has(n.id);
    const canDrag = !readOnly && !isNodeLocked(page, n);
    const canContain = ['container', 'group', 'swimlane'].includes(n.kind);
    const vis = isNodeVisible(page, n, tagFilter);
    const inheritedLock = ancestorsOf(page, n.id).some((parent) => parent.locked) || isNodeOnLockedLayer(page, n);
    return (
      <div key={n.id} role="treeitem" aria-selected={selection.has(n.id)} aria-expanded={expandable ? isOpen : undefined}>
        <div className={'row' + (selection.has(n.id) ? ' on' : descendantsOf(page, n.id).some((child) => selection.has(child.id)) ? ' branch-active' : '') + (vis ? '' : ' dim') + (n.locked || inheritedLock ? ' locked-row' : '') + dropClass(n.id)} style={{ paddingLeft: 8 + depth * 16 }}
          onContextMenu={(e) => {
            e.preventDefault();
            setContext({ x: e.clientX, y: e.clientY, nodeId: n.id, outline: true, point: centerOf(n) });
          }}
          data-outline-id={n.id} data-outline-kind={canContain ? 'parent' : 'item'}
          onPointerDown={() => { draggedClick.current = false; }}
          onClick={(e) => { if (draggedClick.current) { draggedClick.current = false; return; } st().select([n.id], e.shiftKey || e.metaKey || e.ctrlKey ? 'toggle' : 'replace'); if (vis && A.env.renderer) { const b = boundsOf(n); A.env.renderer.focus({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); } }}
          onDoubleClick={(e) => {
            // a double-click on the eye / lock / expand buttons is two clicks on that button, not
            // "edit the label"; locked shapes and view-only diagrams have no label editor either
            if ((e.target as Element).closest('button, input') || readOnly || isNodeLocked(page, n)) return;
            st().set({ editingId: n.id, editingColumn: undefined });
          }}>
          {expandable ? <button type="button" className="tw" aria-label={t(isOpen ? 'Collapse' : 'Expand')} onClick={(e) => {
            e.stopPropagation(); st().select([n.id]);
            if (columns.length) setOpenTables((o) => { const next = new Set(o); if (next.has(n.id)) next.delete(n.id); else next.add(n.id); return next; });
            else toggle(n.id);
          }}><Icon name={isOpen ? 'chevronDown' : 'chevronRight'} size={14} /></button> : <span className="tw" />}
          <button type="button" className="ib xs" disabled={isNodeLocked(page, n)} aria-label={n.hidden ? t('Show') : t('Hide')} onClick={(e) => { e.stopPropagation(); st().run(updateNodes(pid, [n.id], (x) => { x.hidden = !x.hidden; }, n.hidden ? 'Show' : 'Hide')); }}><Icon name={n.hidden ? 'eyeOff' : 'eye'} size={15} /></button>
          <Icon name={n.kind === 'group' ? 'folder' : n.kind === 'container' || n.kind === 'swimlane' ? 'frame' : n.kind === 'table' ? 'table' : n.icon ?? 'square'} size={15} />
          <span className={'nm' + (canDrag ? ' outline-draggable' : '')} title={canDrag ? `${n.text.title || n.type} · Drag to reorder or nest` : n.text.title}
            onPointerDown={(e) => {
              if (!canDrag || e.button !== 0 || !e.isPrimary) return;
              dragged.current = { id: n.id, x: e.clientX, y: e.clientY, active: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={moveDrag}
            onPointerUp={(e) => finishDrag(e, true)}
            onPointerCancel={(e) => finishDrag(e, false)}
            onLostPointerCapture={(e) => finishDrag(e, false)}>{n.kind === 'group' ? n.text.title || 'Group' : n.text.title || n.type}</span>
          {n.tags.length > 0 && <span className="tagdot" title={n.tags.join(', ')}>#{n.tags.length}</span>}
          {columns.length > 0 && <span className="col-count" title={t('{n} columns', { n: columns.length })}>{columns.length}</span>}
          <button type="button" className="ib xs" disabled={inheritedLock} title={inheritedLock ? t('Locked by parent group or layer') : n.locked ? t('Unlock this group or shape') : t('Lock this group or shape')} aria-label={`${inheritedLock ? 'Locked' : n.locked ? 'Unlock' : 'Lock'} ${n.kind === 'container' || n.kind === 'group' ? 'group' : 'shape'} ${n.text.title || n.type}`} onClick={(e) => { e.stopPropagation(); if (st().run(updateNodes(pid, [n.id], (x) => { x.locked = !x.locked; }, n.locked ? 'Unlock' : 'Lock'))) st().select([n.id]); }}><Icon name={n.locked || inheritedLock ? 'lock' : 'unlock'} size={14} /></button>
        </div>
        {tableOpen && <div role="group">{colsShown.map((c) => columnRow(n, c, depth + 1))}</div>}
        {(columns.length ? tableOpen : !closed.has(n.id)) && children.map((c) => nodeRow(c, depth + 1))}
      </div>
    );
  };

  return (
    <section className={'layers' + (readOnly ? ' ro' : '')} aria-label={t('Layers')}>
      <div className="panel-h"><span className="muted small">{page.layers.length} {page.layers.length > 1 ? t('layers') : t('layer')}</span>
        <span className="grow" />
        <fieldset className="frz" disabled={readOnly}>
        <button type="button" className="ib" title={t('Add layer')} aria-label={t('Add layer')} onClick={() => st().run(addLayer(pid).cmd)}><Icon name="plus" size={16} /></button>
        <button type="button" className="ib" title={t('Move selection to the active layer')} aria-label={t('Move selection to active layer')} disabled={!selection.size} onClick={() => st().run(moveToLayer(pid, [...selection], page.activeLayerId))}><Icon name="layers" size={16} /></button>
        </fieldset>
      </div>
      <div className="olf">
        <input placeholder={t('Filter by name, tag, type, ID…')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Filter outline')} />
        <Select value={tagFilter} onChange={(e) => st().set({ tagFilter: e.target.value, selection: new Set() })} aria-label={t('Show only tag')}><option value="">{t('All tags')}</option>{tags.map((t) => <option key={t} value={t}>#{t}</option>)}</Select>
      </div>
      <div role="tree" className="tree">
        <div role="treeitem" aria-expanded={!closed.has(page.id)}>
          <div className="row page-root">
            <button type="button" className="tw" aria-label={t(closed.has(page.id) ? 'Expand page' : 'Collapse page')} onClick={() => toggle(page.id)}><Icon name={closed.has(page.id) ? 'chevronRight' : 'chevronDown'} size={14} /></button>
            <Icon name="layers" size={15} />
            <span className="nm" title={page.name}>{page.name}<small> · {t('page')}</small></span>
            <button type="button" className="ib xs" aria-label={t(isPageFullyLocked(page) ? 'Unlock entire page' : 'Lock entire page')} title={t(isPageFullyLocked(page) ? 'Unlock entire page and all layers' : 'Lock entire page and all layers')} onClick={() => st().run(setPageProps(pid, { locked: !isPageFullyLocked(page) }))}><Icon name={isPageFullyLocked(page) ? 'lock' : 'unlock'} size={14} /></button>
          </div>
        {!closed.has(page.id) && [...page.layers].reverse().map((l) => {
          const i = page.layers.indexOf(l);
          const roots = (kids.get('root:' + l.id) ?? []).slice().reverse();
          return (
            <div key={l.id} role="treeitem" aria-expanded={!closed.has(l.id)}>
              <div className={'row layer' + (l.id === page.activeLayerId ? ' active' : '') + (l.visible ? '' : ' dim') + dropClass(l.id)} style={{ paddingLeft: 22 }} data-outline-id={l.id} data-outline-kind="layer"
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContext({ x: e.clientX, y: e.clientY, layerId: l.id, point: A.viewCenter() });
                }}>
                <button type="button" className="tw" aria-label={closed.has(l.id) ? t('Expand layer') : t('Collapse layer')} onClick={() => toggle(l.id)}><Icon name={closed.has(l.id) ? 'chevronRight' : 'chevronDown'} size={14} /></button>
                <button type="button" className="ib xs" aria-label={l.visible ? t('Hide layer') : t('Show layer')} onClick={() => st().run(updateLayer(pid, l.id, { visible: !l.visible }))}><Icon name={l.visible ? 'eye' : 'eyeOff'} size={15} /></button>
                {renaming === l.id
                  ? <input autoFocus defaultValue={l.name} aria-label={t('Layer name')} onBlur={(e) => { st().run(updateLayer(pid, l.id, { name: e.target.value.trim() || l.name })); setRenaming(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); } }} />
                  : <span className="nm" title={t('Click: draw on this layer · double-click: rename')} onClick={() => st().run(setActiveLayer(pid, l.id))} onDoubleClick={() => setRenaming(l.id)}>{l.name}{l.id === page.activeLayerId && <small> · {t('active')}</small>}</span>}
                <button type="button" className="ib xs" aria-label={t(l.locked ? 'Unlock layer {name}' : 'Lock layer {name}', { name: l.name })} title={l.locked ? t('Unlock this layer') : t('Lock this layer')} onClick={() => st().run(updateLayer(pid, l.id, { locked: !l.locked }))}><Icon name={l.locked ? 'lock' : 'unlock'} size={14} /></button>
                <button type="button" className="ib xs" aria-label={t('Move layer up')} disabled={i === page.layers.length - 1} onClick={() => st().run(moveLayer(pid, l.id, 1))}>▲</button>
                <button type="button" className="ib xs" aria-label={t('Move layer down')} disabled={i === 0} onClick={() => st().run(moveLayer(pid, l.id, -1))}>▼</button>
                <button type="button" className="ib xs" aria-label={t('Duplicate layer')} onClick={() => st().run(duplicateLayer(pid, l.id))}><Icon name="copy" size={14} /></button>
                {page.layers.length > 1 && <button type="button" className="ib xs danger" aria-label={t('Delete layer')} onClick={() => st().run(removeLayer(pid, l.id))}><Icon name="trash" size={14} /></button>}
              </div>
              {!closed.has(l.id) && (showAll.has(l.id) || roots.length <= 160 ? roots : roots.slice(0, 150)).map((n) => nodeRow(n, 2))}
              {!closed.has(l.id) && roots.length > 160 && !showAll.has(l.id) &&
                <button type="button" className="btn sm" style={{ margin: '4px 0 4px 28px' }} onClick={() => setShowAll(new Set([...showAll, l.id]))}>{t('Show all')} {roots.length} {t('shapes')}…</button>}
            </div>
          );
        })}
        </div>
      </div>
      {context && <ContextMenu key={context.nodeId ?? context.layerId} target={context} onClose={() => setContext(null)} />}
      <p className="muted small">{page.edges.length} {t('connectors')} · {page.nodes.filter((n) => n.kind === 'group').length} {t('groups')}{page.nodes.some((n) => n.kind === 'table') && <> · {page.nodes.filter((n) => n.kind === 'table').length} {t('tables')}</>}</p>
    </section>
  );
}
