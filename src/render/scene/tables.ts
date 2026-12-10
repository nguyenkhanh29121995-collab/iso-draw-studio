/**
 * Database tables drawn by the scene renderer: the DOM of one column row, the row under a screen
 * point, and the visual perimeter port → semantic column translation.
 */
import { shownColumns, visibleTableColumns, tableLayout, tableCapacity, COLUMN_PORT } from '../../core/tableLayout';
import type { DiagramNode, TableColumn } from '../../core/types';
import { toLocal } from './screenMath';

/** One column row of a table: key / link mark, name, then type and NN — like a database designer. */
const KEY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="15" r="4.2"/><path d="M11 12l9.5-9.5M17 6l3 3M14.5 8.5l2.5 2.5"/></svg>';
const LINK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/></svg>';
export function tableRow(c: TableColumn): HTMLElement {
  const row = document.createElement('div');
  row.className = 'col' + (c.pk || c.key ? ' pk' : '') + (c.fk ? ' fk' : '');
  row.dataset.col = c.name;
  const a = document.createElement('span'); a.className = 'cn';
  // a document field (address.city, items[].sku): its last part, indented under its parent
  const path = c.name.split('.');
  if (path.length > 1) { row.classList.add('nested'); row.style.setProperty('--depth', String(Math.min(6, path.length - 1))); const tr = document.createElement('i'); tr.className = 'tree'; tr.textContent = '└'; a.appendChild(tr); }
  if (c.pk || c.fk || c.key) { const k = document.createElement('b'); k.className = 'key'; k.innerHTML = c.pk || c.key ? KEY_SVG : LINK_SVG; a.appendChild(k); }
  const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = path[path.length - 1]; a.appendChild(nm);
  if (c.note) { const m = document.createElement('b'); m.className = 'note-mark'; m.textContent = '•'; a.appendChild(m); }
  const b = document.createElement('i'); b.className = 'ct'; b.textContent = c.type;
  if (c.notNull && !c.pk) { const nn = document.createElement('em'); nn.className = 'nn'; nn.textContent = 'NN'; b.appendChild(nn); }
  if (c.unique && !c.pk) { const u = document.createElement('em'); u.className = 'nn'; u.textContent = 'U'; b.appendChild(u); }
  if (c.check) { const k = document.createElement('em'); k.className = 'nn ck'; k.textContent = 'CK'; b.appendChild(k); }
  // NoSQL keys: P partition, C clustering (↑ / ↓), S sort; ST static
  if (c.key) { const k = document.createElement('em'); k.className = 'nn nk'; k.textContent = c.key === 'partition' ? 'P' : c.key === 'sort' ? 'S' : c.keyOrder === 'desc' ? 'C↓' : 'C↑'; b.appendChild(k); }
  if (c.isStatic) { const k = document.createElement('em'); k.className = 'nn'; k.textContent = 'ST'; b.appendChild(k); }
  row.append(a, b);
  return row;
}

/** The table row painted under a screen point (`wrap`: the table's CSS2D label element): its column
 *  name, null on the heading, undefined when the point is not on the table's label. */
export function tableRowAt(wrap: HTMLElement | undefined, x: number, y: number): string | null | undefined {
  const el = wrap?.firstElementChild as HTMLElement | undefined;
  if (!wrap || !el || !el.offsetWidth) return undefined;
  const local = toLocal(wrap, el, x, y);
  if (!local || local.x < 0 || local.x > el.offsetWidth || local.y < 0 || local.y > el.offsetHeight) return undefined;
  const top = (r: HTMLElement) => r.offsetParent === el ? r.offsetTop : r.offsetTop - el.offsetTop;
  for (const row of el.querySelectorAll<HTMLElement>('.col[data-col]')) {
    const t = top(row);
    if (local.y >= t && local.y < t + row.offsetHeight) return row.dataset.col!;
  }
  return null;
}

/** Translate the visual perimeter port of table `n` to a semantic column before the editor writes DBML. */
export function tablePortOf(n: DiagramNode | undefined, portId: string | undefined): string | undefined {
  if (!n || shownColumns(n).length <= tableCapacity(n) || !portId) return portId;
  const p = /^@([ew]):(0(?:\.\d+)?|1(?:\.0+)?)$/.exec(portId);
  if (!p) return portId;
  const rows = visibleTableColumns(n), { header, row } = tableLayout(n.transform.height, rows.length);
  const i = Math.floor((Number(p[2]) * n.transform.height - header) / Math.max(1, row));
  return rows[i] ? COLUMN_PORT + rows[i].name : portId;
}
