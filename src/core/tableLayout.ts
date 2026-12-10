/** Table compartments share one layout across the canvas geometry and labels. */
export function tableLayout(height: number, rows: number) {
  const header = rows ? Math.min(30, height * 30 / (30 + rows * 26)) : Math.min(30, height);
  return { header, row: rows ? (height - header) / rows : 0 };
}

/** Connector end on a table row: "#col:<column name>". The side (left / right) follows the other
 *  end, so a relationship always leaves its column on the side facing the other table. */
export const COLUMN_PORT = '#col:';
export const isColumnPort = (id?: string) => !!id && id.startsWith(COLUMN_PORT);
export function columnPortOffset(n: TableLike & { transform: { height: number } }, portId: string): number | undefined {
  const all = n.columns ?? [], eligible = shownColumns(n), cols = visibleTableColumns(n);
  const name = portId.slice(COLUMN_PORT.length);
  const i = cols.findIndex((c) => c.name === name);
  const { header, row } = tableLayout(n.transform.height, cols.length);
  // a column that is not shown (collapsed table, key columns only): the header row
  if (i < 0) {
    if (!all.some((c) => c.name === name)) return undefined;
    const index = eligible.findIndex((c) => c.name === name);
    // Off-window columns keep their semantic port; park the line at the window boundary,
    // never on another visible row. Collapsed / filtered-out columns use the header.
    if (index >= 0 && cols.length) return index < tableScrollOffset(n) ? header / Math.max(1, n.transform.height) : 1;
    return Math.max(0, Math.min(1, header / 2 / Math.max(1, n.transform.height)));
  }
  return Math.max(0, Math.min(1, (header + row * (i + .5)) / Math.max(1, n.transform.height)));
}

interface KeyLike { name: string; pk?: boolean; fk?: string; unique?: boolean; key?: string }
interface TableLike { columns?: KeyLike[]; collapsed?: boolean; tableRows?: 'keys' | 'none'; tableViewportRows?: number }
/** key columns: primary, foreign and unique keys, NoSQL partition / clustering / sort keys */
export const isKeyColumn = (c: { pk?: boolean; fk?: string; unique?: boolean; key?: string }) => !!(c.pk || c.fk || c.unique || c.key);
/** The rows a table shows: none when collapsed (or "table names only"), key columns only, or all. */
export function shownColumns<C extends KeyLike>(n: { columns?: C[]; collapsed?: boolean; tableRows?: 'keys' | 'none'; tableViewportRows?: number }): C[] {
  const cols = n.columns ?? [];
  if (n.collapsed || n.tableRows === 'none') return [];
  return n.tableRows === 'keys' ? cols.filter(isKeyColumn) : cols;
}
/** height of a table showing `rows` rows (a collapsed table keeps just its header) */
export const TABLE_HEADER = 30, TABLE_ROW = 26, TABLE_COLLAPSED = 30;
export const DEFAULT_TABLE_ROWS = 10;
/** Capacity is a user preference, not a hard maximum. Legacy tables default to ten. */
export const tableCapacity = (n: TableLike) => Number.isFinite(n.tableViewportRows) ? Math.max(1, Math.floor(n.tableViewportRows!)) : DEFAULT_TABLE_ROWS;
export const tableRowsHeight = (rows: number, capacity = DEFAULT_TABLE_ROWS) => (rows ? TABLE_HEADER + Math.min(capacity, rows) * TABLE_ROW : TABLE_COLLAPSED);
export const visibleTableRowCount = (n: TableLike) => Math.min(tableCapacity(n), shownColumns(n).length);
/** Convert a drag / numeric size to whole rows; never extend past the actual fields. */
export function resizeTableHeight(n: TableLike, height: number): number {
  const total = shownColumns(n).length;
  if (!total) return n.collapsed || n.tableRows === 'none' ? TABLE_COLLAPSED : Math.max(TABLE_COLLAPSED, height);
  return TABLE_HEADER + Math.min(total, Math.max(1, Math.round((height - TABLE_HEADER) / TABLE_ROW))) * TABLE_ROW;
}

// Renderer-only node copies carry their scroll position in a WeakMap, never in the document,
// undo history, clipboard, DBML, or collaborative state.
const offsets = new WeakMap<object, number>();
export const clampTableOffset = (rows: number, offset: number, capacity = DEFAULT_TABLE_ROWS) => Math.max(0, Math.min(Math.max(0, rows - capacity), Math.trunc(Number.isFinite(offset) ? offset : 0)));
export const tableScrollOffset = (n: TableLike) => clampTableOffset(shownColumns(n).length, offsets.get(n) ?? 0, tableCapacity(n));
export function visibleTableColumns<C extends KeyLike>(n: { columns?: C[]; collapsed?: boolean; tableRows?: 'keys' | 'none'; tableViewportRows?: number }): C[] {
  const start = tableScrollOffset(n);
  return shownColumns(n).slice(start, start + tableCapacity(n));
}
export function windowTableNode<T extends TableLike>(n: T, offset: number): T {
  const copy = { ...n };
  offsets.set(copy, clampTableOffset(shownColumns(n).length, offset, tableCapacity(n)));
  return copy;
}
/** Clamp long, expanded tables without discarding their fields or moving their top-left corner. */
export function capTableNode<T extends TableLike & { kind: string; transform: { height: number } }>(n: T): T {
  if (n.kind !== 'table') return n;
  const rows = shownColumns(n).length, capacity = tableCapacity(n);
  if (n.collapsed || n.tableRows === 'none') return n.transform.height === TABLE_COLLAPSED ? n : { ...n, transform: { ...n.transform, height: TABLE_COLLAPSED } };
  if (!rows || (n.tableViewportRows === undefined && rows <= DEFAULT_TABLE_ROWS)) return n;
  const height = tableRowsHeight(rows, capacity);
  return n.transform.height === height ? n : { ...n, transform: { ...n.transform, height } };
}
export function capTablePage<T extends { nodes: (TableLike & { kind: string; transform: { height: number } })[] }>(p: T): T {
  const nodes = p.nodes.map(capTableNode);
  return nodes.some((n, i) => n !== p.nodes[i]) ? { ...p, nodes } : p;
}
export function capTableDocument<T extends { pages: { nodes: (TableLike & { kind: string; transform: { height: number } })[] }[] }>(d: T): T {
  const pages = d.pages.map(capTablePage);
  return pages.some((p, i) => p !== d.pages[i]) ? { ...d, pages } : d;
}
