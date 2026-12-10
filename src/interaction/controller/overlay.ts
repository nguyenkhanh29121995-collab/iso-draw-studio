/** Interaction controller: what is drawn over the canvas — the DOM handles (per frame) and the hover
 *  preview / tooltip events. */
import { t } from '../../i18n';
import { liveSnapshot } from '../../state/liveData';
import { resolveBoundEdge, resolveBoundNode } from '../../core/bindings';
import { portPosition, isNodeLocked } from '../../core/model';
import { parsePerimeterPort, simplify } from '../../core/routing';
import type { DiagramNode, DiagramPage, Id } from '../../core/types';
import type { SceneRenderer } from '../../render/SceneRenderer';
import { linkedPageId } from '../../core/subdiagram';
import type { EditorState } from '../../state/store';
import { type Handle, type State, st, turn } from './shared';
import { projectedPortAt } from './geometry';

/** What the handles depend on besides the editor state (read once per frame by the controller). */
export interface HandleContext {
  s: EditorState; pg: DiagramPage; r: SceneRenderer; host: HTMLElement; k: State['k'];
  hoverPointer?: { x: number; y: number }; targetPort?: { nodeId: Id; portId: string };
  waypointSelection?: { pageId: Id; edge: Id; indices: Set<number> };
}

/** The handles to show this frame (the controller shows none while busy). */
export function collectHandles({ s, pg, r, host, k, hoverPointer, targetPort, waypointSelection }: HandleContext): Handle[] {
  const out: Handle[] = [];
  const z = (n: DiagramNode) => r.elevationOf(n.id);
  const sel = [...s.selection];
  const nodes = sel.map((id) => pg.nodes.find((n) => n.id === id)).filter((n): n is DiagramNode => !!n);
  const edges = sel.map((id) => pg.edges.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e);
  // blue connection arrows (draw.io) on the hovered or single selected shape
  const arrowNode = k === 'idle' && s.tool === 'select' ? (nodes.length === 1 && !edges.length ? nodes[0] : !nodes.length && !edges.length && s.hover ? pg.nodes.find((n) => n.id === s.hover) : undefined) : undefined;
  if (arrowNode && arrowNode.kind !== 'group' && arrowNode.kind !== 'text' && !isNodeLocked(pg, arrowNode) && k !== 'resizing' && k !== 'rotating') {
    const b = arrowNode.transform, cz = r.connectorHeight(arrowNode.id), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
    const c = r.planeToScreen(cx, cy, cz);
    for (const side of ['e', 'w', 's', 'n'] as const) {
      const p = portPosition(arrowNode, side), dx = p.x - cx, dy = p.y - cy;
      const sp = r.planeToScreen(p.x, p.y, cz);
      const gap = 28 / Math.max(1, Math.hypot(sp.x - c.x, sp.y - c.y));
      const x = p.x + dx * gap, y = p.y + dy * gap;
      // The CSS triangle starts pointing up; atan2 measures from the right.
      const rotation = Math.atan2(sp.y - c.y, sp.x - c.x) + Math.PI / 2;
      out.push({ key: 'a' + arrowNode.id + side, cls: 'h-arrow', x, y, z: cz, rot: rotation, data: { act: 'arrow', id: arrowNode.id, side } });
    }
  }
  // Show multiple anchors on the selected shape; Connect also exposes
  // every anchor on hover. Keep the middle anchors for the arrow/resize
  // handles in Select mode to avoid overlapping hit targets.
  const portNode = k !== 'idle' ? undefined : s.tool === 'connect' && s.hover
    ? pg.nodes.find((x) => x.id === s.hover)
    : s.tool === 'select' && nodes.length === 1 && !edges.length ? nodes[0] : undefined;
  if (portNode && portNode.kind !== 'group' && portNode.kind !== 'text' && !isNodeLocked(pg, portNode)) {
    const spacing = Math.min(portNode.transform.width, portNode.transform.height) * r.view.zoom;
    for (const port of portNode.ports) {
      if (s.tool === 'select' && (port.offset === .5 || spacing < 70)) continue;
      out.push({ key: 'p' + portNode.id + port.id, cls: 'h-port', ...portPosition(portNode, port.side, port.offset), z: r.connectorHeight(portNode.id), data: { act: 'port', id: portNode.id, port: port.id, side: port.side } });
    }
  }
  // Follow the cursor with a virtual port on the nearest part of the outline.
  // The permanent circles remain hints; a connection can start between them.
  // Not while a connector is selected: its end handles sit on the shapes' outlines, and this
  // free port popped up right on top of them — grabbing an end then drew a NEW connector instead
  // of moving the end.
  const hoverNode = k === 'idle' && hoverPointer && (s.tool === 'connect' || (s.tool === 'select' && !edges.length))
    ? pg.nodes.find((n) => n.id === s.hover && n.kind !== 'group' && n.kind !== 'text' && !isNodeLocked(pg, n)) : undefined;
  if (hoverNode && hoverPointer) {
    const { x, y } = hoverPointer;
    const projectedPort = projectedPortAt(host, r, hoverNode, { clientX: x, clientY: y });
    if (projectedPort) {
      const id = projectedPort.portId, virtual = parsePerimeterPort(id)!;
      const p = portPosition(hoverNode, virtual.side, virtual.offset);
      const projected = r.planeToScreen(p.x, p.y, r.connectorHeight(hoverNode.id));
      const rect = host.getBoundingClientRect();
      // seen from the side (Front / Back / Left / Right views) the outline is a flat line across the
      // block's face: a free port there would sit under the pointer everywhere on the face and turn
      // every drag of the block into a new connector — the fixed port circles remain for that
      const sideView = s.mode === '3d' && r.view.el < 0.35;
      if (s.tool === 'connect' || (!sideView && Math.hypot(projected.x - (x - rect.left), projected.y - (y - rect.top)) < 18))
        out.push({ key: 'perimeter-' + hoverNode.id, cls: 'h-port h-free-port', ...p, z: r.connectorHeight(hoverNode.id), data: { act: 'port', id: hoverNode.id, port: id } });
    }
  }
  if ((k === 'connecting' || k === 'reconnecting') && s.dropTarget) {
    const target = pg.nodes.find((node) => node.id === s.dropTarget);
    if (target && !isNodeLocked(pg, target)) for (const port of target.ports) {
      const active = targetPort?.nodeId === target.id && targetPort.portId === port.id;
      out.push({ key: 'target-' + target.id + port.id, cls: 'h-port h-target-port' + (active ? ' active' : ''), ...portPosition(target, port.side, port.offset), z: r.connectorHeight(target.id), data: { act: 'target-port', id: target.id, port: port.id } });
    }
    const virtual = target && targetPort?.nodeId === target.id ? parsePerimeterPort(targetPort.portId) : undefined;
    if (target && virtual) out.push({ key: 'target-free-' + target.id, cls: 'h-port h-target-port active', ...portPosition(target, virtual.side, virtual.offset), z: r.connectorHeight(target.id), data: { act: 'target-port', id: target.id, port: targetPort!.portId } });
  }
  // collapse / expand toggle on containers and tables (selected or hovered)
  for (const c of new Set([...nodes, ...(s.hover ? [pg.nodes.find((x) => x.id === s.hover)!] : [])].filter(Boolean))) {
    if (c.kind !== 'container' && c.kind !== 'swimlane' && !(c.kind === 'table' && c.columns?.length && c.tableRows !== 'none')) continue;
    const t = c.transform, inset = c.kind === 'table' ? Math.min(t.width / 3, 15, 16 / r.view.zoom) : Math.min(t.width / 3, t.height / 3, 16 / r.view.zoom);
    const p = turn(t.width / 2 - inset, -t.height / 2 + inset, t.rotation * Math.PI / 180);
    out.push({ key: 'fold' + c.id, cls: 'h-fold' + (c.collapsed ? ' closed' : ''), x: t.x + t.width / 2 + p.x, y: t.y + t.height / 2 + p.y, z: z(c) + (s.mode === '3d' ? r.topOf(c.id) : 0), data: { act: 'fold', id: c.id } });
  }
  // 8 resize handles + rotation for a single unlocked shape
  if (s.tool === 'select' && nodes.length === 1 && !edges.length && !isNodeLocked(pg, nodes[0])) {
    const n = nodes[0], t = n.transform, cz = z(n), top = s.mode === '3d' ? r.topOf(n.id) : 0;
    const cx = t.x + t.width / 2, cy = t.y + t.height / 2, angle = t.rotation * Math.PI / 180;
    const center = r.planeToScreen(cx, cy, cz + top);
    for (const ax of [-1, 0, 1]) for (const ay of [-1, 0, 1]) {
      if (n.sizeLocked || (!ax && !ay)) continue;
      const p = turn(ax * t.width / 2, ay * t.height / 2, angle);
      const q = r.planeToScreen(cx + p.x, cy + p.y, cz + top);
      const index = ((Math.round(Math.atan2(q.y - center.y, q.x - center.x) / (Math.PI / 4)) % 4) + 4) % 4;
      const cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][index];
      out.push({ key: 'r' + ax + ay, cls: 'h-rs', x: cx + p.x, y: cy + p.y, z: cz + top, data: { act: 'resize', id: n.id, ax, ay, cursor } });
    }
    if (n.kind !== 'group') {
      for (const [sx, sy] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) {
        const axis = turn(sx * t.width / 2, sy * t.height / 2, angle);
        const q = r.planeToScreen(cx + axis.x, cy + axis.y, cz + top);
        const scale = 1 + 36 / Math.max(1, Math.hypot(q.x - center.x, q.y - center.y));
        const x = cx + axis.x * scale, y = cy + axis.y * scale;
        const screen = r.planeToScreen(x, y, cz + top);
        if (screen.x < 16 || screen.x > host.clientWidth - 16 || screen.y < 16 || screen.y > host.clientHeight - 62) continue;
        out.push({ key: 'rot', cls: 'h-rot', x, y, z: cz + top, data: { act: 'rotate', id: n.id } });
        break;
      }
    }
    // the icon can be dragged to another spot on the block, and resized from its corner
    const ia = n.icon && n.kind !== 'group' ? r.iconAnchor?.(n.id) : null;
    // Only two small grips at the icon's corners: the middle of the block must still drag the
    // block itself (the icon usually sits right there).
    // Small on screen (zoomed out): grips are pushed out so the block's middle stays free; tiny: none.
    const iconPx = ia ? ia.size * r.view.zoom : 0;
    if (ia && iconPx >= 8) {
      const half = Math.max(ia.size / 2 + 3, 19 / Math.max(.05, r.view.zoom));
      const tl = turn(-half, -half, angle), br = turn(half, half, angle);
      out.push({ key: 'icon', cls: 'h-icon', x: ia.x + tl.x, y: ia.y + tl.y, z: ia.z, data: { act: 'icon', id: n.id } });
      out.push({ key: 'icon-size', cls: 'h-icon-size', x: ia.x + br.x, y: ia.y + br.y, z: ia.z, data: { act: 'iconsize', id: n.id } });
    }
  }
  // edge handles
  if (edges.length === 1 && !nodes.length && !pg.layers.find((layer) => layer.id === edges[0].layerId)?.locked) {
    const ed = edges[0], route = r.routeOf(ed.id);
    if (route && route.length > 1) {
      const zs = r.connectorHeight(ed.source.nodeId), zt = r.connectorHeight(ed.target.nodeId);
      out.push({ key: 'es', cls: 'h-end', ...route[0], z: zs, data: { act: 'end', id: ed.id, end: 'source' } }, { key: 'et', cls: 'h-end', ...route[route.length - 1], z: zt, data: { act: 'end', id: ed.id, end: 'target' } });
      const ctrl = ed.waypoints.length ? [route[0], ...ed.waypoints, route[route.length - 1]] : simplify(route);
      ed.waypoints.forEach((p, i) => out.push({ key: 'w' + i, cls: 'h-wp' + (waypointSelection?.indices.has(i) ? ' on' : ''), ...p, z: r.edgeElevationAt(ed.id, p), data: { act: 'wp', id: ed.id, i } }));
      if (ed.router !== 'curved') for (let i = 0; i < ctrl.length - 1; i++) {
        const a = ctrl[i], b = ctrl[i + 1]; if (Math.hypot(a.x - b.x, a.y - b.y) * r.view.zoom < 40) continue;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        out.push({ key: 'm' + i, cls: 'h-mid', ...m, z: r.edgeElevationAt(ed.id, m), data: { act: 'mid', id: ed.id, i, px: m.x, py: m.y } });
      }
    }
  }
  return out;
}

/** Create / move / remove the handle elements in the overlay. */
export function renderHandles(overlay: HTMLDivElement, handleEls: Map<string, HTMLDivElement>, r: SceneRenderer, out: Handle[]) {
  const seen = new Set<string>();
  for (const h of out) {
    let el = handleEls.get(h.key);
    if (!el) { el = document.createElement('div'); overlay.appendChild(el); handleEls.set(h.key, el); }
    el.className = 'h ' + h.cls;
    for (const k of Object.keys(el.dataset)) delete el.dataset[k];
    for (const [k, v] of Object.entries(h.data)) el.dataset[k] = String(v);
    el.style.cursor = String(h.data.cursor ?? '');
    el.title = h.data.act === 'icon' ? t('Drag to move the icon') : h.data.act === 'iconsize' ? t('Drag to resize the icon') : h.data.act === 'wp' ? 'Shift-click to select multiple bend points' : h.data.act === 'rotate' ? 'Drag to rotate · Shift snaps to 15°' : h.data.act === 'resize' ? 'Drag to resize · Shift keeps proportions' : '';
    const p = r.planeToScreen(h.x, h.y, h.z);
    el.style.transform = `translate(${p.x - 15}px, ${p.y - 15}px)${h.rot != null ? ` rotate(${h.rot}rad)` : ''}`;
    seen.add(h.key);
  }
  for (const [k, el] of handleEls) if (!seen.has(k)) { el.remove(); handleEls.delete(k); }
}

/** Hovering a block: a live preview of the page it links to, else its tooltip (or the hovered table row's). */
export function showHoverInfo(e: PointerEvent, pg: DiagramPage, hit: ReturnType<SceneRenderer['pick']>, id: Id | undefined, hovered: DiagramNode | undefined, col: string | undefined) {
  const n = hit.nodeId ? pg.nodes.find((x) => x.id === hit.nodeId) : undefined, ed = hit.edgeId ? pg.edges.find((x) => x.id === hit.edgeId) : undefined;
  // a block that opens another page (sub-process): a small live preview of that page instead of
  // the plain tooltip (SubPeek in the UI shows it after a short pause)
  const linkNode = n?.link ? n : id ? pg.nodes.find((x) => x.id === id && x.link) : undefined;
  const peekPage = linkNode ? linkedPageId(linkNode.link, st().doc.pages) : undefined;
  if (peekPage && peekPage !== pg.id && st().tool === 'select' && !st().editingId) {
    window.dispatchEvent(new CustomEvent('isodraw:peek', { detail: { nodeId: linkNode!.id, pageId: peekPage, x: e.clientX, y: e.clientY, tip: linkNode!.tooltip } }));
    window.dispatchEvent(new CustomEvent('isodraw:tooltip', { detail: null }));
    return;
  }
  window.dispatchEvent(new CustomEvent('isodraw:peek', { detail: null }));
  const source = liveSnapshot(st()) ?? st().doc.dataSnapshot;
  const column = col && hovered?.columns?.find((c) => c.name === col);
  const columnTip = column ? [`${column.name}: ${column.type}${column.pk ? ' · PK' : ''}${column.fk ? ` · FK → ${column.fk}` : ''}${column.notNull && !column.pk ? ' · not null' : ''}${column.unique && !column.pk ? ' · unique' : ''}${column.increment ? ' · increment' : ''}`,
    column.default !== undefined ? `default: ${column.default}` : '', column.check ? `check: ${column.check}` : '', column.enumValues ? `enum: ${column.enumValues.join(', ')}` : '',
    ...Object.entries(column.props ?? {}).map(([k, v]) => `${k}: ${v}`), column.note ?? ''].filter(Boolean).join('\n') : undefined;
  // no tooltip over a label being edited (it would cover the editor)
  const tip = st().editingId ? undefined : columnTip ?? (n && resolveBoundNode(n, source).tooltip) ?? (ed && resolveBoundEdge(ed, source).tooltip);
  window.dispatchEvent(new CustomEvent('isodraw:tooltip', { detail: tip ? { text: tip, x: e.clientX, y: e.clientY, link: n?.link } : null }));
}
