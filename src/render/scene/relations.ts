/**
 * Database diagrams: which relationships (and the rows they join) light up for the hovered table or
 * row, data lineage, and the comparison colours on table labels. Classes only — no rebuild.
 */
import { COLUMN_PORT, isColumnPort } from '../../core/tableLayout';
import type { DiagramEdge, Id } from '../../core/types';
import type { DbMarks, NodeEntry, RenderState } from './common';

/**
 * Lineage connectors (DBML Dep) reached from a table, or from one of its columns, going both ways:
 * upstream through what it is built from, downstream through what is built from it. A table-level
 * step carries the whole table, so from there every lineage of that table continues.
 */
export function lineage(edges: DiagramEdge[], nodeId: Id, port?: string): Set<Id> {
  const deps = edges.filter((e) => e.dbml?.startsWith('dep:'));
  const out = new Set<Id>();
  for (const dir of ['up', 'down'] as const) {
    const seen = new Set<string>();
    const queue: [Id, string | undefined][] = [[nodeId, port]];
    while (queue.length) {
      const [id, p] = queue.shift()!;
      const k = id + '|' + (p ?? '');
      if (seen.has(k)) continue;
      seen.add(k);
      for (const e of deps) {
        const here = dir === 'up' ? e.target : e.source, there = dir === 'up' ? e.source : e.target;
        // a column follows its own row and the table-level steps; a table follows all of its steps
        if (here.nodeId !== id || (p && here.portId && here.portId !== p)) continue;
        out.add(e.id);
        queue.push([there.nodeId, there.portId]);
      }
    }
  }
  return out;
}

/** Relationships of the hovered table (or of its hovered row) and the rows at their ends, with a
 *  key that changes only when either set does. */
export function relationsOf(s: RenderState): { edges: Set<Id>; rows: Map<Id, Set<string>>; key: string } {
  const edges = new Set<Id>(), rows = new Map<Id, Set<string>>();
  const h = s.hover, n = h ? s.page.nodes.find((x) => x.id === h) : undefined;
  if (n?.kind === 'table') {
    const mark = (id: Id, port?: string) => { if (!isColumnPort(port)) return; let set = rows.get(id); if (!set) rows.set(id, set = new Set()); set.add(port!.slice(COLUMN_PORT.length)); };
    const mine = s.hoverCol ? COLUMN_PORT + s.hoverCol : undefined;
    if (mine) mark(n.id, mine);
    for (const e of s.page.edges) {
      if (e.dbml?.startsWith('dep:')) continue; // lineage: followed end to end below
      const atS = e.source.nodeId === h, atT = e.target.nodeId === h;
      if (!atS && !atT) continue;
      if (mine && !((atS && e.source.portId === mine) || (atT && e.target.portId === mine))) continue;
      edges.add(e.id); mark(e.source.nodeId, e.source.portId); mark(e.target.nodeId, e.target.portId);
    }
    // data lineage: every step upstream and downstream of the hovered column (or table)
    for (const id of lineage(s.page.edges, h!, mine)) {
      const e = s.page.edges.find((x) => x.id === id)!;
      edges.add(id); mark(e.source.nodeId, e.source.portId); mark(e.target.nodeId, e.target.portId);
    }
  }
  const key = [...edges].sort().join(',') + '|' + [...rows].map(([id, set]) => id + ':' + [...set].sort().join(',')).sort().join(';');
  return { edges, rows, key };
}

/** comparison colours: classes on table labels and their rows (no rebuild). Returns the ids now marked. */
export function applyDbMarkClasses(nodes: Map<Id, NodeEntry>, markedIds: Set<Id>, marks?: DbMarks): Set<Id> {
  const kinds = ['db-add', 'db-change', 'db-rename'];
  const ids = new Set<Id>([...markedIds, ...(marks?.tables.keys() ?? []), ...(marks?.cols.keys() ?? [])]);
  const marked = new Set<Id>();
  for (const id of ids) {
    const el = nodes.get(id)?.label?.element;
    if (!el) continue;
    const t = marks?.tables.get(id);
    for (const k of kinds) el.classList.toggle(k, t !== undefined && k === 'db-' + t);
    const cols = marks?.cols.get(id);
    for (const row of el.querySelectorAll<HTMLElement>('.col[data-col]')) { const m = cols?.get(row.dataset.col!); for (const k of kinds) row.classList.toggle(k, m !== undefined && k === 'db-' + m); }
    if (t || cols) marked.add(id);
  }
  return marked;
}

/** rows: the highlight class toggled on the labels (no rebuild); also after labels were rebuilt */
export function applyRelRowClasses(nodes: Map<Id, NodeEntry>, relRows: Map<Id, Set<string>>, before?: Map<Id, Set<string>>) {
  for (const [id, entry] of nodes) {
    const want = relRows.get(id);
    if (!want && !before?.has(id)) continue;
    for (const el of entry.label?.element.querySelectorAll<HTMLElement>('.col[data-col]') ?? []) el.classList.toggle('hl', !!want?.has(el.dataset.col!));
  }
}
