/**
 * The per-draw DOM label pass of the scene renderer: culling far labels, placing table faces and
 * connector labels with their projected matrices, the title collision layout, and the
 * "broken text" report (labelIssues). The renderer decides when a pass runs; these do the work.
 */
import * as THREE from 'three';
import type { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import type { DiagramPage, Id, Rect, Vec2 } from '../../core/types';
import { placeTitle, projectedBox, projectedFaceMatrix } from '../labelLayout';
import { projectedTableMatrix, projectedTableBounds, tableInViewport } from '../tableLod';
import { S } from '../shapes3d';
import type { EdgeEntry, NodeEntry, RenderState } from './common';
import { labelQuad, penetration } from './screenMath';

/** Plane (px) → host-relative screen px: the renderer itself (its planeToScreen). */
export interface Projector { planeToScreen(x: number, y: number, z?: number): Vec2 }

/** v1.36: the view is turning between 2D and 3D. Labels outside a block are placed by a different
 *  rule in each mode (a screen slot in 2D, a point on the ground in 3D); instead of jumping, each one
 *  glides from where it was, relative to its block (`from`), to where the new mode puts it, in step
 *  with the camera (`p`: 0 at the switch, 1 when the camera is there). `delta` is the gap measured on
 *  the first pass after the switch, shrinking to nothing. */
export interface ModeTurn { p: number; from: Map<Id, Vec2>; delta: Map<Id, Vec2> }

/** On big diagrams, labels whose anchor is well outside the viewport are hidden (display:none
 *  via CSS2DObject.visible), so the browser only lays out and paints the ones on screen.
 *  A ~400 px margin keeps long labels that start off-screen visible. */
export function cullLabels(nodes: Map<Id, NodeEntry>, edges: Map<Id, EdgeEntry>, camera: THREE.Camera, viewportWidth: number, viewportHeight: number, p: THREE.Vector3) {
  const objs: CSS2DObject[] = [];
  for (const n of nodes.values()) { if (n.label) { if (n.labelMode !== 'table') objs.push(n.label); } if (n.badge) objs.push(n.badge); }
  for (const e of edges.values()) if (e.label) objs.push(e.label);
  if (objs.length < 150) { for (const o of objs) o.visible = true; return; }
  const mx = 1 + 800 / Math.max(1, viewportWidth), my = 1 + 800 / Math.max(1, viewportHeight);
  for (const o of objs) {
    o.getWorldPosition(p).project(camera);
    o.visible = Math.abs(p.x) <= mx && Math.abs(p.y) <= my;
  }
}

/** Table faces have a fixed affine projection. Three projected points give
 * both the transform and exact bounds; no DOM measurement or 8-corner pass. */
export function layoutTableLabels(nodes: Map<Id, NodeEntry>, camera: THREE.Camera, viewportWidth: number, viewportHeight: number, p: THREE.Vector3, full = false) {
  for (const n of nodes.values()) {
    const size = n.tableSize, label = n.label;
    if (!size || !label) continue;
    const el = label.element.firstElementChild as HTMLElement | undefined;
    if (!el) continue;
    const project = (x: number, y: number): Vec2 => {
      p.set(x * S, n.top + .01, y * S).applyMatrix4(n.group.matrixWorld).project(camera);
      return { x: (p.x + 1) * viewportWidth / 2, y: (1 - p.y) * viewportHeight / 2 };
    };
    const center = project(0, 0), x = project(1, 0), y = project(0, 1);
    const bounds = projectedTableBounds(center, x, y, size.x, size.y);
    n.tableBounds = bounds;
    label.visible = full || tableInViewport(bounds, viewportWidth, viewportHeight, 384);
    if (!label.visible) continue;
    const transform = projectedTableMatrix(center, x, y);
    if (n.tableMatrix !== transform) { el.style.transform = transform; n.tableMatrix = transform; }
  }
}

export function layoutEdgeLabels(edges: Map<Id, EdgeEntry>, mode: RenderState['mode'], zoom: number, view: Projector) {
  for (const edge of edges.values()) {
    const el = edge.label?.element.firstElementChild as HTMLElement | undefined;
    if (!el) continue;
    if (mode === '2d') { el.style.transform = ''; continue; }
    // The connector is already anchored in 3D at the midpoint of its
    // routed path. Project the same X/Z basis used by shape-face labels;
    // translating or rotating the camera now changes orientation only.
    const anchor = edge.label!.getWorldPosition(new THREE.Vector3());
    const origin = view.planeToScreen(anchor.x / S, anchor.z / S, anchor.y / S);
    const x = view.planeToScreen(anchor.x / S + 1, anchor.z / S, anchor.y / S);
    const y = view.planeToScreen(anchor.x / S, anchor.z / S + 1, anchor.y / S);
    el.style.transform = projectedFaceMatrix(origin, x, y, zoom);
  }
}

/** The title pass proper (after layoutTitles decided it must run): face / badge matrices, auto-fit
 *  text, and collision-free slots for external titles in 2D. `host`: the canvas' client rect. */
export function placeTitles(s: RenderState, nodes: Map<Id, NodeEntry>, edges: Map<Id, EdgeEntry>, labelLayer: HTMLElement, host: DOMRect, zoom: number, view: Projector, turn?: ModeTurn) {
  const rectOf = (el: Element): Rect => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x - host.x, y: rect.y - host.y, width: rect.width, height: rect.height };
  };
  /** the translate to apply: the mode's own (tx, ty), plus what is left of the glide from the old place */
  const glide = (id: Id, el: HTMLElement, tx: number, ty: number, origin: Vec2): Vec2 => {
    if (!turn) return { x: tx, y: ty };
    let d = turn.delta.get(id);
    if (!d) {
      const from = turn.from.get(id);
      if (!from) return { x: tx, y: ty };
      el.style.translate = `${tx}px ${ty}px`;
      const r = rectOf(el);
      d = { x: from.x - (r.x + r.width / 2 - origin.x), y: from.y - (r.y + r.height / 2 - origin.y) };
      turn.delta.set(id, d);
    }
    const k = 1 - turn.p;
    return { x: tx + d.x * k, y: ty + d.y * k };
  };
  const reserved = Array.from(labelLayer.querySelectorAll('.badge, .elbl'))
    .filter((el) => el.parentElement?.style.display !== 'none').map(rectOf);
  const solid: { id: Id; rect: Rect }[] = [];
  const titles: { id: Id; box: Rect; body: Rect; el: HTMLElement; mode: 'below' | 'above'; offset: Vec2; origin: Vec2 }[] = [];
  for (const n of s.page.nodes) {
    const entry = nodes.get(n.id);
    if (!entry) continue;
    if (entry.labelMode === 'table' && entry.tableBounds) {
      if (entry.label?.visible) { solid.push({ id: n.id, rect: entry.tableBounds }); reserved.push(entry.tableBounds); }
      continue;
    }
    const wrap = entry.label?.element, el = wrap?.firstElementChild as HTMLElement | undefined;
    const t = n.transform, points: Vec2[] = [];
    for (const a of [-1, 1]) for (const b of [-1, 1]) for (const height of [0, entry.top]) {
      const p = new THREE.Vector3(a * t.width * S / 2, height, b * t.height * S / 2).applyMatrix4(entry.group.matrixWorld);
      points.push(view.planeToScreen(p.x / S, p.z / S, p.y / S));
    }
    const body = projectedBox(points);
    if (n.kind !== 'container' && n.kind !== 'swimlane' && n.kind !== 'text') solid.push({ id: n.id, rect: body });
    if (!el || !entry.labelMode) continue;
    // CSS labels are the dominant DOM cost on large pages. Keep nearby
    // labels mounted for a smooth pan, but do not paint distant ones.
    const margin = 280;
    const outside = body.x + body.width < -margin || body.y + body.height < -margin
      || body.x > host.width + margin || body.y > host.height + margin;
    if (wrap) wrap.style.visibility = outside ? 'hidden' : '';
    if (entry.badge) entry.badge.element.style.visibility = outside ? 'hidden' : '';
    if (outside) continue;
    // a table stays readable while one of its cells is edited (the editor sits over that cell)
    const editingHere = n.id === s.editingId && n.kind !== 'table';
    el.style.visibility = editingHere ? 'hidden' : '';
    if (editingHere) continue;
    if (wrap?.style.display === 'none') continue;
    // CSS2DRenderer projects only the anchor. Content painted on the top
    // face must use that same projected basis: rotate-only labels stay full
    // screen size when the face becomes narrow at a grazing camera angle.
    const angle = (n.textStyle.rotation ?? 0) * Math.PI / 180;
    const projectLocal = (x: number, y: number) => {
      const p = new THREE.Vector3(x * S, entry.top + .01, y * S).applyMatrix4(entry.group.matrixWorld);
      return view.planeToScreen(p.x / S, p.z / S, p.y / S);
    };
    const origin = projectLocal(0, 0), xAxis = projectLocal(Math.cos(angle), Math.sin(angle));
    const direction = Math.atan2(xAxis.y - origin.y, xAxis.x - origin.x);
    const rotation = `rotate(${Number.isFinite(direction) ? direction : 0}rad)`;
    const badge = entry.badge?.element.firstElementChild as HTMLElement | undefined;
    const yAxis = projectLocal(-Math.sin(angle), Math.cos(angle));
    const faceMatrix = projectedFaceMatrix(origin, xAxis, yAxis, zoom);
    if (badge) badge.style.transform = s.mode === '3d' ? faceMatrix : rotation + ' translateY(-118%)';
    const placement = s.mode === '3d' || el.classList.contains('face-inside') || entry.labelMode === 'header' ? '' : el.classList.contains('card') ? ' translateX(50%)'
      : entry.labelMode === 'below' ? ' translateY(calc(10px * var(--z, 1)))'
      : entry.labelMode === 'above' ? ' translateY(calc(-100% - 8px * var(--z, 1)))' : '';
    // External labels use the same planar projection as labels on the face.
    // Rotating a full-sized DOM pill around its anchor produces the tall,
    // screen-space strips seen beside cylinders at side camera angles.
    el.style.transform = s.mode === '3d' ? faceMatrix : rotation + placement;
    if ((n.textStyle.autoFit || n.kind === 'shape') && n.textStyle.position === 'inside') {
      const signature = [zoom, t.width, t.height].map((value) => value.toFixed(2)).join(':');
      if (el.dataset.fit !== signature) {
        el.dataset.fit = signature;
        const max = el.classList.contains('compact-card') ? Math.min(n.textStyle.fontSize, 11) : n.textStyle.fontSize;
        const limit = Math.max(1, (s.mode === '3d' ? t.height * zoom : Math.min(t.height * zoom, body.height)) - 6 * zoom);
        const overflows = () => el.classList.contains('face-inside') ? el.scrollHeight > el.clientHeight + 1 : el.offsetHeight > limit;
        let lo = Math.min(6, max), hi = max;
        el.style.setProperty('--fs', String(hi));
        if (overflows()) {
          for (let i = 0; i < 8; i++) {
            const middle = (lo + hi) / 2;
            el.style.setProperty('--fs', String(middle));
            if (!overflows()) lo = middle;
            else hi = middle;
          }
          el.style.setProperty('--fs', String(lo));
        }
      }
    }
    // Inside labels and headers are part of the shape. Only external labels can move.
    if (entry.labelMode !== 'above' && entry.labelMode !== 'below') {
      reserved.push(rectOf(el));
      continue;
    }
    const labelOffset = new THREE.Vector3((n.textStyle.offsetX ?? 0) * S, 0, (n.textStyle.offsetY ?? 0) * S).applyMatrix4(entry.group.matrixWorld);
    const groupOrigin = entry.group.matrixWorld.elements;
    const projected = view.planeToScreen(labelOffset.x / S, labelOffset.z / S, labelOffset.y / S);
    const projectedOrigin = view.planeToScreen(groupOrigin[12] / S, groupOrigin[14] / S, groupOrigin[13] / S);
    const offset = { x: projected.x - projectedOrigin.x, y: projected.y - projectedOrigin.y };
    if (s.mode === '3d') {
      // Collision avoidance chooses a different screen slot as the camera
      // moves. In 3D the title instead stays at its model-space anchor.
      const g = glide(n.id, el, offset.x, offset.y, projectedOrigin);
      el.dataset.titleX = String(g.x); el.dataset.titleY = String(g.y);
      el.style.translate = `${g.x}px ${g.y}px`;
      reserved.push(rectOf(el));
      continue;
    }
    const box = rectOf(el);
    // Remove the previous screen offset from measurements without disturbing text rotation.
    box.x -= Number(el.dataset.titleX ?? 0);
    box.y -= Number(el.dataset.titleY ?? 0);
    if (box.width && box.height) titles.push({ id: n.id, box, body, el, mode: entry.labelMode, offset, origin: projectedOrigin });
  }
  if (!titles.length) return;
  const segments: [Vec2, Vec2][] = [];
  for (const edge of edges.values()) {
    const pts = edge.pts.map((p) => view.planeToScreen(p.x / S, p.z / S, p.y / S));
    for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1], pts[i]]);
  }
  for (const { id, box, body, el, mode, offset, origin } of titles) {
    const obstacles = solid.filter((item) => item.id !== id).map((item) => item.rect);
    // A label the user has placed by hand stays exactly where they put it:
    // nearest slot + their offset, no collision avoidance fighting the drag.
    const pinned = offset.x !== 0 || offset.y !== 0;
    const gap = 5 * zoom;
    const placed = pinned
      ? { x: body.x + (body.width - box.width) / 2, y: mode === 'below' ? body.y + body.height + gap : body.y - box.height - gap, width: box.width, height: box.height }
      : placeTitle(box, body, mode, obstacles, reserved, segments, zoom);
    placed.x += offset.x; placed.y += offset.y;
    const g = glide(id, el, placed.x - box.x, placed.y - box.y, origin);
    el.dataset.titleX = String(g.x); el.dataset.titleY = String(g.y);
    el.style.translate = `${g.x}px ${g.y}px`;
    reserved.push(placed);
  }
}

/**
 * What the person would see as broken text right now (current page, current zoom): text that
 * spills out of its shape, and labels painted over each other. Labels on a 3D face are skewed
 * parallelograms, so they are compared by their real outline, not their bounding boxes.
 */
export function findLabelIssues(page: DiagramPage | undefined, nodes: Map<Id, NodeEntry>, zoom: number): { id: Id; ids: Id[]; text: string; params: Record<string, string> }[] {
  const quads: { id: Id; q: Vec2[]; parents: Set<Id> }[] = [];
  const issues: { id: Id; ids: Id[]; text: string; params: Record<string, string> }[] = [];
  const byId = new Map((page?.nodes ?? []).map((n) => [n.id, n]));
  const name = (id: Id) => byId.get(id)?.text.title?.trim() || byId.get(id)?.text.subtitle?.trim() || '…';
  for (const node of page?.nodes ?? []) {
    const entry = nodes.get(node.id);
    const wrap = entry?.label?.element;
    const el = wrap?.firstElementChild as HTMLElement | undefined;
    if (!entry || !wrap || !el || wrap.style.display === 'none' || wrap.style.visibility === 'hidden' || el.style.visibility === 'hidden') continue;
    if (!el.offsetWidth || !el.offsetHeight || !(el.textContent ?? '').trim()) continue;
    const outside = node.textStyle.position === 'inside' && node.kind !== 'table' && node.kind !== 'text'
      && el.offsetHeight > node.transform.height * zoom + 1;
    if (outside) issues.push({ id: node.id, ids: [node.id], text: 'The text of “{a}” does not fit. Turn on Auto-fit or make the shape longer.', params: { a: name(node.id) } });
    const parents = new Set<Id>();
    for (let p = node.parentId; p && !parents.has(p); p = byId.get(p)?.parentId) parents.add(p);
    quads.push({ id: node.id, q: labelQuad(wrap, el), parents });
  }
  for (let i = 0; i < quads.length; i++) for (let j = i + 1; j < quads.length; j++) {
    const a = quads[i], b = quads[j];
    if (penetration(a.q, b.q) <= 3) continue;
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    issues.push({ id: second.id, ids: [first.id, second.id], text: 'The labels of “{a}” and “{b}” overlap. Change the label position or move the shapes apart.', params: { a: name(second.id), b: name(first.id) } });
  }
  return issues;
}
