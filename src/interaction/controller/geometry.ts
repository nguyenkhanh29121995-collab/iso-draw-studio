/** Interaction controller: pointer geometry — snapping, table rows, ports under the pointer, alignment guides. */
import { boundsOf, portPosition, isNodeLocked, isNodeVisible } from '../../core/model';
import type { DiagramNode, Id, Rect, Vec2 } from '../../core/types';
import type { SceneRenderer } from '../../render/SceneRenderer';
import { projectedPerimeterPort } from '../projectedPort';
import { visibleTableColumns, tableLayout } from '../../core/tableLayout';
import { page, st } from './shared';

export function snapPoint(p: Vec2): Vec2 { return st().settings.snap ? { x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 } : p; }

/** the table row under a plane point (undefined: the header, or not a table) */
export function tableRowAtPoint(r: SceneRenderer, id: Id, p: Vec2, e?: PointerEvent): string | undefined {
  const n = page().nodes.find((x) => x.id === id);
  if (n?.kind !== 'table') return undefined;
  // what is painted under the pointer (right in 3D, where rows lie on the tilted top face)
  if (e) { const hit = r.tableRowAtScreen(id, e.clientX, e.clientY); if (hit !== undefined || st().mode === '3d') return hit ?? undefined; }
  if (n.transform.rotation) return undefined;
  const rows = visibleTableColumns(r.routingNode(n.id) ?? n);
  const { header, row } = tableLayout(n.transform.height, rows.length);
  const i = Math.floor((p.y - n.transform.y - header) / Math.max(1, row));
  return i >= 0 && i < rows.length ? rows[i].name : undefined;
}

export function nearPortAt(host: HTMLElement, r: SceneRenderer, n: DiagramNode, e: PointerEvent): string | undefined {
  const bounds = host.getBoundingClientRect(), cursor = { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  let best: string | undefined, bd = 9;
  for (const port of n.ports) {
    const q = portPosition(n, port.side, port.offset), screen = r.planeToScreen(q.x, q.y, r.connectorHeight(n.id));
    const d = Math.hypot(cursor.x - screen.x, cursor.y - screen.y);
    if (d < bd) { bd = d; best = port.id; }
  }
  return best;
}

export function projectedPortAt(host: HTMLElement, r: SceneRenderer, n: DiagramNode, e: { clientX: number; clientY: number }) {
  const bounds = host.getBoundingClientRect();
  return projectedPerimeterPort(n, { x: e.clientX - bounds.left, y: e.clientY - bounds.top }, (point) =>
    r.planeToScreen(point.x, point.y, r.connectorHeight(n.id)));
}

/** Prefer the visible port under the cursor, including ports just outside the rendered shape. */
export function connectionTargetAt(host: HTMLElement, r: SceneRenderer, e: PointerEvent, fromId?: Id) {
  const hit = r.pick(e.clientX, e.clientY, true);
  const bounds = host.getBoundingClientRect();
  const localX = e.clientX - bounds.left, localY = e.clientY - bounds.top;
  const pg = page();
  const nodes = pg.nodes.filter((n) => n.id !== fromId && n.kind !== 'group' && isNodeVisible(pg, n, st().tagFilter) && !isNodeLocked(pg, n));
  const hitNode = nodes.find((n) => n.id === hit.nodeId);
  let closest: { node: DiagramNode; portId: string; distance: number } | undefined;
  for (const n of hitNode ? [hitNode] : nodes) for (const port of n.ports) {
    const p = portPosition(n, port.side, port.offset);
    const screen = r.planeToScreen(p.x, p.y, r.connectorHeight(n.id));
    const distance = Math.hypot(localX - screen.x, localY - screen.y);
    if (distance < 9 && (!closest || distance < closest.distance)) closest = { node: n, portId: port.id, distance };
  }
  let nearEdge: { node: DiagramNode; portId: string; distance: number } | undefined;
  if (!closest && !hitNode) for (const n of nodes) {
    const projected = projectedPortAt(host, r, n, e);
    if (projected.distance < 16 && (!nearEdge || projected.distance < nearEdge.distance))
      nearEdge = { node: n, portId: projected.portId, distance: projected.distance };
  }
  const target = closest?.node ?? hitNode ?? nearEdge?.node;
  const port = closest?.portId ?? nearEdge?.portId ?? (target ? projectedPortAt(host, r, target, e).portId : undefined);
  return { target, portId: target ? r.tablePort(target.id, port) : port };
}

/** Snap-to-object alignment guides (centre / edges) using the spatial index. */
export function snapGuides(renderer: SceneRenderer, ids: Id[], r: Rect) {
  const thr = 6 / renderer.view.zoom, own = new Set(ids);
  const near = renderer.queryNodes({ x: r.x - 400, y: r.y - 400, width: r.width + 800, height: r.height + 800 }).filter((n) => !own.has(n.id) && n.kind !== 'group');
  const mine = { x: [r.x, r.x + r.width / 2, r.x + r.width], y: [r.y, r.y + r.height / 2, r.y + r.height] };
  let bx: { d: number; v: number; o: Rect } | null = null, by: { d: number; v: number; o: Rect } | null = null;
  for (const n of near) {
    const b = boundsOf(n), cx = [b.x, b.x + b.width / 2, b.x + b.width], cy = [b.y, b.y + b.height / 2, b.y + b.height];
    for (const v of cx) for (const m of mine.x) { const d = v - m; if (Math.abs(d) < thr && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, v, o: b }; }
    for (const v of cy) for (const m of mine.y) { const d = v - m; if (Math.abs(d) < thr && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, v, o: b }; }
  }
  // manual ruler guides of the page snap too (a little stronger than shape edges)
  for (const g of page().guides ?? []) {
    const thr2 = thr * 1.4;
    if (g.axis === 'x') for (const m of mine.x) { const d = g.pos - m; if (Math.abs(d) < thr2 && (!bx || Math.abs(d) < Math.abs(bx.d))) bx = { d, v: g.pos, o: { x: g.pos, y: r.y, width: 0, height: r.height } }; }
    else for (const m of mine.y) { const d = g.pos - m; if (Math.abs(d) < thr2 && (!by || Math.abs(d) < Math.abs(by.d))) by = { d, v: g.pos, o: { x: r.x, y: g.pos, width: r.width, height: 0 } }; }
  }
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  if (bx) lines.push({ x1: bx.v, y1: Math.min(bx.o.y, r.y) - 20, x2: bx.v, y2: Math.max(bx.o.y + bx.o.height, r.y + r.height) + 20 });
  if (by) lines.push({ x1: Math.min(by.o.x, r.x) - 20, y1: by.v, x2: Math.max(by.o.x + by.o.width, r.x + r.width) + 20, y2: by.v });
  return { dx: bx?.d ?? 0, dy: by?.d ?? 0, lines };
}
