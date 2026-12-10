import { capTableDocument } from '../core/tableLayout';
/**
 * Editor state (Zustand). The document is immutable; every change goes through
 * `run(command)` (or a begin/preview/commit transaction for continuous gestures),
 * so undo/redo, autosave and future collaboration share one stream of changes.
 */
import { EMBED } from './embed';
import { create } from 'zustand';
import { changesConstrainedGeometry, changesFullyLockedPage, changesLockedLayers } from '../core/layerLock';
import { changedLockedPages, keepLockedPages } from '../core/pageAccess';
import { History, type Command } from '../core/history';
import { createDocument, pageById } from '../core/model';
import type { Fragment, StyleClip } from '../core/ops';
import type { DiagramDocument, DiagramPage, Id } from '../core/types';
import type { DiagramCategory } from '../core/shapes';

export type Tool = 'select' | 'connect' | 'rect' | 'diamond' | 'ellipse' | 'text' | 'container' | 'image' | 'hand' | 'comment' | 'freehand';
export type InspectorTab = 'style' | 'text' | 'details' | 'arrange' | 'data' | 'actions' | 'animate' | 'issues' | 'components';
export type Dialog = null | 'palette' | 'tour' | 'templates' | 'import' | 'export' | 'shortcuts' | 'settings' | 'projects' | 'rename' | 'find' | 'history' | 'editStyle' | 'editData' | 'guide' | 'intro' | 'account' | 'share' | 'pageEditors' | 'versions' | 'trash' | 'conflict' | 'admin' | 'ai' | 'dbMigration' | 'dbCatalog' | 'dbQuery' | 'dbSample' | 'dbAi' | 'dbGit';
export type DbMark = 'add' | 'change' | 'rename';
export interface DbCompare { pageId: Id; label: string; tables: Record<string, DbMark>; columns: Record<string, Record<string, DbMark>>; dropped: string[]; droppedColumns: Record<string, string[]> }
export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'local';

export type LeftTab = 'shapes' | 'layers' | 'comments';

export interface SimPlayback {
  /** ms from the start of the simulation of the page being shown */
  at: number;
  playing: boolean;
  /** 0.25–4; 1 = real time */
  speed: number;
  /** the canvas is showing simulated state (preview or Present), not the document's own look */
  on: boolean;
  /** the page whose simulation `at` belongs to; switching pages restarts the clock */
  pageId: Id | null;
  /** manual zoom/pan during a run suspends the step camera until Fit or the next step */
  cameraHeld: boolean;
  /** bumped by Fit: the step's camera (or its focus) is framed again */
  fitSeq: number;
  /** the guide card is folded away (view preference for this run) */
  guideHidden?: boolean;
  /** a video is being recorded: panels and the HTML overlay step aside, the clock is the recorder's */
  recording?: boolean;
}
export const SIM_OFF: SimPlayback = { at: 0, playing: false, speed: 1, on: false, pageId: null, cameraHeld: false, fitSeq: 0 };
export interface Settings { grid: boolean; snap: boolean; guides: boolean; minimap: boolean; flow: boolean; legend: boolean; autoGrow: boolean; theme: 'paper' | 'dark' | 'contrast'; artStyle: 'anime' | 'paper'; language: 'en' | 'vi'; shortcuts: Record<string, string>; author: string; showComments: boolean; rulers: boolean; fpsMeter: boolean;
  /** v1.28 (C5): on screens narrower than 1440 px keep one side panel open at a time */
  onePanel: boolean;
  /** v1.34 dock layout: where the simulation panel and the timeline sit, and whether the side panels
   *  swap sides (Shapes on the right, Format on the left) */
  simDock?: DockSide; panelSides?: 'default' | 'swapped' }
export type DockSide = 'bottom' | 'top' | 'left' | 'right';
/** What each page remembers when you leave it. (Older saved sessions may carry panel fields too;
 *  they are no longer restored per page — the panels are one layout for the document.) */
export interface PageViewState {
  selection: Id[]; tagFilter: string; mode: '2d' | '3d'; inspectorTab?: InspectorTab; timelineOpen?: boolean;
  tool?: Tool; sideTab?: 'layers' | 'comments'; leftOpen?: boolean; rightOpen?: boolean;
  libraryCategory?: 'all' | DiagramCategory; libraryQuery?: string;
  librarySections?: Record<string, boolean>; libraryScrollTop?: number;
}

const NO_LOCKS: ReadonlySet<Id> = new Set();

export interface EditorState {
  doc: DiagramDocument;
  pageId: Id;
  /** pages visited by following links (sub-diagrams), newest last — powers the Back chip */
  pageBack: Id[];
  /** Editing context for inactive pages. Canvas cameras are saved alongside it in the UI session. */
  pageViews: Record<Id, PageViewState>;
  selection: Set<Id>;
  hover?: Id;
  /** the table row under the pointer (database diagrams: its relationships light up) */
  hoverCol?: string;
  /** a database page compared with an older schema: what was added / changed / renamed is coloured on
   *  the diagram (keys: "schema.table"; not saved, not shared) */
  dbCompare?: DbCompare;
  dropTarget?: Id;
  highlight: Set<Id>;
  tool: Tool;
  placeType?: string;
  mode: '2d' | '3d';
  settings: Settings;
  tagFilter: string;
  inspectorTab: InspectorTab;
  practice?: { lesson: number; pageId: Id; previousPageId: Id; existingPages: Id[] };
  libraryCategory: 'all' | DiagramCategory;
  libraryQuery: string;
  librarySections: Record<string, boolean>;
  libraryScrollTop: number;
  timelineOpen: boolean;
  /** v1.29: the step-simulation panel under the canvas */
  simOpen: boolean;
  /** v1.29: the one playback clock — step simulations, keyframe tracks, packets and the guide all
   *  read `at` from here, so nothing runs a second player of its own. View state: never saved. */
  sim: SimPlayback;
  leftOpen: boolean;
  rightOpen: boolean;
  mobileSheet: null | 'inspector' | 'layers';
  /** right panel bottom half (before v1.28; kept for older saved sessions) */
  sideTab: 'layers' | 'comments';
  /** v1.28 (C5): what the left panel shows — the shape library, the page's layers or its comments */
  leftTab: LeftTab;
  /** open comment thread, or a draft being written at a point */
  commentUi: null | { id: Id } | { draft: { x: number; y: number; nodeId?: Id } };
  dialog: Dialog;
  /** the DBML code panel next to the canvas (database pages) */
  dbmlOpen: boolean;
  present: boolean;
  /** shared view-only project: every edit command is refused */
  readOnly: boolean;
  /** Admin room lock: independent of maintenance and ordinary view-only shares. */
  roomLocked: boolean;
  /** v1.24: pages of this cloud project this person may not change (the owner chose other editors) */
  lockedPages: ReadonlySet<Id>;
  /** why it is read-only when that is not a view-only share (maintenance) */
  readOnlyReason?: string;
  /** v1.22: an admin / support looking at someone's project (read-only, never saved here) */
  inspecting?: { name: string; owner: string; backTo: string | null };
  liveData?: { key: string; snapshot?: object; state: 'loading' | 'ready' | 'error'; updatedAt?: number; error?: string };
  editingId?: Id;
  /** a table row being edited on the canvas (valid while editingId === id) */
  editingColumn?: { id: Id; column: string };
  saveState: SaveState;
  toast?: { msg: string; id: number };
  canUndo: boolean;
  canRedo: boolean;
  undoLabel?: string;
  redoLabel?: string;
  clipboard?: Fragment;
  styleClip?: StyleClip;
  run: (cmd: Command) => boolean;
  begin: (label: string) => void;
  preview: (cmd: Command) => void;
  commit: () => boolean;
  cancel: () => boolean;
  undo: () => void;
  redo: () => void;
  setDoc: (doc: DiagramDocument, keepHistory?: boolean) => void;
  setPage: (id: Id) => void;
  select: (ids: Id[] | Set<Id>, mode?: 'replace' | 'add' | 'toggle') => void;
  set: (p: Partial<EditorState>) => void;
  setSettings: (p: Partial<Settings>) => void;
  notify: (msg: string) => void;
}

export const history = new History(200);

import { setLang, t as translate } from '../i18n';
/** Admin-chosen default language (set by state/cloud.ts from /api/config). */
const serverDefaultLang = (): 'en' | 'vi' | null => {
  try { const v = localStorage.getItem('isodraw.lang.server'); return v === 'vi' || v === 'en' ? v : null; } catch { return null; }
};
const loadSettings = (): Settings => {
  const d: Settings = { onePanel: true, fpsMeter: false, grid: true, snap: true, guides: true, minimap: true, flow: true, legend: false, autoGrow: true, theme: 'paper', artStyle: 'anime', language: serverDefaultLang() ?? (typeof navigator !== 'undefined' && /^vi\b/i.test(navigator.language ?? '') ? 'vi' : 'en'), shortcuts: {}, author: '', showComments: true, rulers: true };
  try { const s = { ...d, ...JSON.parse(localStorage.getItem('isodraw.settings') ?? '{}') } as Settings; setLang(s.language === 'vi' ? 'vi' : 'en'); return s; } catch { setLang(d.language); return d; }
};

let toastId = 0;

/* ----------------------------------------------------- UI state persistence
 * Every workspace action the user takes (active inspector tab, open panels,
 * tool, 2D/3D, library category, collapsed sections…) is written to
 * localStorage so an F5 restores the exact state, not the defaults. */
const UI_KEY = 'isodraw.ui';
interface PersistedUi {
  mode?: '2d' | '3d'; tool?: Tool; inspectorTab?: InspectorTab; sideTab?: 'layers' | 'comments'; leftTab?: LeftTab;
  leftOpen?: boolean; rightOpen?: boolean; timelineOpen?: boolean;
  libraryCategory?: EditorState['libraryCategory']; librarySections?: Record<string, boolean>;
}
function loadUi(): PersistedUi {
  try { const v = JSON.parse(localStorage.getItem(UI_KEY) || '{}'); return v && typeof v === 'object' ? v as PersistedUi : {}; }
  catch { return {}; }
}
const UI0 = loadUi();
let uiTimer: ReturnType<typeof setTimeout> | undefined;
let uiPending: EditorState | null = null;
function persistUiNow(s: EditorState) {
  if (EMBED) return; // the embedded viewer leaves this browser's own UI state alone
  try {
    localStorage.setItem(UI_KEY, JSON.stringify({
      mode: s.mode, tool: s.tool, inspectorTab: s.inspectorTab, sideTab: s.sideTab, leftTab: s.leftTab,
      leftOpen: s.leftOpen, rightOpen: s.rightOpen, timelineOpen: s.timelineOpen,
      libraryCategory: s.libraryCategory, librarySections: s.librarySections,
    } satisfies PersistedUi));
  } catch { /* private browsing */ }
}
function persistUi(s: EditorState) {
  clearTimeout(uiTimer);
  uiPending = s;
  uiTimer = setTimeout(() => { uiPending = null; persistUiNow(s); }, 250);
}

/** Edits made on the canvas to a database page are written into its DBML (state/dbml.ts installs
 *  this when such a page exists): the code change is part of the same undo step as the edit. */
type DocHook = (base: DiagramDocument, next: DiagramDocument) => DiagramDocument;
let canvasSync: DocHook | null = null;
export const setCanvasSync = (fn: DocHook | null) => { canvasSync = fn; };

export const useEditor = create<EditorState>((set, get) => {
  const doc0 = createDocument('Untitled diagram');
  const sync = () => ({ canUndo: history.canUndo, canRedo: history.canRedo, undoLabel: history.undoLabel, redoLabel: history.redoLabel });
  const prune = (doc: DiagramDocument, pageId: Id, sel: Set<Id>) => {
    const p = pageById(doc, pageId); if (!p) return new Set<Id>();
    const ids = new Set([...p.nodes.map((n) => n.id), ...p.edges.map((e) => e.id)]);
    const next = new Set([...sel].filter((id) => ids.has(id)));
    return next.size === sel.size ? sel : next;
  };
  /** undo / redo never change a page that is locked for this person: it stays as it is now */
  const keepLocked = (d: DiagramDocument | null | undefined) => d && get().lockedPages.size ? keepLockedPages(get().doc, d, get().lockedPages) : d;
  const execute = (doc: DiagramDocument, cmd: Command) => history.execute(doc, {
    ...cmd,
    apply(base) {
      const next = cmd.apply(base);
      if (next !== base && get().lockedPages.size && changedLockedPages(base, next, get().lockedPages).length) {
        get().notify('This page is locked — only the people the owner chose can edit it');
        return base;
      }
      if (next !== base && changesFullyLockedPage(base, next, get().pageId)) {
        get().notify('Page locked. Unlock a layer in Layers before editing this page or its data.');
        return base;
      }
      if (next !== base && changesLockedLayers(base, next)) {
        get().notify('This edit affects a locked layer. Unlock it in Layers to edit.');
        return base;
      }
      if (next !== base && changesConstrainedGeometry(base, next)) {
        get().notify('Position or size is locked. Check Arrange → Constraints.');
        return base;
      }
      return next === base ? base : capTableDocument(canvasSync ? canvasSync(base, next) : next);
    }
  });
  return {
    doc: doc0, pageId: doc0.pages[0].id, pageBack: [], pageViews: {}, selection: new Set(), highlight: new Set(), tool: UI0.tool ?? 'select', mode: UI0.mode ?? '3d', settings: loadSettings(), tagFilter: '',
    inspectorTab: UI0.inspectorTab ?? 'style', libraryCategory: UI0.libraryCategory ?? 'all', libraryQuery: '', librarySections: UI0.librarySections ?? {}, libraryScrollTop: 0, sim: SIM_OFF, simOpen: false, timelineOpen: UI0.timelineOpen ?? false, leftOpen: UI0.leftOpen ?? true, rightOpen: UI0.rightOpen ?? true, mobileSheet: null, leftTab: UI0.leftTab === 'layers' || UI0.leftTab === 'comments' ? UI0.leftTab : 'shapes', sideTab: UI0.sideTab ?? 'layers', commentUi: null, dialog: null, dbmlOpen: true, present: false, readOnly: false, roomLocked: false, lockedPages: NO_LOCKS, saveState: 'saved',
    canUndo: false, canRedo: false,
    run(cmd) {
      const { doc, present } = get();
      if (present || get().readOnly || get().roomLocked) { if (get().readOnly && !present) get().notify(get().readOnlyReason ?? 'View only — you cannot edit this shared diagram'); return false; }
      const next = execute(doc, cmd);
      if (next === doc) return false;
      set({ doc: next, selection: prune(next, get().pageId, get().selection), saveState: 'dirty', ...sync() });
      return true;
    },
    begin(label) { history.begin(get().doc, label); },
    preview(cmd) { if (get().readOnly) return; const next = execute(get().doc, cmd); if (next !== get().doc) set({ doc: next }); },
    commit() { const changed = history.commit(get().doc); set({ ...sync(), ...(changed ? { saveState: 'dirty' as SaveState } : {}) }); return changed; },
    cancel() { const base = history.cancel(); if (base) set({ doc: base, selection: prune(base, get().pageId, get().selection), ...sync() }); return !!base; },
    undo() { if (get().roomLocked) return; const prev = keepLocked(history.undo(get().doc)); if (prev) { const pageId = pageById(prev, get().pageId) ? get().pageId : prev.pages[0].id; set({ doc: prev, pageId, selection: prune(prev, pageId, get().selection), saveState: 'dirty', ...sync() }); } },
    redo() { if (get().roomLocked) return; const nx = keepLocked(history.redo(get().doc)); if (nx) { const pageId = pageById(nx, get().pageId) ? get().pageId : nx.pages[0].id; set({ doc: nx, pageId, selection: prune(nx, pageId, get().selection), saveState: 'dirty', ...sync() }); } },
    setDoc(doc, keepHistory) { doc = capTableDocument(doc); if (!keepHistory) history.clear(); set({ doc, pageId: doc.pages[0].id, pageBack: [], pageViews: {}, selection: new Set(), tagFilter: '', editingId: undefined, commentUi: null, practice: undefined, readOnly: doc.id === get().doc.id && get().roomLocked, ...(doc.id !== get().doc.id ? { lockedPages: NO_LOCKS, roomLocked: false } : {}), inspecting: undefined, ...sync() }); },
    setPage(id) {
      const s = get(), target = pageById(s.doc, id);
      if (!target || id === s.pageId) return;
      // per page: what was selected, the tag filter and 2D / 3D. The panels around the canvas (library,
      // inspector, timeline) are one layout for the whole document: they used to follow each page, so
      // going to a sub-process and back opened and closed panels and the drawing jumped sideways.
      const views = { ...s.pageViews, [s.pageId]: { selection: [...s.selection], tagFilter: s.tagFilter, mode: s.mode } };
      const prior = views[id], ids = new Set([...target.nodes, ...target.edges].map((item) => item.id));
      // reaching a page that is on the link trail (by its tab, say) drops the trail from there on
      const trail = s.pageBack.lastIndexOf(id);
      set({ pageId: id, pageViews: views, selection: new Set((prior?.selection ?? []).filter((item) => ids.has(item))),
        ...(trail >= 0 ? { pageBack: s.pageBack.slice(0, trail) } : {}),
        tagFilter: prior?.tagFilter ?? '', mode: prior?.mode ?? s.mode,
        hover: undefined, editingId: undefined, commentUi: null });
    },
    select(ids, mode = 'replace') {
      const cur = get().selection, list = [...ids];
      let next: Set<Id>;
      if (mode === 'replace') next = new Set(list);
      else if (mode === 'add') next = new Set([...cur, ...list]);
      else { next = new Set(cur); for (const id of list) next.has(id) ? next.delete(id) : next.add(id); }
      set({ selection: next });
    },
    set: (p) => set(p),
    setSettings(p) { const s = { ...get().settings, ...p }; try { localStorage.setItem('isodraw.settings', JSON.stringify(s)); } catch { /* storage may be unavailable */ } set({ settings: s }); },
    notify(msg) { set({ toast: { msg: translate(msg), id: ++toastId } }); }
  };
});

export const currentPage = (s: Pick<EditorState, 'doc' | 'pageId'>): DiagramPage => pageById(s.doc, s.pageId) ?? s.doc.pages[0];

// Persist workspace UI state on every change (debounced).
useEditor.subscribe((s: EditorState) => persistUi(s));
// F5 right after collapsing a section: write the pending UI state now instead of losing it
if (typeof addEventListener === 'function') {
  const flushUi = () => { if (uiPending) { clearTimeout(uiTimer); const s = uiPending; uiPending = null; persistUiNow(s); } };
  addEventListener('pagehide', flushUi);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushUi(); });
}
