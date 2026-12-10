import { liveSnapshot } from '../state/liveData';
import { t } from '../i18n';
import { resolveBoundEdge, resolveBoundNode } from '../core/bindings';
/**
 * Pointer interaction state machine.
 * States: idle · panning · pinch · marquee · dragging · resizing · rotating · connecting ·
 *         reconnecting · waypoint · creating
 * Every gesture is a history transaction: begin on pointerdown, preview while moving,
 * commit on pointerup, cancel on Escape / window blur / unmount (no history entry).
 * Handles are plain DOM elements positioned every frame from the camera projection.
 */
import { boundsOf, createEdge, createNode, portPosition, isNodeLocked, isNodeVisible, selectionRoot } from '../core/model';
import { addEdge, addNodes, dropInto, moveNodes, reconnectEdge, resizeNode, rotateNodes, setCollapsed, setWaypoints, updateEdges, updateNodes } from '../core/ops';
import { anchorFor, buildRouteContext, parsePerimeterPort, routeEdge, simplify } from '../core/routing';
import type { DiagramNode, Id, Rect, Vec2 } from '../core/types';
import type { SceneRenderer } from '../render/SceneRenderer';
import { projectedPerimeterPort } from './projectedPort';
import { linkedPageId } from '../core/subdiagram';
import { visibleTableColumns, tableLayout, resizeTableHeight } from '../core/tableLayout';
import { addShape, connect, followLink, startComment } from '../state/actions';
import { currentPage, useEditor, type Tool } from '../state/store';

export interface ControllerCallbacks {
  contextMenu(clientX: number, clientY: number, target: { nodeId?: Id; edgeId?: Id; point: Vec2 }): void;
  pickImage(at: Vec2): void;
  /** `column`: the table row that was double-clicked (undefined: the title) */
  editLabel(id: Id, column?: string): void;
  closeCanvasMenus?(): void;
  quickAdd(clientX: number, clientY: number, at: Vec2, link?: { from: Id; port?: string; edge?: Id }): void;
}

type State =
  | { k: 'idle' }
  | { k: 'panning'; last: Vec2 }
  | { k: 'modifier-click'; id: Id; selected: boolean; link?: string; start: Vec2; moved: boolean }
  | { k: 'pinch'; d0: number; z0: number; mid: Vec2 }
  | { k: 'marquee'; sx: number; sy: number; ex: number; ey: number; add: boolean; base: Set<Id> }
  | { k: 'dragging'; ids: Id[]; lead: Id; start: Vec2; applied: Vec2; moved: boolean; hit: Id; elev: number; modifier?: { selected: boolean; link?: string } }
  | { k: 'resizing'; id: Id; ax: number; ay: number; r0: Rect; aspect: number; angle: number; elev: number; start: Vec2 }
  | { k: 'rotating'; id: Id; c: Vec2; elev: number; offset: number }
  | { k: 'icon'; id: Id; mode: 'move' | 'size'; elev: number; start: Vec2; c: Vec2; ox: number; oy: number; s0: number; d0: number; angle: number; moved: boolean }
  | { k: 'connecting'; from: Id; port?: string; moved: boolean; sx: number; sy: number; choose?: boolean }
  | { k: 'reconnecting'; edge: Id; end: 'source' | 'target'; moved: boolean }
  | { k: 'waypoint'; edge: Id; index: number; moved: boolean; start: Vec2; elev: number; sx: number; sy: number }
  | { k: 'creating'; tool: Tool; a: Vec2; b: Vec2 }
  | { k: 'freehand'; points: Vec2[] };

interface Handle { key: string; cls: string; x: number; y: number; z: number; rot?: number; data: Record<string, string | number> }

const turn = (x: number, y: number, angle: number): Vec2 => ({
  x: x * Math.cos(angle) - y * Math.sin(angle),
  y: x * Math.sin(angle) + y * Math.cos(angle)
});
const SHAPE_FOR_TOOL: Partial<Record<Tool, string>> = { rect: 'rounded', diamond: 'diamond', ellipse: 'ellipse', text: 'text', container: 'container' };
const st = () => useEditor.getState();
const page = () => currentPage(st());

export class InteractionController {
  private s: State = { k: 'idle' };
  private ptrs = new Map<number, Vec2>();
  private overlay: HTMLDivElement;
  private marquee: HTMLDivElement;
  private handleEls = new Map<string, HTMLDivElement>();
  private targetPort?: { nodeId: Id; portId: string };
  private hoverPointer?: { x: number; y: number };
  private lastTap = { id: '', t: 0 };
  private longPress = 0;
  private space = false;
  private moveModifier = false;
  private moveGesture = false;
  private unsub: (() => void)[] = [];

  constructor(private host: HTMLElement, private r: SceneRenderer, private cb: ControllerCallbacks) {
    this.overlay = document.createElement('div'); this.overlay.className = 'handles'; host.appendChild(this.overlay);
    this.marquee = document.createElement('div'); this.marquee.className = 'marquee'; this.marquee.hidden = true; host.appendChild(this.marquee);
    const on = <K extends keyof HTMLElementEventMap>(el: HTMLElement | Window, ev: K, fn: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => { el.addEventListener(ev, fn as EventListener, opt); this.unsub.push(() => el.removeEventListener(ev, fn as EventListener, opt)); };
    on(host, 'pointerdown', (e) => this.down(e));
    on(host, 'pointermove', (e) => this.move(e));
    on(host, 'pointerup', (e) => this.up(e));
    on(host, 'pointercancel', (e) => this.up(e));
    on(host, 'lostpointercapture', (e) => { if (this.rdrag?.pointerId === e.pointerId) this.finishOrbit(false); if (this.moveGesture && this.ptrs.has(e.pointerId)) this.cancel(); });
    // Capture is occasionally released by a native or custom context menu.
    on(window, 'pointerup', (e) => { if (this.rdrag?.pointerId === e.pointerId && !(e.buttons & this.orbitButtonMask())) this.finishOrbit(true); });
    on(host, 'wheel', (e) => this.wheel(e), { passive: false });
    // Right button: drag = orbit (3D), click = context menu. contextmenu fires on press (macOS/Linux)
    // or on release (Windows), so the menu opens only once we know the button did not drag.
    on(host, 'contextmenu', (e) => {
      if (e.target !== host && e.target !== this.r.gl.domElement && !(e.target as HTMLElement).closest('.h')) return;
      e.preventDefault();
      if (this.moveOnly || performance.now() < this.suppressMenuUntil) return;
      if ((e as PointerEvent).pointerType === 'touch' || st().present || st().editingId) return;
      if (this.rdrag) { this.rdrag.pending = { x: e.clientX, y: e.clientY }; return; }
      if (this.rightMoved) { this.rightMoved = false; return; }
      this.openMenu(e.clientX, e.clientY);
    });
    on(host, 'dblclick', (e) => this.dbl(e));
    // the pointer left the canvas (onto a panel, out of the window): nothing is hovered any more —
    // otherwise the last shape (or a whole container) stayed raised in 3D
    on(host, 'pointerleave', (e) => {
      if ((e as PointerEvent).pointerType !== 'mouse' || this.s.k !== 'idle' || !st().hover) return;
      this.hoverPointer = undefined;
      st().set({ hover: undefined, hoverCol: undefined });
    });
    on(window, 'blur', () => { this.space = false; this.moveModifier = false; this.cancel(); });
    on(window, 'keydown', (e) => {
      if (e.key !== ' ' || isTyping(e) || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]')) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('button, a') && !target.closest('.pg, .ctx') && !host.matches(':hover')) return;
      e.preventDefault();
      this.space = true;
      this.syncMoveMode();
      host.style.cursor = 'grab';
    });
    on(window, 'keyup', (e) => { if (e.key === ' ' && this.space) { e.preventDefault(); this.space = false; this.syncMoveMode(); host.style.cursor = this.moveOnly ? 'move' : ''; } });
    const modifierKey = (e: KeyboardEvent) => {
      if (e.key !== 'Control' && e.key !== 'Meta') return;
      if (e.type === 'keydown' && (isTyping(e) || (e.target as HTMLElement | null)?.closest?.('[role="dialog"]'))) return;
      this.moveModifier = e.ctrlKey || e.metaKey;
      if (this.moveModifier && this.s.k === 'dragging' && st().tool === 'select') this.moveGesture = true;
      this.syncMoveMode();
    };
    on(window, 'keydown', modifierKey, { capture: true });
    on(window, 'keyup', modifierKey, { capture: true });
    this.unsub.push(r.onFrame(() => this.updateHandles()));
  }

  private suppressMenuUntil = 0;
  /** Modifier is temporary UI state, never saved in the diagram or shared with collaborators. */
  private get moveOnly() {
    const s = st();
    return !s.present && !s.readOnly && s.tool === 'select' && !this.space &&
      (this.moveGesture || (this.moveModifier && ['idle', 'dragging', 'marquee'].includes(this.s.k)));
  }
  private syncMoveMode() {
    const on = this.moveOnly;
    const changed = this.host.classList.contains('shape-move-only') !== on;
    this.host.classList.toggle('shape-move-only', on);
    if (!changed) return;
    if (on) {
      if (this.host.matches(':hover') || this.host.contains(document.activeElement)) this.cb.closeCanvasMenus?.();
      this.hoverPointer = undefined;
      if (st().hover || st().hoverCol) st().set({ hover: undefined, hoverCol: undefined });
      window.dispatchEvent(new CustomEvent('isodraw:peek', { detail: null }));
      window.dispatchEvent(new CustomEvent('isodraw:tooltip', { detail: null }));
    }
    this.host.style.cursor = on ? 'move' : this.space ? 'grab' : '';
    this.r.invalidate();
  }
  dispose() { this.moveModifier = false; this.cancel(); this.unsub.forEach((f) => f()); this.overlay.remove(); this.marquee.remove(); }

  /** Escape / blur: abort the gesture and restore the document without a history entry. */
  cancel() {
    const k = this.s.k;
    this.s = { k: 'idle' };
    this.moveGesture = false;
    this.marquee.hidden = true;
    this.r.showGuides([]); this.r.showPreview(null);
    clearTimeout(this.longPress);
    st().set({ dropTarget: undefined });
    this.targetPort = undefined;
    if (['dragging', 'resizing', 'rotating', 'waypoint', 'reconnecting'].includes(k)) st().cancel();
    this.ptrs.clear(); this.finishOrbit(false);
    this.syncMoveMode();
    this.host.style.cursor = this.moveOnly ? 'move' : '';
    return k !== 'idle';
  }

  get busy() { return !!this.rdrag || this.s.k !== 'idle'; }
  private rdrag: { pointerId: number; sx: number; sy: number; az0: number; el0: number; moved: boolean; pending?: { x: number; y: number }; button: number } | null = null;
  private rightMoved = false;
  /** an Alt/⌥ press on a linked shape: followed on release if the pointer did not move (v1.37.4) */
  private altLink: { link: string; x: number; y: number; pointerId: number } | null = null;
  private orbitButtonMask() { return this.rdrag?.button === 2 ? 2 : 1; }
  private finishOrbit(openPending: boolean) {
    const drag = this.rdrag;
    if (!drag) return;
    this.rdrag = null;
    this.rightMoved = openPending && drag.button === 2 && drag.moved && !drag.pending;
    this.host.style.cursor = '';
    if (openPending && drag.pending && !drag.moved) this.openMenu(drag.pending.x, drag.pending.y);
  }
  private openMenu(x: number, y: number) {
    if ((document.elementFromPoint(x, y) as HTMLElement | null)?.closest('.h')) return;
    this.cb.contextMenu(x, y, this.r.pick(x, y));
  }

  /* ------------------------------------------------------------------ pointer down */

  private down(e: PointerEvent) {
    const target = e.target as HTMLElement;
    this.moveModifier = e.ctrlKey || e.metaKey;
    this.syncMoveMode();
    const oldHandle = target.closest<HTMLElement>('.h');
    const moving = this.moveOnly && e.button === 0;
    const handle = moving ? null : oldHandle;
    if (!handle && target !== this.r.gl.domElement && !(moving && (oldHandle || target.closest('.lbl, .badge, .stb')))) return;
    if (st().editingId) (document.activeElement as HTMLElement | null)?.blur();
    e.preventDefault();
    this.host.focus({ preventScroll: true });
    try { this.host.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const editor = st();
    const hit = this.r.pick(e.clientX, e.clientY, moving || editor.tool === 'connect' || editor.present);
    // touch screens have no hover: a short tap on a block that opens another page shows its preview
    this.tapProbe = e.pointerType !== 'mouse' && !handle && hit.nodeId && this.ptrs.size <= 1 ? { x: e.clientX, y: e.clientY, at: performance.now(), nodeId: hit.nodeId } : null;
    // maintenance freeze: the drawing can be moved around, nothing else (no selection, links, menus)
    if (editor.readOnly && (editor.readOnlyReason || editor.roomLocked)) {
      if (e.button === 0 || e.button === 1) { this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.startPan(e); }
      return;
    }
    // v1.37.4: Alt/⌥+click on a linked shape follows its link (sub-diagram page, web or mail link); Ctrl/⌘+click
    // selects, as on every other shape. Followed on release without a drag: Alt+drag still orbits the 3D view.
    this.altLink = null;
    if (e.button === 0 && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !handle && hit.nodeId && !editor.present) {
      const linked = currentPage(editor).nodes.find((n) => n.id === hit.nodeId)?.link;
      if (linked) {
        this.altLink = { link: linked, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
        // 2D: nothing else starts (no selection change, no drag); 3D: the orbit below starts as usual
        if (editor.mode !== '3d') { this.host.style.cursor = 'pointer'; return; }
      }
    }
    // Clear selection on the first blank click, including when that click also
    // begins orbiting the 3D canvas or completes text editing.
    // (not while Space is held: Space + drag pans and keeps what is selected)
    if (e.button === 0 && editor.tool === 'select' && !handle && !hit.nodeId && !hit.edgeId && !this.space
      && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      if (editor.selection.size) editor.select([]);
      editor.set({ hover: undefined });
    }
    const blankOrbit = editor.tool === 'select' && !hit.nodeId && !hit.edgeId
      && !e.shiftKey && !e.ctrlKey && !e.metaKey && this.host.classList.contains('orbit-active');
    const leftOrbit = e.button === 0 && !this.space && editor.mode === '3d' && !handle
      && (e.altKey || blankOrbit);
    if ((e.button === 2 && e.pointerType !== 'touch') || leftOrbit) {
      if (this.s.k !== 'idle') { this.cancel(); return; }
      this.rightMoved = false;
      this.rdrag = { pointerId: e.pointerId, button: e.button, sx: e.clientX, sy: e.clientY, az0: this.r.view.az, el0: this.r.view.el, moved: false };
      return;
    }
    this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.ptrs.size === 2) {
      if (this.s.k !== 'idle' && this.s.k !== 'panning') this.cancel();
      const [a, b] = [...this.ptrs.values()];
      this.s = { k: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: this.r.view.zoom, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
      return;
    }
    if (this.ptrs.size > 2) return;
    if (handle && !this.space) { this.handleDown(handle, e); return; }
    const tool = st().tool;
    if (e.button === 1 || this.space || tool === 'hand' || (st().present && e.button === 0)) { this.startPan(e); if (st().present) this.presentClick(e); return; }
    if (e.button === 2) return;
    if (st().readOnly) { this.startPan(e); return; }
    const p = hit.point;
    if (e.pointerType === 'touch') this.longPress = window.setTimeout(() => { if (this.s.k === 'dragging' && this.s.moved) return; if (this.s.k === 'dragging') st().cancel(); this.s = { k: 'idle' }; this.cb.contextMenu(e.clientX, e.clientY, hit); }, 520);

    // creation tools: click or drag-to-size on the canvas
    if (tool === 'comment') { startComment(p, hit.nodeId ? selectionRoot(page(), hit.nodeId) : undefined); st().set({ tool: 'select' }); return; }
    if (tool === 'freehand') { this.s = { k: 'freehand', points: [this.r.screenToPlane(e.clientX, e.clientY) ?? p] }; return; }
    if (SHAPE_FOR_TOOL[tool] || tool === 'image') {
      if (tool === 'image') { this.cb.pickImage(p); st().set({ tool: 'select' }); return; }
      this.s = { k: 'creating', tool, a: this.snap(p), b: this.snap(p) };
      return;
    }
    if (tool === 'connect') {
      if (hit.nodeId) { const n = page().nodes.find((x) => x.id === hit.nodeId)!; this.s = { k: 'connecting', from: hit.nodeId, port: this.r.tablePort(n.id, this.nearPort(n, e) ?? this.projectedPort(n, e).portId), moved: false, sx: e.clientX, sy: e.clientY }; return; }
      this.startPan(e); return;
    }
    if (hit.nodeId) {
      const pg = page();
      let id = selectionRoot(pg, hit.nodeId);
      const sel = st().selection;
      // click into a selected group selects the child (draw.io behaviour)
      if (sel.has(id) && id !== hit.nodeId && sel.size === 1 && this.lastTap.id === id) id = hit.nodeId;
      // A modifier click still toggles selection (or opens a link), but only after
      // pointerup proves it was a click. A modifier drag never deselects its lead.
      // (v1.37.4: a link is no longer followed by Ctrl/⌘+click — that is Alt/⌥+click now)
      const modifier = moving ? { selected: sel.has(id), link: undefined } : undefined;
      if (modifier) {
        if (!modifier.selected) st().select([id], 'add');
      } else if (e.shiftKey || e.metaKey || e.ctrlKey) { st().select([id], 'toggle'); if (!st().selection.has(id)) return; }
      else if (!sel.has(id)) st().select([id]);
      const candidates = modifier ? new Set([...st().selection, id]) : st().selection;
      const ids = [...candidates].filter((x) => pg.nodes.some((n) => n.id === x && !isNodeLocked(pg, n) && !n.positionLocked));
      if (!ids.length || (modifier && !ids.includes(id))) {
        if (modifier) {
          this.s = { k: 'modifier-click', id, ...modifier, start: { x: e.clientX, y: e.clientY }, moved: false };
          this.moveGesture = true; this.syncMoveMode();
        }
        return;
      }
      const lead = ids.includes(id) ? id : ids[0];
      const ln = pg.nodes.find((n) => n.id === lead)!;
      const elev = this.r.elevationOf(ln.id);
      const start = this.r.screenToPlane(e.clientX, e.clientY, elev) ?? p;
      st().begin('Move');
      this.s = { k: 'dragging', ids, lead, start, applied: { x: 0, y: 0 }, moved: false, hit: id, elev, modifier };
      this.moveGesture = !!modifier;
      this.syncMoveMode();
      return;
    }
    if (hit.edgeId) {
      if (e.shiftKey || e.metaKey || e.ctrlKey) { st().select([hit.edgeId], 'toggle'); return; }
      st().select([hit.edgeId]);
      this.waypointSelection = undefined;
      // grabbing the body of an edge inserts a waypoint
      const ed = page().edges.find((x) => x.id === hit.edgeId)!;
      const route = this.r.routeOf(ed.id) ?? [];
      const grabbed = this.r.edgePointAtScreen(ed.id, e.clientX, e.clientY);
      const point = grabbed?.point ?? p;
      const elev = grabbed?.elevation ?? this.r.edgeElevationAt(ed.id, point);
      const start = this.r.screenToPlane(e.clientX, e.clientY, elev) ?? point;
      st().begin('Edit waypoints');
      let wps = ed.waypoints.length ? ed.waypoints : simplify(route).slice(1, -1);
      const segIdx = this.r.nearestSegmentOf(ed.id, point);
      const index = ed.waypoints.length ? Math.min(wps.length, Math.max(0, segIdx)) : Math.max(0, Math.min(wps.length, segIdx));
      wps = [...wps]; wps.splice(index, 0, point);
      this.s = { k: 'waypoint', edge: ed.id, index, moved: false, start, elev, sx: e.clientX, sy: e.clientY };
      this.pendingWaypoints = wps;
      if (this.tap(ed.id)) { st().cancel(); this.s = { k: 'idle' }; this.cb.editLabel(ed.id); }
      return;
    }
    // empty canvas (shapes are added from the library, the toolbar or the right-click menu)
    if (!(e.shiftKey || e.metaKey || e.ctrlKey) && st().selection.size) st().select([]);
    if (e.pointerType === 'touch') this.startPan(e);
    else this.s = { k: 'marquee', sx: e.clientX, sy: e.clientY, ex: e.clientX, ey: e.clientY, add: e.shiftKey || e.metaKey || e.ctrlKey, base: new Set(st().selection) };
  }
  private pendingWaypoints: Vec2[] | null = null;
  private waypointSelection?: { pageId: Id; edge: Id; indices: Set<number> };

  private handleDown(el: HTMLElement, e: PointerEvent) {
    const d = el.dataset, pg = page();
    // Alt/⌥+click opens a block's link even when a connection dot sits under the pointer
    if ((d.act === 'port' || d.act === 'arrow') && e.button === 0 && e.altKey && !e.ctrlKey && !e.metaKey && !st().present) {
      const linked = pg.nodes.find((x) => x.id === d.id)?.link;
      if (linked) {
        // followed on release without a drag (see up()); in 3D an Alt+drag from here orbits, as from the block
        this.cancel(); this.altLink = { link: linked, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
        if (st().mode === '3d') { this.rightMoved = false; this.rdrag = { pointerId: e.pointerId, button: 0, sx: e.clientX, sy: e.clientY, az0: this.r.view.az, el0: this.r.view.el, moved: false }; }
        return;
      }
    }
    if (d.act === 'fold') { const n = pg.nodes.find((x) => x.id === d.id); if (n) st().run(setCollapsed(pg.id, [n.id], !n.collapsed)); return; }
    if (d.act === 'arrow') { this.s = { k: 'connecting', from: d.id!, port: d.port ?? d.side, moved: false, sx: e.clientX, sy: e.clientY, choose: true }; return; }
    if (d.act === 'port') { this.s = { k: 'connecting', from: d.id!, port: this.r.tablePort(d.id!, d.port ?? d.side), moved: false, sx: e.clientX, sy: e.clientY, choose: true }; return; }
    if (d.act === 'resize') {
      const n = pg.nodes.find((x) => x.id === d.id); if (!n) return;
      const elev = this.r.topHeight(n.id);
      const start = this.r.screenToPlane(e.clientX, e.clientY, elev); if (!start) return;
      st().begin('Resize');
      this.s = { k: 'resizing', id: n.id, ax: +d.ax!, ay: +d.ay!, r0: { x: n.transform.x, y: n.transform.y, width: n.transform.width, height: n.transform.height }, aspect: n.transform.width / n.transform.height, angle: n.transform.rotation * Math.PI / 180, elev, start };
      return;
    }
    if (d.act === 'icon' || d.act === 'iconsize') {
      const n = pg.nodes.find((x) => x.id === d.id); const ia = n && this.r.iconAnchor?.(n.id); if (!n || !ia) return;
      const p = this.r.screenToPlane(e.clientX, e.clientY, ia.z); if (!p) return;
      st().begin(d.act === 'icon' ? 'Move icon' : 'Resize icon');
      this.s = { k: 'icon', id: n.id, mode: d.act === 'icon' ? 'move' : 'size', elev: ia.z, start: p, c: { x: ia.x, y: ia.y },
        ox: n.iconOffsetX ?? 0, oy: n.iconOffsetY ?? 0, s0: n.iconScale ?? 1, d0: Math.max(4, Math.hypot(p.x - ia.x, p.y - ia.y)),
        angle: n.transform.rotation * Math.PI / 180, moved: false };
      return;
    }
    if (d.act === 'rotate') {
      const n = pg.nodes.find((x) => x.id === d.id); if (!n) return;
      const t = n.transform, c = { x: t.x + t.width / 2, y: t.y + t.height / 2 };
      const elev = this.r.topHeight(n.id), p = this.r.screenToPlane(e.clientX, e.clientY, elev);
      if (!p) return;
      st().begin('Rotate');
      this.s = { k: 'rotating', id: n.id, c, elev, offset: t.rotation - Math.atan2(p.y - c.y, p.x - c.x) * 180 / Math.PI };
      return;
    }
    if (d.act === 'end') { st().begin('Reconnect'); this.s = { k: 'reconnecting', edge: d.id!, end: d.end as 'source' | 'target', moved: false }; return; }
    if (d.act === 'wp' || d.act === 'mid') {
      const ed = pg.edges.find((x) => x.id === d.id); if (!ed) return;
      const index = Number(d.i);
      const selection = this.waypointSelection?.pageId === pg.id && this.waypointSelection.edge === ed.id
        ? this.waypointSelection.indices : new Set<number>();
      if (d.act === 'wp' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
        if (selection.has(index)) selection.delete(index); else selection.add(index);
        this.waypointSelection = { pageId: pg.id, edge: ed.id, indices: selection };
        return;
      }
      if (d.act === 'wp' && this.tap('wp' + d.id + d.i)) { this.waypointSelection = undefined; st().run(setWaypoints(pg.id, ed.id, ed.waypoints.filter((_, i) => i !== +d.i!))); return; }
      st().begin('Edit waypoints');
      const route = this.r.routeOf(ed.id) ?? [];
      let wps = ed.waypoints.length ? [...ed.waypoints] : simplify(route).slice(1, -1);
      if (d.act !== 'wp' || !selection.has(index)) this.waypointSelection = { pageId: pg.id, edge: ed.id, indices: new Set([index]) };
      if (d.act === 'mid') { wps.splice(index, 0, { x: +d.px!, y: +d.py! }); }
      const point = wps[index];
      const elev = this.r.edgeElevationAt(ed.id, point);
      const start = this.r.screenToPlane(e.clientX, e.clientY, elev) ?? point;
      this.pendingWaypoints = wps;
      this.s = { k: 'waypoint', edge: ed.id, index, moved: false, start, elev, sx: e.clientX, sy: e.clientY };
    }
  }

  private startPan(e: PointerEvent) { this.s = { k: 'panning', last: { x: e.clientX, y: e.clientY } }; this.host.style.cursor = 'grabbing'; }

  /* ------------------------------------------------------------------ pointer move */

  private move(e: PointerEvent) {
    if (e.pointerType === 'mouse') {
      this.moveModifier = e.ctrlKey || e.metaKey;
      if (this.moveModifier && this.s.k === 'dragging' && st().tool === 'select') this.moveGesture = true;
      this.syncMoveMode();
    }
    const rd = this.rdrag;
    if (rd) {
      if (rd.pointerId !== e.pointerId) return;
      if (!(e.buttons & this.orbitButtonMask())) {
        this.finishOrbit(true);
        return;
      }
      const dx = e.clientX - rd.sx, dy = e.clientY - rd.sy;
      if (!rd.moved && Math.hypot(dx, dy) > 5) { rd.moved = true; this.host.style.cursor = st().mode === '3d' ? 'grabbing' : 'move'; }
      if (rd.moved) {
        const v = this.r.view;
        if (st().mode === '3d') {
          v.goalAz = v.az = rd.az0 - dx * 0.008;
          v.goalEl = v.el = Math.max(0.10, Math.min(1.565, rd.el0 + dy * 0.004));
        } else { const a = this.r.screenToPlane(e.clientX - e.movementX, e.clientY - e.movementY), b = this.r.screenToPlane(e.clientX, e.clientY); if (a && b) this.r.panPlane(a.x - b.x, a.y - b.y); }
      }
      return;
    }
    if (this.ptrs.has(e.pointerId)) this.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const s = this.s;
    if (s.k === 'idle') { this.hover(e); return; }
    if (s.k === 'modifier-click') { if (Math.hypot(e.clientX - s.start.x, e.clientY - s.start.y) >= 4) s.moved = true; return; }
    if (s.k === 'pinch') {
      if (this.ptrs.size < 2) return;
      const [a, b] = [...this.ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const pa = this.r.screenToPlane(s.mid.x, s.mid.y), pb = this.r.screenToPlane(mid.x, mid.y);
      if (pa && pb) this.r.panPlane(pa.x - pb.x, pa.y - pb.y);
      this.r.zoomAt(mid.x, mid.y, (s.z0 * d) / s.d0 / this.r.view.zoom);
      s.mid = mid; return;
    }
    if (s.k === 'panning') {
      const a = this.r.screenToPlane(s.last.x, s.last.y), b = this.r.screenToPlane(e.clientX, e.clientY);
      if (a && b) this.r.panPlane(a.x - b.x, a.y - b.y);
      if (Math.hypot(e.clientX - s.last.x, e.clientY - s.last.y) > 2) clearTimeout(this.longPress);
      s.last = { x: e.clientX, y: e.clientY }; return;
    }
    if (s.k === 'marquee') {
      s.ex = e.clientX; s.ey = e.clientY;
      const hr = this.host.getBoundingClientRect();
      Object.assign(this.marquee.style, { left: Math.min(s.sx, s.ex) - hr.left + 'px', top: Math.min(s.sy, s.ey) - hr.top + 'px', width: Math.abs(s.ex - s.sx) + 'px', height: Math.abs(s.ey - s.sy) + 'px' });
      this.marquee.hidden = Math.hypot(s.ex - s.sx, s.ey - s.sy) < 4; return;
    }
    if (s.k === 'creating') { const p = this.r.screenToPlane(e.clientX, e.clientY); if (p) s.b = this.snap(p); this.r.showGuides([{ x1: s.a.x, y1: s.a.y, x2: s.b.x, y2: s.a.y }, { x1: s.b.x, y1: s.a.y, x2: s.b.x, y2: s.b.y }]); return; }
    if (s.k === 'freehand') {
      const p = this.r.screenToPlane(e.clientX, e.clientY);
      if (p && s.points.length < 512 && Math.hypot(p.x - s.points[s.points.length - 1].x, p.y - s.points[s.points.length - 1].y) * this.r.view.zoom >= 2) {
        s.points.push(p); this.r.showStrokePreview(s.points);
      }
      return;
    }
    if (s.k === 'connecting' || s.k === 'reconnecting') {
      if (s.k === 'connecting' && Math.hypot(e.clientX - s.sx, e.clientY - s.sy) > 5) s.moved = true;
      if (s.k === 'reconnecting') s.moved = true;
      const pg = page();
      const fromId = s.k === 'connecting' ? s.from : (() => { const ed = pg.edges.find((x) => x.id === s.edge)!; return s.end === 'source' ? ed.target.nodeId : ed.source.nodeId; })();
      const opposite = s.k === 'reconnecting' ? pg.edges.find((edge) => edge.id === s.edge)?.[s.end === 'source' ? 'target' : 'source'] : undefined;
      const from = pg.nodes.find((n) => n.id === fromId) ?? (opposite?.point ? createNode('ellipse', opposite.point.x, opposite.point.y, pg.activeLayerId, { transform: { width: 2, height: 2 } }) : undefined);
      if (!from) return;
      const { target, portId } = this.connectionTarget(e, fromId);
      this.targetPort = target && portId ? { nodeId: target.id, portId } : undefined;
      if (st().dropTarget !== target?.id) st().set({ dropTarget: target?.id });
      const center = (n: DiagramNode) => ({ x: n.transform.x + n.transform.width / 2, y: n.transform.y + n.transform.height / 2 });
      const sourceZ = this.r.connectorHeight(from.id), targetZ = target ? this.r.connectorHeight(target.id) : sourceZ;
      const to = target ? center(target) : this.r.screenToPlane(e.clientX, e.clientY, targetZ) ?? this.r.pick(e.clientX, e.clientY).point;
      const a = anchorFor(this.r.routingNode(from.id) ?? from, to, s.k === 'connecting' ? s.port : undefined);
      const b = target ? anchorFor(this.r.routingNode(target.id) ?? target, center(from), portId).p : to;
      if (s.k === 'connecting' && s.moved || s.k === 'reconnecting') {
        // Use the actual router while dragging, including obstacle avoidance.
        const base = s.k === 'reconnecting' ? pg.edges.find((edge) => edge.id === s.edge) : undefined;
        const previewEdge = createEdge(from.id, target?.id ?? '', pg.activeLayerId, {
          router: base?.router ?? 'orthogonal',
          source: opposite?.point ? { nodeId: '', point: opposite.point } : { nodeId: from.id, portId: s.k === 'connecting' ? s.port : undefined },
          target: target ? { nodeId: target.id, portId } : { nodeId: '', point: to }, waypoints: []
        });
        const route = routeEdge(previewEdge, buildRouteContext(this.r.routingPage() ?? pg));
        if (route && route.length >= 2 && route.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))) {
          if (!opposite?.point) route[0] = this.r.connectorPoint(from.id, route[0]);
          if (target) route[route.length - 1] = this.r.connectorPoint(target.id, route[route.length - 1]);
          this.r.showRoutePreview(route, sourceZ, targetZ);
        } else this.r.showPreview(opposite?.point ?? this.r.connectorPoint(from.id, a.p), target ? this.r.connectorPoint(target.id, b) : b, sourceZ, targetZ);
      }
      clearTimeout(this.longPress);
      return;
    }
    const p = this.r.screenToPlane(e.clientX, e.clientY, 'elev' in s ? s.elev : 0);
    if (!p) return;
    const pg = page();
    if (s.k === 'dragging') {
      let dx = p.x - s.start.x, dy = p.y - s.start.y;
      if (!s.moved && Math.hypot(dx, dy) * this.r.view.zoom < 4) return;
      if (!s.moved && s.modifier && !st().selection.has(s.hit)) st().select([s.hit], 'add');
      s.moved = true; clearTimeout(this.longPress);
      const lead = pg.nodes.find((n) => n.id === s.lead); if (!lead) return;
      // positions are previewed from the transaction base, so compute against the original
      const b0 = boundsOf(lead), ox = b0.x - s.applied.x, oy = b0.y - s.applied.y;
      if (st().settings.snap && !e.altKey) { dx = Math.round((ox + dx) / 10) * 10 - ox; dy = Math.round((oy + dy) / 10) * 10 - oy; }
      const g = st().settings.guides && !e.altKey ? this.guides(s.ids, { x: ox + dx, y: oy + dy, width: b0.width, height: b0.height }) : { dx: 0, dy: 0, lines: [] };
      dx += g.dx; dy += g.dy;
      this.r.showGuides(g.lines);
      const ddx = dx - s.applied.x, ddy = dy - s.applied.y;
      if (ddx || ddy) { st().preview(moveNodes(pg.id, s.ids, ddx, ddy)); s.applied = { x: dx, y: dy }; }
      // container under pointer → drop target highlight
      const under = this.r.queryNodes({ x: p.x, y: p.y, width: 1, height: 1 }).filter((n) => (n.kind === 'container' || n.kind === 'swimlane') && !s.ids.includes(n.id)).pop();
      if (st().dropTarget !== under?.id) st().set({ dropTarget: under?.id });
      return;
    }
    if (s.k === 'resizing') {
      const r0 = s.r0, d = turn(p.x - s.start.x, p.y - s.start.y, -s.angle);
      const delta = st().settings.snap && !e.ctrlKey && !e.metaKey ? this.snap(d) : d;
      const q = { x: r0.x + (s.ax + 1) / 2 * r0.width + delta.x, y: r0.y + (s.ay + 1) / 2 * r0.height + delta.y };
      let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.width, y1 = r0.y + r0.height;
      if (s.ax < 0) x0 = Math.min(q.x, x1 - 10); if (s.ax > 0) x1 = Math.max(q.x, x0 + 10);
      if (s.ay < 0) y0 = Math.min(q.y, y1 - 10); if (s.ay > 0) y1 = Math.max(q.y, y0 + 10);
      const keep = e.shiftKey || pg.nodes.find((x) => x.id === s.id)?.aspectLocked;
      if (keep && s.ax && s.ay) { const w = Math.max(x1 - x0, 10 * s.aspect), h = w / s.aspect; if (s.ax < 0) x0 = x1 - w; else x1 = x0 + w; if (s.ay < 0) y0 = y1 - h; else y1 = y0 + h; }
      else if (keep && s.ax) { const h = Math.max(10, (x1 - x0) / s.aspect), cy = r0.y + r0.height / 2; y0 = cy - h / 2; y1 = cy + h / 2; }
      else if (keep && s.ay) { const w = Math.max(10, (y1 - y0) * s.aspect), cx = r0.x + r0.width / 2; x0 = cx - w / 2; x1 = cx + w / 2; }
      if (e.altKey) { // resize from the centre
        const cx = r0.x + r0.width / 2, cy = r0.y + r0.height / 2;
        if (s.ax) { const hw = Math.max(5, s.ax < 0 ? cx - x0 : x1 - cx); x0 = cx - hw; x1 = cx + hw; }
        if (s.ay) { const hh = Math.max(5, s.ay < 0 ? cy - y0 : y1 - cy); y0 = cy - hh; y1 = cy + hh; }
      }
      const node = pg.nodes.find(x => x.id === s.id);
      if (node?.kind === 'table' && Math.abs(y1 - y0 - r0.height) > 1e-6) {
        const h = resizeTableHeight(node, y1 - y0);
        if (e.altKey || !s.ay) { const cy = (y0 + y1) / 2; y0 = cy - h / 2; y1 = cy + h / 2; }
        else if (s.ay < 0) y0 = y1 - h;
        else y1 = y0 + h;
      }
      const width = x1 - x0, height = y1 - y0;
      const c = turn((x0 + x1) / 2 - r0.x - r0.width / 2, (y0 + y1) / 2 - r0.y - r0.height / 2, s.angle);
      st().preview(resizeNode(pg.id, s.id, { x: r0.x + r0.width / 2 + c.x - width / 2, y: r0.y + r0.height / 2 + c.y - height / 2, width, height }));
      return;
    }
    if (s.k === 'icon') {
      s.moved = true;
      if (s.mode === 'move') {
        // offsets live in the block's own frame (they turn with it)
        const local = turn(p.x - s.start.x, p.y - s.start.y, -s.angle);
        const ox = Math.round(s.ox + local.x), oy = Math.round(s.oy + local.y);
        st().preview(updateNodes(pg.id, [s.id], (x) => { x.iconOffsetX = ox || undefined; x.iconOffsetY = oy || undefined; }, 'Move icon'));
      } else {
        const k = Math.round(Math.max(.3, Math.min(4, s.s0 * Math.hypot(p.x - s.c.x, p.y - s.c.y) / s.d0)) * 20) / 20;
        st().preview(updateNodes(pg.id, [s.id], (x) => { x.iconScale = k === 1 ? undefined : k; }, 'Resize icon'));
      }
      return;
    }
    if (s.k === 'rotating') {
      let a = s.offset + Math.atan2(p.y - s.c.y, p.x - s.c.x) * 180 / Math.PI;
      if (e.shiftKey) a = Math.round(a / 15) * 15;
      st().preview(rotateNodes(pg.id, [s.id], a));
      return;
    }
    if (s.k === 'waypoint' && this.pendingWaypoints) {
      if (!s.moved && Math.hypot(e.clientX - s.sx, e.clientY - s.sy) < 3) return;
      s.moved = true;
      const delta = { x: p.x - s.start.x, y: p.y - s.start.y };
      const offset = st().settings.snap && !e.altKey ? this.snap(delta) : delta;
      const selected = this.waypointSelection?.edge === s.edge ? this.waypointSelection.indices : new Set([s.index]);
      const wps = this.pendingWaypoints.map((point, index) => selected.has(index)
        ? { x: point.x + offset.x, y: point.y + offset.y }
        : point);
      st().preview(setWaypoints(pg.id, s.edge, wps));
    }
  }

  /* ------------------------------------------------------------------ pointer up */

  private tapProbe: { x: number; y: number; at: number; nodeId: Id } | null = null;
  /** a tap (not a drag, not a long press) on a block linked to another page: show its preview card */
  private touchPeek(e: PointerEvent) {
    const t = this.tapProbe; this.tapProbe = null;
    if (!t || e.pointerType === 'mouse' || e.type === 'pointercancel' || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10 || performance.now() - t.at > 500) return;
    const pg = page(), n = pg.nodes.find((x) => x.id === t.nodeId), root = n ? pg.nodes.find((x) => x.id === selectionRoot(pg, n.id)) : undefined;
    const linked = n?.link ? n : root?.link ? root : undefined;
    const pageId = linked ? linkedPageId(linked.link, st().doc.pages) : undefined;
    if (!linked || !pageId || pageId === pg.id) return;
    window.dispatchEvent(new CustomEvent('isodraw:peek', { detail: { nodeId: linked.id, pageId, x: e.clientX, y: e.clientY, touch: true, link: linked.link } }));
  }

  private up(e: PointerEvent) {
    this.touchPeek(e);
    const al = this.altLink;
    if (al && al.pointerId === e.pointerId) {
      this.altLink = null;
      if (e.type !== 'pointercancel' && Math.hypot(e.clientX - al.x, e.clientY - al.y) < 4) {
        if (this.rdrag?.pointerId === e.pointerId) this.finishOrbit(false);
        this.ptrs.delete(e.pointerId); this.host.style.cursor = '';
        followLink(al.link); return;
      }
    }
    const rd = this.rdrag;
    if (rd?.pointerId === e.pointerId) {
      if (e.type === 'pointercancel' || !(e.buttons & this.orbitButtonMask())) this.finishOrbit(e.type !== 'pointercancel');
      return;
    }
    if (e.type === 'pointercancel') { this.cancel(); return; }
    this.ptrs.delete(e.pointerId);
    clearTimeout(this.longPress);
    const s = this.s;
    if (s.k === 'pinch') { this.s = this.ptrs.size === 1 ? { k: 'panning', last: [...this.ptrs.values()][0] } : { k: 'idle' }; return; }
    this.s = { k: 'idle' };
    this.moveGesture = false;
    this.moveModifier = e.ctrlKey || e.metaKey;
    this.syncMoveMode();
    this.host.style.cursor = this.moveOnly ? 'move' : '';
    this.r.showGuides([]);
    const pg = page();
    switch (s.k) {
      case 'modifier-click': {
        if (!s.moved && Math.hypot(e.clientX - s.start.x, e.clientY - s.start.y) < 4) {
          if (s.link) { this.suppressMenuUntil = performance.now() + 900; followLink(s.link); }
          else if (s.selected) st().select([s.id], 'toggle');
        }
        return;
      }
      case 'freehand': {
        this.r.showPreview(null);
        if (s.points.length < 2) return;
        const xs = s.points.map((p) => p.x), ys = s.points.map((p) => p.y);
        const x = Math.min(...xs), y = Math.min(...ys), width = Math.max(1, Math.max(...xs) - x), height = Math.max(1, Math.max(...ys) - y);
        const node = createNode('freehand', x + width / 2, y + height / 2, pg.activeLayerId, {
          transform: { width, height, depth: 0 }, style: { fillEnabled: false, strokeWidth: 3, shadow: false },
          text: { title: '' }, textStyle: { position: 'hidden' }, customPoints: s.points.map((p) => [(p.x - x) / width, (p.y - y) / height])
        });
        if (st().run(addNodes(pg.id, [node], [], 'Draw freehand'))) st().select([node.id]);
        st().set({ tool: 'select' });
        return;
      }
      case 'marquee': {
        this.marquee.hidden = true;
        if (Math.hypot(s.ex - s.sx, s.ey - s.sy) < 4) return;
        const hr = this.host.getBoundingClientRect();
        const x0 = Math.min(s.sx, s.ex) - hr.left, x1 = Math.max(s.sx, s.ex) - hr.left, y0 = Math.min(s.sy, s.ey) - hr.top, y1 = Math.max(s.sy, s.ey) - hr.top;
        const ids = new Set(s.add ? s.base : []);
        for (const n of pg.nodes) {
          if (n.kind === 'group' || isNodeLocked(pg, n)) continue;
          const b = boundsOf(n), z = this.r.elevationOf(n.id);
          const corners = [this.r.planeToScreen(b.x, b.y, z), this.r.planeToScreen(b.x + b.width, b.y + b.height, z), this.r.planeToScreen(b.x + b.width, b.y, z), this.r.planeToScreen(b.x, b.y + b.height, z)];
          if (corners.every((c) => c.x >= x0 && c.x <= x1 && c.y >= y0 && c.y <= y1)) ids.add(selectionRoot(pg, n.id));
        }
        for (const ed of pg.edges) if (ids.has(selectionRoot(pg, ed.source.nodeId)) && ids.has(selectionRoot(pg, ed.target.nodeId))) ids.add(ed.id);
        st().select(ids);
        return;
      }
      case 'dragging': {
        st().set({ dropTarget: undefined });
        if (s.moved) { if (st().settings.autoGrow) st().preview(dropInto(pg.id, s.ids)); st().commit(); }
        else {
          st().commit();
          if (s.modifier?.link) { this.suppressMenuUntil = performance.now() + 900; followLink(s.modifier.link); }
          else if (s.modifier) { if (s.modifier.selected) st().select([s.hit], 'toggle'); }
          else if (this.tap(s.hit)) this.cb.editLabel(s.hit, this.tableRowAt(s.hit, s.start, e));
        }
        return;
      }
      case 'resizing': case 'rotating': st().commit(); return;
      case 'icon': if (s.moved) st().commit(); else st().cancel(); return;
      case 'waypoint': {
        this.pendingWaypoints = null;
        if (s.moved) st().commit(); else st().cancel();
        return;
      }
      case 'creating': {
        const shape = SHAPE_FOR_TOOL[s.tool]!;
        const w = Math.abs(s.b.x - s.a.x), h = Math.abs(s.b.y - s.a.y);
        const sized = w > 12 && h > 12;
        const n = addShape(shape, sized ? { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 } : s.a, sized ? { transform: { width: w, height: h } } : {});
        st().set({ tool: 'select' });
        if (n && shape === 'text') this.cb.editLabel(n.id);
        return;
      }
      case 'connecting': {
        this.r.showPreview(null); st().set({ dropTarget: undefined }); this.targetPort = undefined;
        const hit = this.r.pick(e.clientX, e.clientY);
        const source = pg.nodes.find((n) => n.id === s.from);
        if (!source || (!s.moved && !s.choose)) return;
        const { target, portId: targetPort } = this.connectionTarget(e, s.from);
        if (s.moved && target && target.id !== s.from && (targetPort || target.kind !== 'container' && target.kind !== 'swimlane')) {
          connect(s.from, target.id, { from: s.port, to: targetPort });
          return;
        }
        if (s.moved && target?.id === s.from) return;
        if (s.moved && !target) {
          // dropped on empty canvas: keep the loose connector, and offer the shape picker right there
          // (pick a shape → it is created at the end and the connector attaches to it; Esc keeps it loose)
          const point = this.r.screenToPlane(e.clientX, e.clientY, this.r.connectorHeight(s.from)) ?? hit.point;
          const edge = createEdge(s.from, '', pg.activeLayerId, { source: { nodeId: s.from, portId: s.port }, target: { nodeId: '', point } });
          if (st().run(addEdge(pg.id, edge))) {
            st().select([edge.id]);
            if (!st().readOnly) this.cb.quickAdd(e.clientX, e.clientY, point, { from: s.from, port: s.port, edge: edge.id });
          }
          return;
        }
        let at = hit.point;
        if (!s.moved && s.port) {
          const p = anchorFor(this.r.routingNode(source.id) ?? source, { x: source.transform.x + source.transform.width, y: source.transform.y + source.transform.height / 2 }, s.port).p;
          const t = source.transform, cx = t.x + t.width / 2, cy = t.y + t.height / 2;
          const k = 1 + 160 / Math.max(1, Math.hypot(p.x - cx, p.y - cy));
          at = { x: cx + (p.x - cx) * k, y: cy + (p.y - cy) * k };
        }
        this.cb.quickAdd(e.clientX, e.clientY, at, { from: s.from, port: s.port });
        return;
      }
      case 'reconnecting': {
        this.r.showPreview(null); st().set({ dropTarget: undefined }); this.targetPort = undefined;
        const edge = pg.edges.find((item) => item.id === s.edge);
        const fromId = edge && (s.end === 'source' ? edge.target.nodeId : edge.source.nodeId);
        const { target, portId } = this.connectionTarget(e, fromId);
        if (target) {
          st().preview(reconnectEdge(pg.id, s.edge, s.end, target.id, portId));
          st().commit();
        } else {
          const point = this.r.screenToPlane(e.clientX, e.clientY) ?? this.r.pick(e.clientX, e.clientY).point;
          st().preview(updateEdges(pg.id, [s.edge], (item) => { item[s.end] = { nodeId: '', point }; item.waypoints = []; }, 'Detach connector end'));
          st().commit();
        }
        return;
      }
    }
  }

  private wheel(e: WheelEvent) {
    if (e.target !== this.r.gl.domElement && !(e.target as HTMLElement).closest('.h, .table-scroll-track')) return;
    e.preventDefault();
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !this.space && this.s.k === 'idle' && !st().editingId && this.r.scrollTableAt(e.clientX, e.clientY, e.deltaY, e.deltaMode)) return;
    if (e.shiftKey && !e.ctrlKey) { const k = 1 / this.r.view.zoom; this.r.panPlane((e.deltaY || e.deltaX) * k, 0); return; }
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    this.r.zoomAt(e.clientX, e.clientY, factor);
  }

  private dbl(e: MouseEvent) { void e; /* double-taps are detected in pointerdown for touch+mouse parity */ }

  private presentClick(e: PointerEvent) {
    const hit = this.r.pick(e.clientX, e.clientY, true);
    if (hit.nodeId) window.dispatchEvent(new CustomEvent('isodraw:present-click', { detail: { id: hit.nodeId, x: e.clientX, y: e.clientY } }));
  }

  private hover(e: PointerEvent) {
    if (e.pointerType !== 'mouse' || e.target !== this.r.gl.domElement) return;
    if (this.moveOnly) { this.host.style.cursor = 'move'; return; }
    this.hoverPointer = { x: e.clientX, y: e.clientY };
    const hit = this.r.pick(e.clientX, e.clientY, st().tool === 'connect' || st().present);
    const pg = page();
    let id = hit.nodeId ? selectionRoot(pg, hit.nodeId) : undefined;
    // keep hover while the pointer travels from the shape to its blue arrows
    const cur = st().hover;
    if (!id && cur && !hit.edgeId) {
      const n = pg.nodes.find((x) => x.id === cur);
      if (n) { const b = boundsOf(n), p = hit.point; if (p.x > b.x - 60 && p.x < b.x + b.width + 60 && p.y > b.y - 60 && p.y < b.y + b.height + 60) id = cur; }
    }
    // the row under the pointer of a table (relationships of that column light up)
    let col: string | undefined;
    const hovered = id ? pg.nodes.find((x) => x.id === id) : undefined;
    if (hovered?.kind === 'table' && hit.nodeId === id) {
      col = this.tableRowAt(hovered.id, hit.point, e);
    }
    if (id !== cur || col !== st().hoverCol) st().set({ hover: id, hoverCol: col });
    this.host.style.cursor = this.space ? 'grab' : st().tool === 'connect' ? (hit.nodeId ? 'crosshair' : '') : SHAPE_FOR_TOOL[st().tool] ? 'crosshair' : hit.nodeId ? 'move' : hit.edgeId ? 'pointer' : st().tool === 'select' && st().mode === '3d' && this.host.classList.contains('orbit-active') && !(e.shiftKey || e.ctrlKey || e.metaKey) ? 'grab' : '';
    // Ctrl/⌘ over a linked shape: show the pointing hand that says "click to open"
    const linkedHere = hit.nodeId ? pg.nodes.find((x) => x.id === hit.nodeId)?.link : undefined;
    if (linkedHere && (e.ctrlKey || e.metaKey) && !this.space) this.host.style.cursor = 'pointer';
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

  /* ------------------------------------------------------------------ helpers */

  private snap(p: Vec2): Vec2 { return st().settings.snap ? { x: Math.round(p.x / 10) * 10, y: Math.round(p.y / 10) * 10 } : p; }
  /** the table row under a plane point (undefined: the header, or not a table) */
  private tableRowAt(id: Id, p: Vec2, e?: PointerEvent): string | undefined {
    const n = page().nodes.find((x) => x.id === id);
    if (n?.kind !== 'table') return undefined;
    // what is painted under the pointer (right in 3D, where rows lie on the tilted top face)
    if (e) { const hit = this.r.tableRowAtScreen(id, e.clientX, e.clientY); if (hit !== undefined || st().mode === '3d') return hit ?? undefined; }
    if (n.transform.rotation) return undefined;
    const rows = visibleTableColumns(this.r.routingNode(n.id) ?? n);
    const { header, row } = tableLayout(n.transform.height, rows.length);
    const i = Math.floor((p.y - n.transform.y - header) / Math.max(1, row));
    return i >= 0 && i < rows.length ? rows[i].name : undefined;
  }
  private tap(id: string) { const now = performance.now(); if (this.lastTap.id === id && now - this.lastTap.t < 380) { this.lastTap = { id: '', t: 0 }; return true; } this.lastTap = { id, t: now }; return false; }
  private nearPort(n: DiagramNode, e: PointerEvent): string | undefined {
    const bounds = this.host.getBoundingClientRect(), cursor = { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
    let best: string | undefined, bd = 9;
    for (const port of n.ports) {
      const q = portPosition(n, port.side, port.offset), screen = this.r.planeToScreen(q.x, q.y, this.r.connectorHeight(n.id));
      const d = Math.hypot(cursor.x - screen.x, cursor.y - screen.y);
      if (d < bd) { bd = d; best = port.id; }
    }
    return best;
  }

  private projectedPort(n: DiagramNode, e: { clientX: number; clientY: number }) {
    const bounds = this.host.getBoundingClientRect();
    return projectedPerimeterPort(n, { x: e.clientX - bounds.left, y: e.clientY - bounds.top }, (point) =>
      this.r.planeToScreen(point.x, point.y, this.r.connectorHeight(n.id)));
  }

  /** Prefer the visible port under the cursor, including ports just outside the rendered shape. */
  private connectionTarget(e: PointerEvent, fromId?: Id) {
    const hit = this.r.pick(e.clientX, e.clientY, true);
    const bounds = this.host.getBoundingClientRect();
    const localX = e.clientX - bounds.left, localY = e.clientY - bounds.top;
    const pg = page();
    const nodes = pg.nodes.filter((n) => n.id !== fromId && n.kind !== 'group' && isNodeVisible(pg, n, st().tagFilter) && !isNodeLocked(pg, n));
    const hitNode = nodes.find((n) => n.id === hit.nodeId);
    let closest: { node: DiagramNode; portId: string; distance: number } | undefined;
    for (const n of hitNode ? [hitNode] : nodes) for (const port of n.ports) {
      const p = portPosition(n, port.side, port.offset);
      const screen = this.r.planeToScreen(p.x, p.y, this.r.connectorHeight(n.id));
      const distance = Math.hypot(localX - screen.x, localY - screen.y);
      if (distance < 9 && (!closest || distance < closest.distance)) closest = { node: n, portId: port.id, distance };
    }
    let nearEdge: { node: DiagramNode; portId: string; distance: number } | undefined;
    if (!closest && !hitNode) for (const n of nodes) {
      const projected = this.projectedPort(n, e);
      if (projected.distance < 16 && (!nearEdge || projected.distance < nearEdge.distance))
        nearEdge = { node: n, portId: projected.portId, distance: projected.distance };
    }
    const target = closest?.node ?? hitNode ?? nearEdge?.node;
    const port = closest?.portId ?? nearEdge?.portId ?? (target ? this.projectedPort(target, e).portId : undefined);
    return { target, portId: target ? this.r.tablePort(target.id, port) : port };
  }

  /** Snap-to-object alignment guides (centre / edges) using the spatial index. */
  private guides(ids: Id[], r: Rect) {
    const thr = 6 / this.r.view.zoom, own = new Set(ids);
    const near = this.r.queryNodes({ x: r.x - 400, y: r.y - 400, width: r.width + 800, height: r.height + 800 }).filter((n) => !own.has(n.id) && n.kind !== 'group');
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

  /* ------------------------------------------------------------------ DOM handles (per frame) */

  private updateHandles() {
    const s = st(), pg = currentPage(s), out: Handle[] = [];
    if (this.waypointSelection && (this.waypointSelection.pageId !== pg.id || !s.selection.has(this.waypointSelection.edge) || s.selection.size !== 1)) this.waypointSelection = undefined;
    this.syncMoveMode();
    const busy = this.moveOnly || !!this.rdrag || s.readOnly || this.s.k === 'dragging' || this.s.k === 'marquee' || this.s.k === 'panning' || this.s.k === 'pinch' || s.present || !!s.editingId;
    const z = (n: DiagramNode) => this.r.elevationOf(n.id);
    if (!busy) {
      const sel = [...s.selection];
      const nodes = sel.map((id) => pg.nodes.find((n) => n.id === id)).filter((n): n is DiagramNode => !!n);
      const edges = sel.map((id) => pg.edges.find((e) => e.id === id)).filter((e): e is NonNullable<typeof e> => !!e);
      // blue connection arrows (draw.io) on the hovered or single selected shape
      const arrowNode = this.s.k === 'idle' && s.tool === 'select' ? (nodes.length === 1 && !edges.length ? nodes[0] : !nodes.length && !edges.length && s.hover ? pg.nodes.find((n) => n.id === s.hover) : undefined) : undefined;
      if (arrowNode && arrowNode.kind !== 'group' && arrowNode.kind !== 'text' && !isNodeLocked(pg, arrowNode) && this.s.k !== 'resizing' && this.s.k !== 'rotating') {
        const b = arrowNode.transform, cz = this.r.connectorHeight(arrowNode.id), cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        const c = this.r.planeToScreen(cx, cy, cz);
        for (const side of ['e', 'w', 's', 'n'] as const) {
          const p = portPosition(arrowNode, side), dx = p.x - cx, dy = p.y - cy;
          const sp = this.r.planeToScreen(p.x, p.y, cz);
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
      const portNode = this.s.k !== 'idle' ? undefined : s.tool === 'connect' && s.hover
        ? pg.nodes.find((x) => x.id === s.hover)
        : s.tool === 'select' && nodes.length === 1 && !edges.length ? nodes[0] : undefined;
      if (portNode && portNode.kind !== 'group' && portNode.kind !== 'text' && !isNodeLocked(pg, portNode)) {
        const spacing = Math.min(portNode.transform.width, portNode.transform.height) * this.r.view.zoom;
        for (const port of portNode.ports) {
          if (s.tool === 'select' && (port.offset === .5 || spacing < 70)) continue;
          out.push({ key: 'p' + portNode.id + port.id, cls: 'h-port', ...portPosition(portNode, port.side, port.offset), z: this.r.connectorHeight(portNode.id), data: { act: 'port', id: portNode.id, port: port.id, side: port.side } });
        }
      }
      // Follow the cursor with a virtual port on the nearest part of the outline.
      // The permanent circles remain hints; a connection can start between them.
      // Not while a connector is selected: its end handles sit on the shapes' outlines, and this
      // free port popped up right on top of them — grabbing an end then drew a NEW connector instead
      // of moving the end.
      const hoverNode = this.s.k === 'idle' && this.hoverPointer && (s.tool === 'connect' || (s.tool === 'select' && !edges.length))
        ? pg.nodes.find((n) => n.id === s.hover && n.kind !== 'group' && n.kind !== 'text' && !isNodeLocked(pg, n)) : undefined;
      if (hoverNode && this.hoverPointer) {
        const { x, y } = this.hoverPointer;
        const projectedPort = this.projectedPort(hoverNode, { clientX: x, clientY: y });
        if (projectedPort) {
          const id = projectedPort.portId, virtual = parsePerimeterPort(id)!;
          const p = portPosition(hoverNode, virtual.side, virtual.offset);
          const projected = this.r.planeToScreen(p.x, p.y, this.r.connectorHeight(hoverNode.id));
          const rect = this.host.getBoundingClientRect();
          // seen from the side (Front / Back / Left / Right views) the outline is a flat line across the
          // block's face: a free port there would sit under the pointer everywhere on the face and turn
          // every drag of the block into a new connector — the fixed port circles remain for that
          const sideView = s.mode === '3d' && this.r.view.el < 0.35;
          if (s.tool === 'connect' || (!sideView && Math.hypot(projected.x - (x - rect.left), projected.y - (y - rect.top)) < 18))
            out.push({ key: 'perimeter-' + hoverNode.id, cls: 'h-port h-free-port', ...p, z: this.r.connectorHeight(hoverNode.id), data: { act: 'port', id: hoverNode.id, port: id } });
        }
      }
      if ((this.s.k === 'connecting' || this.s.k === 'reconnecting') && s.dropTarget) {
        const target = pg.nodes.find((node) => node.id === s.dropTarget);
        if (target && !isNodeLocked(pg, target)) for (const port of target.ports) {
          const active = this.targetPort?.nodeId === target.id && this.targetPort.portId === port.id;
          out.push({ key: 'target-' + target.id + port.id, cls: 'h-port h-target-port' + (active ? ' active' : ''), ...portPosition(target, port.side, port.offset), z: this.r.connectorHeight(target.id), data: { act: 'target-port', id: target.id, port: port.id } });
        }
        const virtual = target && this.targetPort?.nodeId === target.id ? parsePerimeterPort(this.targetPort.portId) : undefined;
        if (target && virtual) out.push({ key: 'target-free-' + target.id, cls: 'h-port h-target-port active', ...portPosition(target, virtual.side, virtual.offset), z: this.r.connectorHeight(target.id), data: { act: 'target-port', id: target.id, port: this.targetPort!.portId } });
      }
      // collapse / expand toggle on containers and tables (selected or hovered)
      for (const c of new Set([...nodes, ...(s.hover ? [pg.nodes.find((x) => x.id === s.hover)!] : [])].filter(Boolean))) {
        if (c.kind !== 'container' && c.kind !== 'swimlane' && !(c.kind === 'table' && c.columns?.length && c.tableRows !== 'none')) continue;
        const t = c.transform, inset = c.kind === 'table' ? Math.min(t.width / 3, 15, 16 / this.r.view.zoom) : Math.min(t.width / 3, t.height / 3, 16 / this.r.view.zoom);
        const p = turn(t.width / 2 - inset, -t.height / 2 + inset, t.rotation * Math.PI / 180);
        out.push({ key: 'fold' + c.id, cls: 'h-fold' + (c.collapsed ? ' closed' : ''), x: t.x + t.width / 2 + p.x, y: t.y + t.height / 2 + p.y, z: z(c) + (s.mode === '3d' ? this.r.topOf(c.id) : 0), data: { act: 'fold', id: c.id } });
      }
      // 8 resize handles + rotation for a single unlocked shape
      if (s.tool === 'select' && nodes.length === 1 && !edges.length && !isNodeLocked(pg, nodes[0])) {
        const n = nodes[0], t = n.transform, cz = z(n), top = s.mode === '3d' ? this.r.topOf(n.id) : 0;
        const cx = t.x + t.width / 2, cy = t.y + t.height / 2, angle = t.rotation * Math.PI / 180;
        const center = this.r.planeToScreen(cx, cy, cz + top);
        for (const ax of [-1, 0, 1]) for (const ay of [-1, 0, 1]) {
          if (n.sizeLocked || (!ax && !ay)) continue;
          const p = turn(ax * t.width / 2, ay * t.height / 2, angle);
          const q = this.r.planeToScreen(cx + p.x, cy + p.y, cz + top);
          const index = ((Math.round(Math.atan2(q.y - center.y, q.x - center.x) / (Math.PI / 4)) % 4) + 4) % 4;
          const cursor = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][index];
          out.push({ key: 'r' + ax + ay, cls: 'h-rs', x: cx + p.x, y: cy + p.y, z: cz + top, data: { act: 'resize', id: n.id, ax, ay, cursor } });
        }
        if (n.kind !== 'group') {
          for (const [sx, sy] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) {
            const axis = turn(sx * t.width / 2, sy * t.height / 2, angle);
            const q = this.r.planeToScreen(cx + axis.x, cy + axis.y, cz + top);
            const scale = 1 + 36 / Math.max(1, Math.hypot(q.x - center.x, q.y - center.y));
            const x = cx + axis.x * scale, y = cy + axis.y * scale;
            const screen = this.r.planeToScreen(x, y, cz + top);
            if (screen.x < 16 || screen.x > this.host.clientWidth - 16 || screen.y < 16 || screen.y > this.host.clientHeight - 62) continue;
            out.push({ key: 'rot', cls: 'h-rot', x, y, z: cz + top, data: { act: 'rotate', id: n.id } });
            break;
          }
        }
        // the icon can be dragged to another spot on the block, and resized from its corner
        const ia = n.icon && n.kind !== 'group' ? this.r.iconAnchor?.(n.id) : null;
        // Only two small grips at the icon's corners: the middle of the block must still drag the
        // block itself (the icon usually sits right there).
        // Small on screen (zoomed out): grips are pushed out so the block's middle stays free; tiny: none.
        const iconPx = ia ? ia.size * this.r.view.zoom : 0;
        if (ia && iconPx >= 8) {
          const half = Math.max(ia.size / 2 + 3, 19 / Math.max(.05, this.r.view.zoom));
          const tl = turn(-half, -half, angle), br = turn(half, half, angle);
          out.push({ key: 'icon', cls: 'h-icon', x: ia.x + tl.x, y: ia.y + tl.y, z: ia.z, data: { act: 'icon', id: n.id } });
          out.push({ key: 'icon-size', cls: 'h-icon-size', x: ia.x + br.x, y: ia.y + br.y, z: ia.z, data: { act: 'iconsize', id: n.id } });
        }
      }
      // edge handles
      if (edges.length === 1 && !nodes.length && !pg.layers.find((layer) => layer.id === edges[0].layerId)?.locked) {
        const ed = edges[0], route = this.r.routeOf(ed.id);
        if (route && route.length > 1) {
          const zs = this.r.connectorHeight(ed.source.nodeId), zt = this.r.connectorHeight(ed.target.nodeId);
          out.push({ key: 'es', cls: 'h-end', ...route[0], z: zs, data: { act: 'end', id: ed.id, end: 'source' } }, { key: 'et', cls: 'h-end', ...route[route.length - 1], z: zt, data: { act: 'end', id: ed.id, end: 'target' } });
          const ctrl = ed.waypoints.length ? [route[0], ...ed.waypoints, route[route.length - 1]] : simplify(route);
          ed.waypoints.forEach((p, i) => out.push({ key: 'w' + i, cls: 'h-wp' + (this.waypointSelection?.indices.has(i) ? ' on' : ''), ...p, z: this.r.edgeElevationAt(ed.id, p), data: { act: 'wp', id: ed.id, i } }));
          if (ed.router !== 'curved') for (let i = 0; i < ctrl.length - 1; i++) {
            const a = ctrl[i], b = ctrl[i + 1]; if (Math.hypot(a.x - b.x, a.y - b.y) * this.r.view.zoom < 40) continue;
            const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            out.push({ key: 'm' + i, cls: 'h-mid', ...m, z: this.r.edgeElevationAt(ed.id, m), data: { act: 'mid', id: ed.id, i, px: m.x, py: m.y } });
          }
        }
      }
    }
    const seen = new Set<string>();
    for (const h of out) {
      let el = this.handleEls.get(h.key);
      if (!el) { el = document.createElement('div'); this.overlay.appendChild(el); this.handleEls.set(h.key, el); }
      el.className = 'h ' + h.cls;
      for (const k of Object.keys(el.dataset)) delete el.dataset[k];
      for (const [k, v] of Object.entries(h.data)) el.dataset[k] = String(v);
      el.style.cursor = String(h.data.cursor ?? '');
      el.title = h.data.act === 'icon' ? t('Drag to move the icon') : h.data.act === 'iconsize' ? t('Drag to resize the icon') : h.data.act === 'wp' ? 'Shift-click to select multiple bend points' : h.data.act === 'rotate' ? 'Drag to rotate · Shift snaps to 15°' : h.data.act === 'resize' ? 'Drag to resize · Shift keeps proportions' : '';
      const p = this.r.planeToScreen(h.x, h.y, h.z);
      el.style.transform = `translate(${p.x - 15}px, ${p.y - 15}px)${h.rot != null ? ` rotate(${h.rot}rad)` : ''}`;
      seen.add(h.key);
    }
    for (const [k, el] of this.handleEls) if (!seen.has(k)) { el.remove(); this.handleEls.delete(k); }
  }
}

function isTyping(e: KeyboardEvent) { const t = e.target as HTMLElement | null; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.tagName === 'SELECT'); }
