import { useEscapeLayer } from './escape';
import { Select } from './Select';
import { useAnyTemplate, useServerConfig } from '../state/config';
import { useOrg } from '../state/org';
import { t } from '../i18n';
import { AiCanvasLayer, AiHud } from './AiActivity';
import { Presence } from './Presence';
import { liveSnapshot } from '../state/liveData';
import { Timeline } from './Timeline';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
/** the guided exercise panel: loaded only while an exercise runs */
const PracticeGuide = lazy(() => import('./Guide').then((m) => ({ default: m.PracticeGuide })));
import { createPortal } from 'react-dom';
import { boundsOf, isNodeLocked, pageBounds } from '../core/model';
import { isPageFullyLocked } from '../core/layerLock';
import { prettyKeys } from '../core/shortcuts';
import { InteractionController } from '../interaction/controller';
import { CAMERA_VIEWS, SceneRenderer, type CameraView, type DbMarks, type DbMarkKind } from '../render/SceneRenderer';
import * as A from '../state/actions';
import { setTextStyle, updateEdges, updateNodes } from '../core/ops';
import { registry, runCommand } from '../state/commands';
import { DRAFTS_EVENT, readSession, saveSession, type SessionCamera } from '../state/persistence';
import { mergeText } from '../collab/textmerge';
import { currentPage, useEditor } from '../state/store';
import { useCloud, type PageLockInfo } from '../state/cloud';
import { ContextMenu, type CtxTarget } from './ContextMenu';
import { Icon } from './Icon';
import { SimDock } from './sim/SimDock';
// v1.36: the simulation's on-canvas words and numbers are downloaded the first time one plays
const SimOverlay = lazy(() => import('./sim/SimOverlay').then((m) => ({ default: m.SimOverlay })));
import { SimRouteHint } from './sim/SimRouteHint';
import { applyFrame } from '../core/simulation';
import { canvasInsets } from './canvasInset';

const reducedQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
const reducedMotion = () => !!reducedQuery?.matches;
const unionRect = (rs: { x: number; y: number; width: number; height: number }[]) => {
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
  const x1 = Math.max(...rs.map((r) => r.x + r.width)), y1 = Math.max(...rs.map((r) => r.y + r.height));
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};
import { simFrame, simHoldCamera } from '../state/sim';
import { Minimap } from './Minimap';
import { FpsMeter } from './FpsMeter';
// v1.36: the comment pins are downloaded once a page has a comment (or one is being placed)
const CommentLayer = lazy(() => import('./Comments').then((m) => ({ default: m.CommentLayer })));
import { Rulers } from './Rulers';
import { SubPeek } from './SubPeek';
import { TableCellEditor } from './TableCellEditor';
import { DbStageBar } from './DbArrange';
import { PopMenu } from './PopMenu';
import { EMBED } from '../state/embed';

const st = () => useEditor.getState();

/** v1.28 (C4): the part of the canvas (stage coordinates) that floating panels, bottom sheets and
 *  the status bar leave visible. On wide screens the panels sit beside the canvas: the whole stage. */
let safeCache: { at: number; host: HTMLElement | null; area: SafeArea } = { at: 0, host: null, area: { left: 0, top: 0, right: 0, bottom: 0, covered: false } };
type SafeArea = { left: number; top: number; right: number; bottom: number; covered: boolean };
function safeArea(host: HTMLElement, fresh = false): SafeArea {
  const now = performance.now();
  if (!fresh && safeCache.host === host && now - safeCache.at < 200) return safeCache.area;
  const sr = host.getBoundingClientRect();
  let left = 0, right = sr.width, top = 0, bottom = sr.height, covered = false;
  for (const el of document.querySelectorAll<HTMLElement>('.work > .side, .work > .lib, .timeline-body, .sim-panel')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
    const ix = Math.min(r.right, sr.right) - Math.max(r.left, sr.left), iy = Math.min(r.bottom, sr.bottom) - Math.max(r.top, sr.top);
    if (ix <= 1 || iy <= 1) continue;
    covered = true;
    if (r.width >= sr.width * 0.8) bottom = Math.min(bottom, r.top - sr.top); // a bottom sheet
    else if (r.left + r.width / 2 > sr.left + sr.width / 2) right = Math.min(right, r.left - sr.left);
    else left = Math.max(left, r.right - sr.left);
  }
  const bar = host.querySelector<HTMLElement>('.sbar')?.offsetHeight ?? 0;
  bottom = Math.min(bottom, sr.height - bar);
  const area = { left, top, right, bottom, covered };
  safeCache = { at: now, host, area };
  return area;
}

/** the screen box (stage coordinates) of the selection, or null */
function selectionBox(r: SceneRenderer) {
  const s = st(), p = currentPage(s);
  const nodes = p.nodes.filter((n) => s.selection.has(n.id));
  const pts: { x: number; y: number }[] = [];
  for (const n of nodes) {
    const b = boundsOf(n), z = s.mode === '3d' ? r.topHeight(n.id) : 0;
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) pts.push(r.planeToScreen(x, y, z));
  }
  if (!pts.length) for (const id of s.selection) { const m = r.midpointOf(id); if (m) pts.push(r.planeToScreen(m.x, m.y, 8)); }
  if (!pts.length) return null;
  return { x0: Math.min(...pts.map((q) => q.x)), x1: Math.max(...pts.map((q) => q.x)), y0: Math.min(...pts.map((q) => q.y)), y1: Math.max(...pts.map((q) => q.y)) };
}

export function CanvasView() {
  const simOn = useEditor((s) => s.sim.on);
  const hasComments = useEditor((s) => !!s.commentUi || !!currentPage(s).comments?.length);
  const feat = useServerConfig((s) => s.features);
  const dbPage = useEditor((s) => currentPage(s).dbml !== undefined && !s.present);
  const host = useRef<HTMLDivElement>(null);
  const [ctx, setCtx] = useState<CtxTarget | null>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number; link?: string } | null>(null);
  const imgInput = useRef<HTMLInputElement>(null);
  const imgAt = useRef<{ x: number; y: number } | undefined>(undefined);
  // overlays subscribe to the renderer's frame loop, so they mount once it exists
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = host.current!;
    const r = new SceneRenderer(el);
    A.env.renderer = r;
    r.setLabelCallbacks({
      move: (id, kind, dx, dy) => {
        const s = st(), pid = s.pageId;
        if (kind === 'label') {
          const n = currentPage(s).nodes.find((x) => x.id === id);
          s.run(setTextStyle(pid, [id], { offsetX: Math.round((n?.textStyle.offsetX ?? 0) + dx), offsetY: Math.round((n?.textStyle.offsetY ?? 0) + dy) }));
        } else {
          s.run(updateNodes(pid, [id], (x) => { x.badgeOffsetX = Math.round((x.badgeOffsetX ?? 0) + dx); x.badgeOffsetY = Math.round((x.badgeOffsetY ?? 0) + dy); }, 'Move badge'));
        }
      },
      resize: (id, kind, value) => {
        const s = st(), pid = s.pageId;
        if (kind === 'label') s.run(setTextStyle(pid, [id], { fontSize: Math.round(value) }));
        else s.run(updateNodes(pid, [id], (x) => { x.badgeScale = Math.round(value * 20) / 20; }, 'Resize badge'));
      },
      edit: (id) => st().set({ editingId: id, editingColumn: undefined })
    });
    setReady(true);
    // automated visual tests (e2e/visual.spec.ts) drive the real renderer through this hook; it only
    // exists when the test sets localStorage 'isodraw.e2e'
    try { if (localStorage.getItem('isodraw.e2e')) (window as unknown as { __isodraw: unknown }).__isodraw = { renderer: r, store: useEditor, actions: A }; } catch { /* storage blocked */ }
    const ctl = new InteractionController(el, r, {
      contextMenu: (x, y, t) => setCtx({ x, y, ...t }),
      closeCanvasMenus: () => setCtx(null),
      pickImage: (at) => { imgAt.current = at; imgInput.current?.click(); },
      editLabel: (id, column) => { window.dispatchEvent(new CustomEvent('isodraw:tooltip', { detail: null })); st().set({ editingId: id, editingColumn: column ? { id, column } : undefined }); },
      quickAdd: (x, y, at, link) => setCtx({ x, y, point: at, quick: true, link })
    });
    // comparison colours of a database page: by node id, worked out again only when they or the nodes change
    let marksKey: [unknown, unknown] = [undefined, undefined], marks: DbMarks | undefined;
    const dbMarks = (s: ReturnType<typeof st>): DbMarks | undefined => {
      const cmp = s.dbCompare && s.dbCompare.pageId === s.pageId ? s.dbCompare : undefined;
      const nodes = currentPage(s).nodes;
      if (marksKey[0] === cmp && marksKey[1] === nodes) return marks;
      marksKey = [cmp, nodes];
      if (!cmp) return (marks = undefined);
      const tables = new Map<string, DbMarkKind>(), cols = new Map<string, Map<string, DbMarkKind>>();
      for (const n of nodes) {
        const k = n.dbml?.startsWith('table:') ? n.dbml.slice(6) : undefined;
        if (!k) continue;
        if (cmp.tables[k]) tables.set(n.id, cmp.tables[k]);
        if (cmp.columns[k]) cols.set(n.id, new Map(Object.entries(cmp.columns[k])));
      }
      return (marks = { tables, cols });
    };
    let lastStep = '', simDrivesTimeline = false;
    let lastShown: unknown;
    /** the page as the clock shows it now (memoised: the same object while no change lands) */
    const pageShownNow = (s: ReturnType<typeof st>) => { const f = simFrame(); return f ? applyFrame(currentPage(s), f) : currentPage(s); };
    /** nothing but the playback clock changed since the last store update */
    const onlySim = (s: ReturnType<typeof st>, prev: ReturnType<typeof st>) => {
      for (const k in s) if (k !== 'sim' && (s as unknown as Record<string, unknown>)[k] !== (prev as unknown as Record<string, unknown>)[k]) return false;
      return true;
    };
    r.onManualCamera = simHoldCamera;
    const simExtras = (s: ReturnType<typeof st>, frame: ReturnType<typeof simFrame>, shown: ReturnType<typeof currentPage>) => {
      // the step's own camera, once per step: a pan or zoom by hand holds it off until Fit or the
      // next step, so the viewer is never fought for control of the view
      const stepKey = frame?.step ? `${s.pageId}:${frame.step.id}:${s.sim.fitSeq}` : '';
      if (stepKey !== lastStep) {
        lastStep = stepKey;
        const step = frame?.step;
        if (step && !s.sim.cameraHeld) {
          if (step.camera) r.flyTo(step.camera);
          else {
            // no camera of its own: frame every block the step shows (a block that just appeared is
            // included), clear of the panels, the guide card and the numbers — and never so close
            // that one focused block fills the screen
            const visible = shown.nodes.filter((n) => !n.hidden && n.kind !== 'group');
            if (visible.length) {
              requestAnimationFrame(() => {
                r.fitTo(unionRect(visible.map(boundsOf)), true, 70, canvasInsets(r.host));
                if (r.view.goal?.zoom) r.view.goal.zoom = Math.min(r.view.goal.zoom, 1.35);
              });
            }
          }
        }
      }
      // the page's keyframe timeline plays from the same clock while a simulation runs, so the two
      // can never drift apart or play over each other (TimelineEditor stands down meanwhile)
      const timeline = currentPage(s).timeline;
      if (frame && timeline?.tracks.some((tr) => tr.keys.length)) {
        r.previewTimeline(timeline, Math.min(timeline.duration, s.sim.at), s.sim.playing);
        simDrivesTimeline = true;
      } else if (simDrivesTimeline && !frame) { r.clearTimeline(); simDrivesTimeline = false; }
      r.setSimulation(frame ? {
        frame, page: shown, reduced: reducedMotion(),
        docDown: new Set(currentPage(s).nodes.filter((n) => n.status === 'down').map((n) => n.id)),
      } : undefined);
    };
    /** The clock moved and the page still looks the same: hand the renderer the new frame only
     *  (packets, rings, entrances), plus the step camera and the timeline it drives. */
    const pushSim = () => {
      const s = st();
      const frame = simFrame();
      const shown = frame ? applyFrame(currentPage(s), frame) : currentPage(s);
      simExtras(s, frame, shown);
    };
    const push = () => {
      const s = st();
      const live = liveSnapshot(s);
      // v1.29: while a simulation runs the canvas draws the page as the current step leaves it —
      // a view of the document, never a change to it (state/sim.ts owns the clock)
      const frame = simFrame();
      const shown = frame ? applyFrame(currentPage(s), frame) : currentPage(s);
      lastShown = shown;
      simExtras(s, frame, shown);
      r.setState({ dbMarks: dbMarks(s), liveData: !!live, doc: live ? { ...s.doc, dataSnapshot: live } : s.doc, page: shown, selection: s.selection, hover: s.hover, hoverCol: s.hoverCol, mode: s.mode, flow: s.settings.flow, tagFilter: s.tagFilter || undefined, dropTarget: s.dropTarget, highlight: s.highlight, editingId: s.editingId, anime: s.settings.artStyle !== 'paper', showGrid: s.settings.grid, dark: document.documentElement.dataset.theme === 'dark' || st().settings.theme === 'dark' });
    };
    const validCamera = (camera: SessionCamera | undefined): camera is SessionCamera => !!camera &&
      [camera.x, camera.y, camera.zoom, camera.az, camera.el].every(Number.isFinite) && camera.zoom > 0 && camera.el > 0 && camera.el <= Math.PI / 2;
    const initial = st(), session = readSession(initial.doc.id);
    let docId = initial.doc.id, pageId = initial.pageId;
    let cameras: Record<string, SessionCamera> = {};
    const loadCameras = (saved: ReturnType<typeof readSession>) => {
      cameras = Object.fromEntries(Object.entries(saved?.pageViews ?? {}).filter(([, view]) => validCamera(view.camera)).map(([id, view]) => [id, view.camera!]));
      if (saved?.pageId && validCamera(saved.camera) && !cameras[saved.pageId]) cameras[saved.pageId] = saved.camera;
    };
    const restoreCamera = () => {
      const camera = cameras[pageId];
      // (v1.39.3: in the current 2D/3D mode — a page's camera saved in the other mode used to tilt the canvas)
      if (validCamera(camera)) r.restoreView(camera);
      else r.fitTo(pageBounds(currentPage(st())), false);
      r.holdView();
    };
    loadCameras(session);
    push();
    restoreCamera();
    let previous = '';
    const remember = () => {
      const s = st(), { x, y, zoom, az, el } = r.restingCamera;
      cameras[s.pageId] = { x, y, zoom, az, el };
      const signature = JSON.stringify([s.doc.id, s.pageId, s.mode, s.leftOpen, s.rightOpen, s.present, s.inspectorTab,
        s.sideTab, s.leftTab, s.tool, s.libraryCategory, s.libraryQuery, s.librarySections, s.libraryScrollTop, s.timelineOpen, s.mobileSheet, s.tagFilter, s.pageViews,
        [...s.selection], ...[x, y, zoom, az, el].map((v) => Math.round(v * 1000))]);
      if (signature !== previous) { previous = signature; saveSession({ x, y, zoom, az, el }, cameras); }
    };
    const timer = setInterval(remember, 500);
    addEventListener('pagehide', remember);
    const unsub = useEditor.subscribe((s, prev) => {
      if (s.roomLocked && !prev.roomLocked) { ctl.cancel(); setCtx(null); }
      if (s.doc.id !== docId) {
        docId = s.doc.id; pageId = s.pageId; loadCameras(readSession(docId));
        push(); restoreCamera(); previous = '';
      } else if (s.pageId !== pageId) {
        const { x, y, zoom, az, el } = r.restingCamera;
        cameras[pageId] = { x, y, zoom, az, el };
        pageId = s.pageId;
        push(); restoreCamera();
      } else if (s.sim !== prev.sim && onlySim(s, prev) && lastShown === pageShownNow(s)) { pushSim(); return; } // the clock ticking: no session save either
      else push();
      remember();
    });
    // v1.28 (C4): a sheet or a floating panel must not hide what was just selected — move the camera
    // (animated) until the selection sits in the visible part of the canvas
    let panFrame = 0;
    const ensureVisible = () => {
      cancelAnimationFrame(panFrame);
      panFrame = requestAnimationFrame(() => { panFrame = requestAnimationFrame(() => {
        const s = st(); if (!s.selection.size || ctl.busy || s.present || s.editingId) return;
        const a = safeArea(r.host, true); if (!a.covered || a.right - a.left < 90 || a.bottom - a.top < 90) return;
        const box = selectionBox(r); if (!box) return;
        const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2, m = 28;
        if (cx > a.left + m && cx < a.right - m && cy > a.top + m && cy < a.bottom - m) return;
        const hr = r.host.getBoundingClientRect();
        const from = r.screenToPlane(hr.left + cx, hr.top + cy), to = r.screenToPlane(hr.left + (a.left + a.right) / 2, hr.top + (a.top + a.bottom) / 2);
        if (from && to) r.view.goal = { x: r.view.x + from.x - to.x, y: r.view.y + from.y - to.y, zoom: r.view.zoom };
      }); });
    };
    const unsubPan = useEditor.subscribe((s, prev) => {
      if (s.selection !== prev.selection || s.mobileSheet !== prev.mobileSheet || s.rightOpen !== prev.rightOpen || s.leftOpen !== prev.leftOpen) ensureVisible();
    });
    const onCancel = (e: Event) => { if (ctl.busy) { ctl.cancel(); e.preventDefault(); } };
    const onTip = (e: Event) => setTip((e as CustomEvent).detail);
    addEventListener('isodraw:cancel-gesture', onCancel);
    addEventListener('isodraw:tooltip', onTip);
    // a hover tooltip must not linger over popovers, menus or handles
    const onOver = (e: PointerEvent) => { if (e.target !== r.gl.domElement) setTip(null); };
    el.addEventListener('pointerover', onOver);
    // paste from the system clipboard (images, draw.io XML, Mermaid, our fragments)
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (file) { e.preventDefault(); void A.insertImage(file); return; }
      const text = e.clipboardData?.getData('text/plain');
      if (text) { e.preventDefault(); void A.pasteText(text).catch((err) => st().notify(String(err.message ?? err))); }
    };
    addEventListener('paste', onPaste);
    const onDrop = (e: globalThis.DragEvent) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (!f) return; const at = r.screenToPlane(e.clientX, e.clientY) ?? undefined; (f.type.startsWith('image/') ? A.insertImage(f, at) : A.importFile(f)).catch((err) => st().notify(err.message)); };
    const onDragOver = (e: globalThis.DragEvent) => e.preventDefault();
    el.addEventListener('drop', onDrop); el.addEventListener('dragover', onDragOver);
    return () => { clearInterval(timer); removeEventListener('pagehide', remember); unsub(); unsubPan(); cancelAnimationFrame(panFrame); ctl.dispose(); r.dispose(); A.env.renderer = null; setReady(false); removeEventListener('isodraw:cancel-gesture', onCancel); removeEventListener('isodraw:tooltip', onTip); el.removeEventListener('pointerover', onOver); removeEventListener('paste', onPaste); el.removeEventListener('drop', onDrop); el.removeEventListener('dragover', onDragOver); };
  }, []);

  return (
    <section className="stage" ref={host} tabIndex={-1} aria-label={t('Diagram canvas')} style={{ background: useEditor((s) => currentPage(s).background.color) || undefined }}>
      {ready && feat.rulers && <Rulers />}
      {ready && feat.comments && hasComments && <Suspense fallback={null}><CommentLayer /></Suspense>}
      {ready && <SelectionToolbar moreOpen={!!ctx?.fromMore} onMore={(x, y) => {
        // the "…" button toggles: a second click closes the menu it opened
        if (ctx?.fromMore) { setCtx(null); return; }
        const id = [...st().selection][0]; const p = currentPage(st());
        setCtx({ x, y, fromMore: true, point: A.env.renderer?.screenToPlane(x, y) ?? A.viewCenter(), nodeId: p.nodes.some((n) => n.id === id) ? id : undefined, edgeId: p.edges.some((e) => e.id === id) ? id : undefined });
      }} />}
      {ready && <TextEditor />}
      {ready && feat.minimap && <Minimap />}
      <BackChip />
      {ready && <EmptyCanvas />}
      {ready && <PageLockChip />}
      {ready && <FpsMeter />}
      {ready && <CameraViewPicker onPointerSelection={() => host.current?.focus({ preventScroll: true })} />}
      {ready && <StageBar />}
      {ready && dbPage && <DbStageBar />}
      {ready && <Timeline />}
      {ready && <SimDock />}
      {ready && simOn && <Suspense fallback={null}><SimOverlay /></Suspense>}
      {ready && <SimRouteHint />}
      {ready && <Presence key={st().doc.id} host={host.current} />}
      {ready && <AiCanvasLayer />}
      {ready && <AiHud />}
      <PracticeHost />
      {ctx && <ContextMenu target={ctx} onClose={() => setCtx(null)} />}
      {ready && <SubPeek />}
      {tip && <div className="tip" style={{ left: tip.x + 14, top: tip.y + 14 }} role="tooltip">{tip.text}{tip.link && <span className="tip-l"> ↗ {tip.link}</span>}</div>}
      <input ref={imgInput} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) A.insertImage(f, imgAt.current).catch((err) => st().notify(err.message)); }} />
      <Toast />
    </section>
  );
}

/** Floating dark toolbar above the selection (concept: duplicate · delete · more). */
function SelectionToolbar({ onMore, moreOpen }: { onMore: (x: number, y: number) => void; moreOpen: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const rightOpen = useEditor((s) => s.rightOpen);
  // A single-object toolbar cannot be positioned sensibly over a selection
  // spanning the whole design (Ctrl+A); the inspector handles bulk edits.
  const has = useEditor((s) => {
    const p = currentPage(s), id = [...s.selection][0];
    const node = p.nodes.find((n) => n.id === id), edge = p.edges.find((e) => e.id === id);
    return s.selection.size === 1 && !s.present && !s.editingId && !isPageFullyLocked(p)
      && (!node || !isNodeLocked(p, node)) && (!edge || !p.layers.some((l) => l.id === edge.layerId && l.locked));
  });
  // Placed before the first paint (useLayoutEffect) and then on every drawn frame, so it never
  // flashes in the top-left corner while waiting for the renderer's next frame.
  useLayoutEffect(() => {
    const r = A.env.renderer; if (!r || !has) return;
    const place = () => {
      const el = ref.current; if (!el) return;
      const s = st(), p = currentPage(s);
      const nodes = p.nodes.filter((n) => s.selection.has(n.id));
      let x = 0, y = Infinity, yb = -Infinity; // centre x, top and bottom of the selection on screen
      if (nodes.length) {
        const b = nodes.map(boundsOf);
        const x0 = Math.min(...b.map((q) => q.x)), x1 = Math.max(...b.map((q) => q.x + q.width)), y0 = Math.min(...b.map((q) => q.y)), y1 = Math.max(...b.map((q) => q.y + q.height));
        const z = s.mode === '3d' ? Math.max(...nodes.map((n) => r.topHeight(n.id))) : 0;
        const a = r.planeToScreen((x0 + x1) / 2, y0, z), c = r.planeToScreen(x0, y0, z), d = r.planeToScreen(x1, y0, z);
        x = a.x; y = Math.min(a.y, c.y, d.y);
        yb = Math.max(...[[x0, y1], [x1, y1], [x1, y0], [x0, y0]].map(([px, py]) => r.planeToScreen(px, py, 0).y));
      } else { const id = [...s.selection][0], m = r.midpointOf(id); if (m) { const q = r.planeToScreen(m.x, m.y, 8); x = q.x; y = q.y; yb = q.y; } }
      if (!isFinite(y)) { el.style.visibility = 'hidden'; return; }
      // v1.28 (C4): keep to the part of the canvas that panels and sheets leave visible
      const a = safeArea(r.host);
      const w = el.offsetWidth, h = el.offsetHeight || 42;
      if (y - 100 > a.bottom - h - 6 && a.covered) { el.style.visibility = 'hidden'; return; } // under a sheet: wait for the camera
      // above the selection; v1.39.1: with no room above (a block near the top of the view), below it —
      // it used to jump to the far top-left / top-right corner of the canvas, away from what was clicked.
      // Only when neither fits (a selection taller than the view) does it stay at the top edge, still
      // centred on the selection.
      const above = y - 100, below = yb + 22;
      const top = above >= a.top + 8 ? above : below + h <= a.bottom - 8 ? below : a.top + 8;
      // left/top, not transform: the pop-in animation animates transform and would override it
      el.style.left = `${Math.round(Math.max(a.left + 6, Math.min(a.right - w - 6, x - w / 2)))}px`;
      el.style.top = `${Math.round(top)}px`;
      el.style.visibility = 'visible';
    };
    place();
    return r.onFrame(place);
  }, [has]);
  if (!has) return null;
  const k = (id: string) => { const x = registry.keysFor(id); return x ? ` (${prettyKeys(x)})` : ''; };
  const selIds = [...st().selection], pg = currentPage(st());
  const linked = selIds.length === 1 ? pg.nodes.find((n) => n.id === selIds[0])?.link : undefined;
  return (
    <div className="stb" ref={ref} role="toolbar" aria-label={t('Selection actions')} style={{ visibility: 'hidden' }}>
      {/* v1.28 (C5): with one side panel at a time the Format panel is often closed — open it from here */}
      {!rightOpen && <button type="button" className="stb-format" title={t('Open the Format panel')} onClick={() => st().set({ rightOpen: true })}>{t('Format')}</button>}
      <button type="button" title={t('Duplicate') + k('duplicate')} aria-label={t('Duplicate')} onClick={() => runCommand('duplicate')}><Icon name="copy" size={17} /></button>
      <button type="button" title={t('Copy style') + k('copyStyle')} aria-label={t('Copy style')} onClick={() => runCommand('copyStyle')}><Icon name="brush" size={17} /></button>
      <button type="button" title={t('Delete') + k('delete')} aria-label={t('Delete')} onClick={() => runCommand('delete')}><Icon name="trash" size={17} /></button>
      {linked && <button type="button" title={t('Open link (Alt/⌥+click)')} aria-label={t('Open link')} onClick={() => A.followLink(linked)}><Icon name="link" size={17} /></button>}
      <button type="button" title={t('More')} aria-label={t('More actions')} aria-haspopup="menu" aria-expanded={moreOpen} data-menu-toggle="" className={moreOpen ? 'on' : undefined}
        onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMore(r.left, r.bottom + 4); }}><Icon name="more" size={17} /></button>
    </div>
  );
}

/** A camera view's name. Words like "Back" mean something else on buttons ("go back"), so a view
 *  may have its own translation under "camera:<label>". */
function viewName(key: CameraView) {
  const label = CAMERA_VIEWS[key].label, own = 'camera:' + label, tr = t(own);
  return tr === own ? t(label) : tr;
}

/** DOM text editor positioned over the shape being edited (never typing into WebGL). */
function TextEditor() {
  const editingId = useEditor((s) => s.editingId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const page = currentPage(st());
  const item = editingId ? page.nodes.find((n) => n.id === editingId) ?? page.edges.find((e) => e.id === editingId) : undefined;
  const initial = item ? ('text' in item ? [item.text.title, item.text.subtitle].filter((x) => x != null && x !== '').join('\n') : item.label ?? '') : '';
  useEffect(() => {
    const r = A.env.renderer, el = ref.current; if (!r || !el || !item) return;
    el.value = initial; el.focus(); el.select();
    return r.onFrame(() => {
      const s = st(), p = currentPage(s);
      const n = p.nodes.find((x) => x.id === editingId);
      let q;
      if (n) { const b = boundsOf(n); q = r.planeToScreen(b.x + b.width / 2, b.y + b.height / 2, s.mode === '3d' ? r.topHeight(n.id) : 0); el.style.width = Math.max(160, Math.min(420, b.width * r.view.zoom)) + 'px'; }
      else { const m = r.midpointOf(editingId!); if (!m) return; q = r.planeToScreen(m.x, m.y, 8); }
      el.style.transform = `translate(${q.x}px, ${q.y}px) translate(-50%, -50%)`;
    });
  }, [editingId]); // eslint-disable-line react-hooks/exhaustive-deps
  const commitRef = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => {
    if (!editingId) return;
    const onDrafts = () => commitRef.current?.(true);
    addEventListener(DRAFTS_EVENT, onDrafts);
    return () => removeEventListener(DRAFTS_EVENT, onDrafts);
  }, [editingId]);
  const blocked = !item || isPageFullyLocked(page) || ('text' in item ? isNodeLocked(page, item) : page.layers.some((l) => l.id === item.layerId && l.locked));
  // nothing to edit (the shape is locked, or gone): end the edit, or its label would stay hidden
  useEffect(() => { if (editingId && blocked) st().set({ editingId: undefined, editingColumn: undefined }); }, [editingId, blocked]);
  if (!item || blocked) return null;
  // tables: the heading or one row, edited in place (TableCellEditor)
  if ('kind' in item && item.kind === 'table') return <TableCellEditor id={item.id} />;
  // synchronous on purpose: when the page is closing, the text must be in the document before the
  // crash-recovery copy is written (see DRAFTS_EVENT)
  const commit = (ok: boolean) => {
    if (st().editingId !== item.id) return;
    const v = ref.current?.value ?? '';
    st().set({ editingId: undefined });
    if (!ok || v === initial) return;
    const s = st();
    // co-editing: someone may have changed this text while the editor was open — merge my change
    // into the current text instead of pasting my whole copy over theirs
    if ('text' in item) {
      const isText = item.kind === 'text' || item.type === 'note';
      s.run(updateNodes(s.pageId, [item.id], (n) => {
        const now = [n.text.title, n.text.subtitle].filter((x) => x != null && x !== '').join('\n');
        const merged = now === initial ? v : mergeText(initial, v, now);
        const [title, ...rest] = merged.split('\n');
        n.text = isText ? { title: merged } : { title, subtitle: rest.join('\n') || undefined };
      }, 'Edit text'));
    } else s.run(updateEdges(s.pageId, [item.id], (e) => { const now = e.label ?? ''; e.label = (now === initial ? v : mergeText(initial, v, now)) || undefined; }, 'Edit label'));
  };
  commitRef.current = commit;
  return <textarea ref={ref} className="editor" rows={Math.min(5, initial.split('\n').length + 1)} aria-label={t('Edit label')} placeholder={t('Title (Shift+Enter: new line → subtitle)')}
    onBlur={() => commit(true)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commit(true); } if (e.key === 'Escape') { e.preventDefault(); commit(false); } }} />;
}

function CameraViewPicker({ onPointerSelection }: { onPointerSelection: () => void }) {
  const pointerActivated = useRef(false);
  const visible = useEditor((s) => s.mode === '3d');
  const [preset, setPreset] = useState<CameraView | 'custom'>('isometric');

  useEffect(() => {
    const renderer = A.env.renderer;
    if (!visible || !renderer) return;
    let previous: CameraView | 'custom' | undefined;
    return renderer.onFrame(() => {
      const { goalAz, goalEl } = renderer.view;
      const match = (Object.keys(CAMERA_VIEWS) as CameraView[]).find((key) => {
        const desired = CAMERA_VIEWS[key];
        const diff = goalAz - desired.az;
        return Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))) < .01 && Math.abs(goalEl - desired.el) < .01;
      }) ?? 'custom';
      if (match !== previous) { previous = match; setPreset(match); }
    });
  }, [visible]);

  if (!visible) return null;
  return <Select className="camera-view-picker" aria-label={t('3D camera view')} value={preset}
    onPointerDown={() => { pointerActivated.current = true; }}
    onKeyDown={() => { pointerActivated.current = false; }}
    onBlur={() => { pointerActivated.current = false; }}
    onChange={(e) => {
      A.env.renderer?.setCameraView(e.currentTarget.value as CameraView);
      if (pointerActivated.current) onPointerSelection();
    }}>
    <option value="custom" disabled>{t('Custom angle')}</option>
    {(Object.keys(CAMERA_VIEWS) as CameraView[]).map((key) => <option key={key} value={key}>{viewName(key)}</option>)}
  </Select>;
}

function StageBar() {
  const anyTemplate = useAnyTemplate(useOrg((s) => s.assets.filter((a) => a.kind === 'template').length));
  const mode = useEditor((s) => s.mode);
  const [orbiting, setOrbiting] = useState(false);
  useEffect(() => {
    const r = A.env.renderer; if (!r) return;
    r.host.classList.toggle('orbit-active', orbiting && mode === '3d');
    return () => { r.host.classList.remove('orbit-active'); };
  }, [orbiting, mode]);
  const pageId = useEditor((s) => s.pageId), settings = useEditor((s) => s.settings);
  const rulersOn = useServerConfig((s) => s.features.rulers !== false);
  const [zoom, setZoom] = useState(1);
  const [menu, setMenu] = useState<CtxTarget | null>(null);
  // v1.28: when the bar is narrow (laptop with both panels, tablet, phone) the secondary view
  // controls move into this menu (CSS container query on .sbar), so page navigation never gets covered
  const [viewMenu, setViewMenu] = useState<HTMLElement | null>(null);
  const readOnly = useEditor((s) => s.readOnly);
  const openAt = (id: string, x: number, y: number) => setMenu({ pageId: id, x, y, point: A.viewCenter() });

  useEffect(() => { const r = A.env.renderer; if (!r) return; let last = 0; return r.onFrame(() => { const z = Math.round(r.view.zoom * 100); if (z !== last) { last = z; setZoom(z / 100); } }); }, []);
  const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  return (
    <div className="sbar">
      <PageTabs pageId={pageId} menuPageId={menu?.pageId} readOnly={readOnly} templates={anyTemplate}
        onTabMenu={(id, x, y) => { if (menu?.pageId === id) setMenu(null); else openAt(id, x, y); }} onPick={() => setMenu(null)} />
      {menu && !readOnly && <ContextMenu key={menu.pageId} target={menu} onClose={() => setMenu(null)} />}
      <div className="zoomer">
        {mode === '3d' && <button type="button" className={'btn sm z-orbit' + (orbiting ? ' on' : '')} aria-pressed={orbiting} aria-label={t('Orbit')} title={t('Drag empty canvas to orbit. Drag shapes to edit. Alt + drag also orbits.')} onClick={() => setOrbiting(!orbiting)}><Icon name="orbitR" size={16} /> <span className="z-label">{t('Orbit')}</span></button>}
        <button type="button" className="ib zopt" title={t('Zoom to selection')} aria-label={t('Zoom to selection')} onClick={A.zoomSelection}><Icon name="target" size={17} /></button>
        <button type="button" className="ib z-fit" title={t('Zoom to fit')} aria-label={t('Zoom to fit')} onClick={A.fit}><Icon name="fit" size={17} /></button>
        <button type="button" className="ib zopt" title={t('Fullscreen')} aria-label={t('Fullscreen')} onClick={fullscreen}><Icon name="fullscreen" size={17} /></button>
        <span className="sep zopt" />
        <button type="button" className="ib z-out" aria-label={t('Zoom out')} onClick={() => runCommand('zoomOut')}><Icon name="minus" size={17} /></button>
        <ZoomField zoom={zoom} />
        <button type="button" className="ib z-in" aria-label={t('Zoom in')} onClick={() => runCommand('zoomIn')}><Icon name="plus" size={17} /></button>
        <span className="sep zopt" />
        <button type="button" className={'ib zopt' + (settings.grid ? ' on' : '')} aria-pressed={settings.grid} title={t('Grid')} aria-label={t('Toggle grid')} onClick={() => runCommand('grid')}><Icon name="grid" size={17} /></button>
        <button type="button" className={'ib zopt fps-toggle' + (settings.fpsMeter ? ' on' : '')} aria-pressed={settings.fpsMeter} title={t(settings.fpsMeter ? 'Hide FPS' : 'Show FPS') + (registry.keysFor('fpsMeter') ? ` (${prettyKeys(registry.keysFor('fpsMeter')!)})` : '')} aria-label={t(settings.fpsMeter ? 'Hide FPS' : 'Show FPS')} onClick={() => runCommand('fpsMeter')}><Icon name="pulse" size={17} /></button>
        {rulersOn && <button type="button" className={'ib zopt' + (settings.rulers ? ' on' : '')} aria-pressed={settings.rulers} title={(settings.rulers ? t('Hide rulers') : t('Show rulers')) + (mode === '3d' ? ' — ' + t('rulers show in 2D view') : '')} aria-label={t('Rulers')} onClick={() => runCommand('rulers')}><Icon name="ruler" size={17} /></button>}
        <button type="button" className={'ib z-more' + (viewMenu ? ' on' : '')} data-menu-toggle="" aria-haspopup="menu" aria-expanded={!!viewMenu} title={t('View options')} aria-label={t('View options')}
          onClick={(e) => setViewMenu(viewMenu ? null : e.currentTarget)}><Icon name="more" size={17} /></button>
      </div>
      {viewMenu && <PopMenu anchor={viewMenu} placement="above" label={t('View options')} onClose={() => setViewMenu(null)} items={[
        { label: t('Zoom to fit'), icon: 'fit', run: A.fit },
        { label: t('Zoom to selection'), icon: 'target', run: A.zoomSelection },
        { label: t('Fullscreen'), icon: 'fullscreen', run: fullscreen },
        { sep: true },
        { label: t('Grid'), checked: settings.grid, run: () => runCommand('grid') },
        { label: t('Show FPS'), checked: settings.fpsMeter, kbd: registry.keysFor('fpsMeter') ? prettyKeys(registry.keysFor('fpsMeter')!) : undefined, run: () => runCommand('fpsMeter') },
        ...(rulersOn ? [{ label: t('Rulers'), checked: settings.rulers, run: () => runCommand('rulers') }] : []),
      ]} />}
    </div>
  );
}

/** v1.24: on a page the owner locked to other people — "view only on this page", and who may edit it */
function PageLockChip() {
  const locked = useEditor((s) => s.lockedPages.has(s.pageId) && !s.readOnly && !s.present), pageId = useEditor((s) => s.pageId), docId = useEditor((s) => s.doc.id);
  const lock = useCloud((s) => s.access?.id === docId ? s.access.locks.find((l) => l.pageId === pageId) : undefined);
  if (!locked) return null;
  return <div className="pg-lock-note" role="status" title={lockLine(lock, false)}><Icon name="lock" size={13} /> <span>{t('View only on this page')}</span></div>;
}

/** v1.24: who may edit a page with chosen editors, for a tooltip */
const lockLine = (lock: PageLockInfo | undefined, canEdit: boolean) => {
  const names = lock?.editors.join(', ') ?? '';
  if (canEdit) return names ? t('only {names} (and the owner, managers) can edit this page', { names }) : t('only the owner and managers can edit this page');
  return names ? t('only {names} can edit this page — you can view it', { names }) : t('only the owner and managers can edit this page — you can view it');
};

/** Native page drag is scoped to this project and never changes the active page on start/drop.
 *  The document is changed exactly once, on a valid drop (one undo entry). */
function usePageDrag(readOnly: boolean, axis: 'x' | 'y', onStart?: () => void) {
  const source = useRef<{ id: string; docId: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [target, setTarget] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const clear = useCallback(() => { source.current = null; setDragId(null); setTarget(null); }, []);
  useEscapeLayer(dragId !== null, clear, 90);
  useEffect(() => { window.addEventListener('blur', clear); return () => window.removeEventListener('blur', clear); }, [clear]);
  useEffect(() => { if (readOnly) clear(); }, [readOnly, clear]);
  const valid = (id: string) => !readOnly && !st().readOnly && !st().present && source.current && source.current.docId === st().doc.id && source.current.id !== id;
  const sideAt = (e: ReactDragEvent<HTMLElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return (axis === 'x' ? e.clientX < r.left + r.width / 2 : e.clientY < r.top + r.height / 2) ? 'before' as const : 'after' as const;
  };
  return {
    classFor: (id: string) => (dragId === id ? ' pg-dragging' : '') + (target?.id === id ? ` pg-drop-${target.side}` : ''),
    propsFor: (id: string) => ({
      draggable: !readOnly,
      onDragStart: (e: ReactDragEvent<HTMLElement>) => {
        if (readOnly || st().readOnly || st().present) { e.preventDefault(); return; }
        e.stopPropagation();
        source.current = { id, docId: st().doc.id };
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-isodraw-page', id);
        setDragId(id); setTarget(null); onStart?.();
      },
      onDragOver: (e: ReactDragEvent<HTMLElement>) => {
        if (!valid(id)) { if (source.current) setTarget(null); return; }
        e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move';
        const side = sideAt(e);
        setTarget((old) => old?.id === id && old.side === side ? old : { id, side });
      },
      onDragLeave: (e: ReactDragEvent<HTMLElement>) => {
        if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
        setTarget((old) => old?.id === id ? null : old);
      },
      onDrop: (e: ReactDragEvent<HTMLElement>) => {
        if (!source.current) return;
        e.preventDefault(); e.stopPropagation();
        if (valid(id)) A.movePageTo(source.current.id, id, sideAt(e));
        clear();
      },
      onDragEnd: clear,
    }),
  };
}

/** Page tabs. Tabs that do not fit go behind a "⋯ +N" button that lists every page; the current
 *  page always stays visible. Overflowed tabs stay in the DOM (absolutely placed, invisible) so
 *  their widths can still be measured when the bar grows again. */
function PageTabs({ pageId, menuPageId, readOnly, templates, onTabMenu, onPick }: {
  pageId: string; menuPageId?: string; readOnly: boolean; templates: boolean;
  onTabMenu: (id: string, x: number, y: number) => void; onPick: () => void;
}) {
  const pages = useEditor((s) => s.doc.pages);
  // v1.24: pages with chosen editors — read-only for me (locked) or limited to some people (mine to change)
  const locked = useEditor((s) => s.lockedPages), docId = useEditor((s) => s.doc.id);
  const locks = useCloud((s) => s.access?.id === docId ? s.access.locks : undefined);
  const lockOf = (id: string): PageLockInfo | undefined => locks?.find((l) => l.pageId === id);
  const bar = useRef<HTMLDivElement>(null), moreBtn = useRef<HTMLButtonElement>(null), tail = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<string[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const drag = usePageDrag(readOnly, 'x', onPick);
  const sig = pages.map((p) => p.id + '\u0001' + p.name + (locked.has(p.id) ? '\u0003' : lockOf(p.id) ? '\u0004' : '')).join('\u0002');

  const layout = useCallback(() => {
    const el = bar.current; if (!el) return;
    const tabs = [...el.querySelectorAll<HTMLElement>(':scope > .pg')];
    const ids = tabs.map((x) => x.dataset.id ?? '');
    // v1.28: the current tab may shrink (ellipsis) when space is short, so measure every tab at its
    // natural width; the class is removed again before the browser paints
    el.classList.add('pg-measure');
    const w = tabs.map((x) => x.offsetWidth);
    const gap = parseFloat(getComputedStyle(el).columnGap) || 4;
    // the tail (⋯, +, From template) without the ⋯ button, which only counts when it is needed
    const moreW = moreBtn.current?.offsetWidth ?? 0;
    const tailW = (tail.current?.offsetWidth ?? 0) - (moreW ? moreW + gap : 0);
    el.classList.remove('pg-measure');
    const avail = el.clientWidth - tailW - gap;
    const total = w.reduce((a, b) => a + b + gap, 0);
    let next: string[] = [];
    if (total > avail && ids.length > 1) {
      let budget = avail - (moreW || 50) - gap;
      const at = Math.max(0, ids.indexOf(pageId));
      const keep = new Set<number>([at]); budget -= w[at] + gap;
      for (let i = 0; i < ids.length; i++) {
        if (i === at) continue;
        if (w[i] + gap > budget) break;
        keep.add(i); budget -= w[i] + gap;
      }
      next = ids.filter((_, i) => !keep.has(i));
    }
    setHidden((old) => old.length === next.length && old.every((x, i) => x === next[i]) ? old : next);
  }, [pageId]);

  useLayoutEffect(() => { layout(); }, [layout, sig, templates]);
  useEffect(() => {
    const el = bar.current; if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => layout()); ro.observe(el);
    void document.fonts?.ready.then(() => layout());
    return () => ro.disconnect();
  }, [layout]);

  const off = new Set(hidden);
  return <div ref={bar} className="pages" role="tablist" aria-label={t('Pages')}>
    {pages.map((p, i) => {
      const gone = off.has(p.id);
      const mine = locked.has(p.id), lock = lockOf(p.id);
      const lockText = mine ? lockLine(lock, false) : lock ? lockLine(lock, true) : '';
      // v1.28: the tab shows the page name only; the number stays in the accessible name, the tooltip
      // and the All pages list (it used to read "Page 1: Page 1" and cost ~60 px per tab)
      const fullName = `${t('Page')} ${i + 1}: ${p.name}`;
      return <div key={p.id} className={'pg' + (gone ? ' off' : '') + (p.id === pageId ? ' cur' : '') + drag.classFor(p.id)} data-id={p.id} aria-hidden={gone || undefined}>
        <button type="button" role="tab" aria-selected={p.id === pageId} className={(p.id === pageId ? 'on' : '') + (mine ? ' pg-locked' : '')} tabIndex={gone ? -1 : undefined}
          data-page-tab={p.id} data-locked={mine ? 'me' : lock ? 'some' : undefined} aria-haspopup="menu" aria-expanded={menuPageId === p.id} aria-label={fullName} title={`${fullName}${lockText ? ' — ' + lockText : ''}`}
          {...drag.propsFor(p.id)}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!readOnly) onTabMenu(p.id, e.clientX, e.clientY); }}
          onClick={(e) => {
            if (p.id === pageId && !readOnly) { const rect = e.currentTarget.getBoundingClientRect(); onTabMenu(p.id, rect.left, rect.top); }
            else { onPick(); st().setPage(p.id); }
          }}>
          {p.name || fullName}
          {(mine || lock) && <Icon name="lock" size={12} className={'pg-lock' + (mine ? ' me' : '')} />}
        </button>
      </div>;
    })}
    <div ref={tail} className="pg-tail">
      {(hidden.length > 0 || listOpen) && <button ref={moreBtn} type="button" className="ib pg-more" data-menu-toggle
        aria-haspopup="menu" aria-expanded={listOpen} title={t('All pages')} aria-label={`${t('All pages')} (${pages.length})`}
        onClick={() => setListOpen((v) => !v)}><Icon name="more" size={16} />{hidden.length > 0 && <span className="pg-count">+{hidden.length}</span>}</button>}
      <button type="button" className="ib" title={t('New page')} aria-label={t('New page')} disabled={readOnly} onClick={() => A.newPage()}><Icon name="plus" size={16} /></button>
      {templates && <button type="button" className="ib pg-tpl" title={t('New page from template…')} aria-label={t('From template')} disabled={readOnly} onClick={() => st().set({ dialog: 'templates' })}><Icon name="file" size={16} /></button>}
    </div>
    {listOpen && moreBtn.current && <PageList anchor={moreBtn.current} pages={pages} pageId={pageId} hidden={off} readOnly={readOnly}
      onClose={() => setListOpen(false)}
      onPick={(id) => { setListOpen(false); onPick(); st().setPage(id); }}
      onMenu={(id, x, y) => { setListOpen(false); onTabMenu(id, x, y); }} />}
  </div>;
}

/** Every page in a list above the "⋯" button; filter box once there are many pages. */
function PageList({ anchor, pages, pageId, hidden, readOnly, onClose, onPick, onMenu }: {
  anchor: HTMLElement; pages: { id: string; name: string }[]; pageId: string; hidden: Set<string>; readOnly: boolean;
  onClose: () => void; onPick: (id: string) => void; onMenu: (id: string, x: number, y: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const drag = usePageDrag(readOnly, 'y');
  const [pos, setPos] = useState<{ left: number; bottom: number; maxH: number }>(() => place(anchor));
  function place(a: HTMLElement) {
    const r = a.getBoundingClientRect(), vw = window.innerWidth;
    return { left: Math.max(8, Math.min(r.left, vw - 8 - Math.min(340, vw - 16))), bottom: window.innerHeight - r.top + 6, maxH: Math.max(160, r.top - 16) };
  }
  useEffect(() => {
    const away = (e: PointerEvent) => { const el = e.target as Element; if (!box.current?.contains(el) && !el.closest?.('.pg-more')) onClose(); };
    const re = () => setPos(place(anchor));
    document.addEventListener('pointerdown', away, true); window.addEventListener('resize', re);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', re); };
  }, [anchor, onClose]);
  useEffect(() => {
    if (pages.length > 8) search.current?.focus();
    else box.current?.querySelector<HTMLElement>('.mi.cur')?.focus();
    box.current?.querySelector<HTMLElement>('.mi.cur')?.scrollIntoView({ block: 'nearest' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEscapeLayer(true, () => { onClose(); anchor.blur(); }, 40);
  const needle = q.trim().toLowerCase();
  const rows = pages.map((p, i) => ({ p, i })).filter(({ p, i }) => !needle || `${i + 1} ${p.name}`.toLowerCase().includes(needle));
  const move = (e: { key: string; preventDefault(): void }) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(box.current?.querySelectorAll<HTMLElement>('.mi') ?? [])]; if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length + (at < 0 && e.key === 'ArrowUp' ? 1 : 0)) % items.length].focus();
  };
  return createPortal(<div ref={box} className="ctx menu pg-list" role="menu" aria-label={t('All pages')} onKeyDown={move}
    style={{ left: pos.left, top: 'auto', bottom: pos.bottom, maxHeight: Math.min(pos.maxH, 460) }}>
    <div className="mh muted small">{t('All pages')} · {pages.length}</div>
    {pages.length > 8 && <input ref={search} className="pg-search" type="search" value={q} placeholder={t('Find a page…')} aria-label={t('Find a page…')}
      onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && rows[0]) onPick(rows[0].p.id); else move(e); }} />}
    <div className="pg-rows">
      {rows.map(({ p, i }) => <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === pageId} aria-label={`${t('Page')} ${i + 1}: ${p.name}`}
        className={'mi' + (p.id === pageId ? ' cur' : '') + (hidden.has(p.id) ? ' was-hidden' : '') + drag.classFor(p.id)}
        {...drag.propsFor(p.id)}
        onClick={() => onPick(p.id)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!readOnly) onMenu(p.id, e.clientX, e.clientY); }}>
        <span className="pg-no">{i + 1}</span><span className="lb">{p.name}</span><span className="pg-check" aria-hidden="true">{p.id === pageId ? '✓' : ''}</span>
      </button>)}
      {!rows.length && <div className="mh muted small">{t('No page matches')}</div>}
    </div>
  </div>, document.body);
}

/** The zoom percentage: click it and type a value (8–800 %), Enter applies, Esc cancels. */
function ZoomField({ zoom }: { zoom: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (draft !== null) input.current?.select(); }, [draft !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const apply = () => {
    const v = parseFloat((draft ?? '').replace(',', '.').replace('%', ''));
    if (Number.isFinite(v) && v > 0) A.env.renderer?.setZoom(Math.min(800, Math.max(8, v)) / 100);
    setDraft(null);
  };
  if (draft === null) return <button type="button" className="zv" title={t('Click to type a zoom level')} aria-label={t('Zoom level')} onClick={() => setDraft(String(Math.round(zoom * 100)))}>{Math.round(zoom * 100)}%</button>;
  return <span className="zv zv-edit">
    <input ref={input} value={draft} inputMode="decimal" aria-label={t('Zoom level (%)')} maxLength={5}
      onChange={(e) => setDraft(e.target.value.replace(/[^0-9.,%]/g, ''))}
      onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); apply(); } else if (e.key === 'Escape') { e.preventDefault(); setDraft(null); } }}
      onBlur={apply} />%</span>;
}

function Toast() {
  const toast = useEditor((s) => s.toast);
  const [show, setShow] = useState(false);
  useEffect(() => { if (!toast) return; setShow(true); const t = setTimeout(() => setShow(false), 2400); return () => clearTimeout(t); }, [toast]);
  // rendered on <body>: inside the canvas (its own stacking context) it sat behind open dialogs
  return createPortal(<div className={'toast' + (show ? ' on' : '')} role="status" aria-live="polite">{toast?.msg}</div>, document.body);
}

/** v1.28 (C9): an empty page says how to start instead of showing a bare grid. Small and near the
 *  top, so it never sits where people draw; gone as soon as the page has a shape. */
function EmptyCanvas() {
  const feat = useServerConfig((s) => s.features);
  const anyTemplate = useAnyTemplate(useOrg((s) => s.assets.filter((a) => a.kind === 'template').length));
  const empty = useEditor((s) => { const p = currentPage(s); return !p.nodes.length && !p.edges.length && !s.present && !s.readOnly && s.tool === 'select'; });
  const pageId = useEditor((s) => s.pageId), set = useEditor((s) => s.set);
  const [hidden, setHidden] = useState<string | null>(null);
  if (!empty || hidden === pageId || EMBED) return null;
  return <div className="canvas-empty" role="note" aria-label={t('This page is empty')}>
    <button type="button" className="ib xs canvas-empty-x" aria-label={t('Hide')} title={t('Hide')} onClick={() => setHidden(pageId)}><Icon name="close" size={13} /></button>
    <b>{t('This page is empty')}</b>
    <p className="muted small">{t('Start from a template, drag a shape from the library, or import a file.')}</p>
    <div className="canvas-empty-acts">
      {anyTemplate && <button type="button" className="btn sm primary" onClick={() => set({ dialog: 'templates' })}><Icon name="file" size={14} /> {t('Templates…')}</button>}
      <button type="button" className="btn sm" onClick={() => set({ leftOpen: true, leftTab: 'shapes', mobileSheet: null })}><Icon name="grid" size={14} /> {t('Shape library')}</button>
      {feat.importFiles && <button type="button" className="btn sm" onClick={() => set({ dialog: 'import' })}><Icon name="upload" size={14} /> {t('Import a file…')}</button>}
    </div>
    <button type="button" className="link small" onClick={() => set({ dialog: 'intro' })}>{t('Quick introduction (4 steps)')}</button>
  </div>;
}

/** "← Back to …" after following a link into a sub-diagram. */
function BackChip() {
  const back = useEditor((s) => s.pageBack), pages = useEditor((s) => s.doc.pages);
  const prev = back.length ? pages.find((p) => p.id === back[back.length - 1]) : undefined;
  if (!prev) return null;
  return <button type="button" className="back-chip btn sm" onClick={() => A.pageBackOne()} title={t('Back to the page you came from')}><Icon name="chevronLeft" size={15} />{t('Back to')} {prev.name}</button>;
}

function PracticeHost() {
  const practice = useEditor((s) => !!s.practice);
  return practice ? <Suspense fallback={null}><PracticeGuide /></Suspense> : null;
}
