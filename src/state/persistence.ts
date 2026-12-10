/**
 * Local-first persistence: projects in IndexedDB (Dexie), plus a synchronous
 * localStorage recovery copy written on every autosave and on page unload.
 */
import { EMBED } from './embed';
import Dexie, { type Table } from 'dexie';
import { migrate } from '../core/schema';
import type { HistorySnapshot } from '../core/history';
import type { DeltaHistory } from '../core/docdiff';
import type { DiagramDocument } from '../core/types';
import { history, useEditor, type InspectorTab, type PageViewState, type Tool } from './store';
import { activeSession, setLocalYStore, type LocalYState } from '../collab/registry';
import { hydrateDoc, loadPictures, missingKeys, setBlobBackends, stripDoc } from '../collab/blobs';

/**
 * `data` is the document with its pictures by key (collab/blobs.ts; the pictures are in `blobs`).
 * Live co-editing keeps this browser's Yjs state of a project so edits that never reached the server
 * merge with everyone else's on the next connection: a base state in `ystates` plus the small updates
 * appended since in `yupdates` (v1.15 — an autosave writes only what changed). `ygen` / `ykey` say
 * which generation it is and which `data` (contentKey) it belongs to.
 */
export interface ProjectRow { id: string; name: string; updatedAt: number; data: string; pages: number; historyData?: string; ygen?: string; ykey?: string; /** ≤ 1.14 */ ystate?: Uint8Array }
export interface ProjectMeta { id: string; name: string; updatedAt: number; pages: number }
interface BlobRowLocal { key: string; data: string; at: number }
interface YStateRow { id: string; state: Uint8Array }
interface YUpdateRow { seq?: number; projectId: string; data: Uint8Array }

class StudioDB extends Dexie {
  projects!: Table<ProjectRow, string>;
  blobs!: Table<BlobRowLocal, string>;
  ystates!: Table<YStateRow, string>;
  yupdates!: Table<YUpdateRow, number>;
  constructor() {
    super('iso-draw-studio');
    this.version(1).stores({ projects: 'id, name, updatedAt' });
    this.version(2).stores({ projects: 'id, name, updatedAt', blobs: 'key', ystates: 'id', yupdates: '++seq, projectId' }).upgrade(async (tx) => {
      // 1.14 kept the Yjs state inside the project row: move it to its own table
      for (const row of await tx.table('projects').toArray() as ProjectRow[]) {
        if (!row.ystate) continue;
        await tx.table('ystates').put({ id: row.id, state: row.ystate });
        delete row.ystate;
        await tx.table('projects').put(row);
      }
    });
  }
}

let db: StudioDB | null = null;
const getDb = () => (db ??= new StudioDB());
const RECOVER = 'isodraw.recover', LAST = 'isodraw.lastProject', RECOVER_HISTORY = 'isodraw.recoverHistory';
/** Fired right before the page may go away: editors holding uncommitted text commit it synchronously. */
export const DRAFTS_EVENT = 'isodraw:commit-drafts';

/** Content identity is stronger than updatedAt: two edits can share one millisecond. */
export function contentKey(data: string) {
  let a = 2166136261, b = 5381;
  for (let i = 0; i < data.length; i++) { a = Math.imul(a ^ data.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ data.charCodeAt(i); }
  return `${data.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}
/** The stored JSON of a document (pictures by key) and its contentKey — computed once per document
 *  object (the editor's documents are immutable), shared by autosave and cloud sync. */
const storedForm = new WeakMap<DiagramDocument, { data: string; key: string }>();
export function storedJson(doc: DiagramDocument) {
  let hit = storedForm.get(doc);
  if (!hit) { const data = JSON.stringify(stripDoc(doc)); hit = { data, key: contentKey(data) }; storedForm.set(doc, hit); }
  return hit;
}
export const docRevision = (doc: DiagramDocument) => storedJson(doc).key;
/** Undo history as JSON, pictures by key (they are in the blob store already). */
const historyJson = (value: unknown, hasPictures: boolean) => JSON.stringify(value, hasPictures
  ? (_k, v) => v && typeof v === 'object' && typeof v.blob === 'string' && typeof v.dataUrl === 'string' && v.dataUrl ? { ...v, dataUrl: '' } : v
  : undefined);

/**
 * The COMPLETE undo/redo stack, delta-encoded against the saved document, so a
 * reload restores every action. IndexedDB holds up to ~24 MB of deltas; when even
 * that is exceeded (gigantic pasted images in many states), older steps drop first.
 */
function serializeHistory(doc: DiagramDocument, data: string, budget = 24_000_000): string | undefined {
  if (useEditor.getState().doc !== doc || history.inTransaction) return;
  try {
    const delta = history.snapshotDelta(doc);
    if (!delta.past.length && !delta.future.length) return;
    const pics = Object.values(doc.assets ?? {}).some((a) => a.blob);
    let encoded = historyJson({ id: doc.id, key: contentKey(data), delta }, pics);
    if (encoded.length <= budget) return encoded;
    for (const keep of [200, 80, 30, 10]) {
      const trimmed: DeltaHistory = { ...delta, past: delta.past.slice(0, keep), future: delta.future.slice(0, keep) };
      encoded = historyJson({ id: doc.id, key: contentKey(data), delta: trimmed }, pics);
      if (encoded.length <= budget) return encoded;
    }
  } catch { /* fall back to plain snapshots below */ }
  for (const limit of [20, 10, 5, 1]) {
    const snapshot = history.snapshot(limit);
    if (!snapshot.past.length && !snapshot.future.length) return;
    const encoded = JSON.stringify({ id: doc.id, key: contentKey(data), snapshot });
    if (encoded.length <= Math.min(budget, 1_500_000)) return encoded;
  }
}

export type StoredHistory = { snapshot?: HistorySnapshot; delta?: DeltaHistory };
function parseHistory(raw: string | null | undefined, data: string, doc: DiagramDocument): StoredHistory | undefined {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!value || value.id !== doc.id || value.key !== contentKey(data)) return;
    return value.delta ? { delta: value.delta } : value.snapshot ? { snapshot: value.snapshot } : undefined;
  } catch { return; }
}
/** Restore whichever form was stored (full deltas preferred). */
export function restoreHistory(stored: StoredHistory | undefined, doc: DiagramDocument) {
  if (stored?.delta) history.restoreDelta(stored.delta, doc);
  else history.restore(stored?.snapshot, doc);
}

export async function saveProject(doc: DiagramDocument): Promise<'saved' | 'local'> {
  if (wiped) return 'saved';
  // an admin looking at someone else's project (Admin → Projects → Look): never stored in this browser
  const ins = useEditor.getState();
  if (ins.inspecting && doc.id === ins.doc.id) return 'saved';
  const { data, key } = storedJson(doc), savedAt = Date.now();
  const historyData = serializeHistory(doc, data);
  // localStorage has a far smaller quota than IndexedDB: store a trimmed twin there
  const localHistory = historyData && historyData.length <= 1_500_000 ? historyData : serializeHistory(doc, data, 1_400_000);
  let local = false;
  try { recover(doc, savedAt, localHistory); local = true; } catch { /* quota */ }
  try {
    const row: ProjectRow = { id: doc.id, name: doc.name, updatedAt: savedAt, data, pages: doc.pages.length, historyData };
    const db = getDb();
    // the live state: only what changed since the last save is appended (a full base now and then)
    const y = activeSession(doc.id)?.ySaveFor(doc);
    await db.transaction('rw', db.projects, db.ystates, db.yupdates, async () => {
      if (y) {
        Object.assign(row, { ygen: y.gen, ykey: key });
        if (y.full) { await db.yupdates.where('projectId').equals(doc.id).delete(); await db.ystates.put({ id: doc.id, state: y.full }); }
        else if (y.update) await db.yupdates.add({ projectId: doc.id, data: y.update });
      } else {
        // no fresh state right now (a remote change is still being drawn): keep the stored one while
        // it still belongs to this exact document, drop it otherwise
        const old = await db.projects.get(doc.id);
        if (old?.ygen && old.ykey === key) Object.assign(row, { ygen: old.ygen, ykey: old.ykey });
        else if (old?.ygen) {
          await db.ystates.delete(doc.id); await db.yupdates.where('projectId').equals(doc.id).delete();
          activeSession(doc.id)?.ySaveFailed(); // no base stored any more: the next save writes a full one
        }
      }
      await db.projects.put(row);
    }).catch((e) => { activeSession(doc.id)?.ySaveFailed(); throw e; });
    return 'saved';
  } catch (e) {
    if (local) return 'local';
    throw e;
  }
}

export async function listProjects(): Promise<ProjectMeta[]> {
  try {
    const rows = await getDb().projects.orderBy('updatedAt').reverse().toArray();
    return rows.map(({ id, name, updatedAt, pages }) => ({ id, name, updatedAt, pages }));
  } catch { return []; }
}

/** A stored document with its pictures filled in from this browser's picture store (when there). */
export async function withPictures(doc: DiagramDocument): Promise<DiagramDocument> {
  const missing = missingKeys(doc);
  if (missing.length) await Promise.race([loadPictures(missing), new Promise((r) => setTimeout(r, 1500))]);
  return hydrateDoc(doc);
}

export async function loadProject(id: string) {
  const row = await getDb().projects.get(id);
  if (!row) throw new Error('Project not found');
  const result = migrate(JSON.parse(row.data));
  const doc = await withPictures(result.doc);
  return { ...result, doc, history: parseHistory(row.historyData, row.data, doc) };
}

export async function deleteProject(id: string) {
  const db = getDb();
  await db.transaction('rw', db.projects, db.ystates, db.yupdates, async () => {
    await db.projects.delete(id); await db.ystates.delete(id); await db.yupdates.where('projectId').equals(id).delete();
  });
}

/** Live co-editing: this browser's Yjs state of a project (base + appended updates), when it
 *  belongs to the stored document. */
async function loadYState(id: string): Promise<LocalYState | null> {
  const db = getDb();
  const row = await db.projects.get(id);
  if (!row?.ygen || row.ykey !== contentKey(row.data)) return null;
  const base = await db.ystates.get(id);
  if (!base) return null;
  const updates = await db.yupdates.where('projectId').equals(id).sortBy('seq');
  return { state: base.state, updates: updates.map((u) => u.data), gen: row.ygen };
}
/** Attach a full Yjs state to the stored project when it is exactly `doc` (closing a live project). */
async function storeYState(doc: DiagramDocument, y: LocalYState) {
  const db = getDb();
  const { key } = storedJson(doc);
  await db.transaction('rw', db.projects, db.ystates, db.yupdates, async () => {
    const row = await db.projects.get(doc.id);
    if (!row || contentKey(row.data) !== key) return;
    await db.yupdates.where('projectId').equals(doc.id).delete();
    await db.ystates.put({ id: doc.id, state: y.state });
    await db.projects.update(doc.id, { ygen: y.gen, ykey: key });
  });
}
if (!EMBED) {
  setLocalYStore(loadYState, storeYState);
  // pictures: this browser keeps every one it has seen, by key
  setBlobBackends({
    loadLocal: async (key) => (await getDb().blobs.get(key))?.data ?? null,
    saveLocal: async (key, data) => { if (!(await getDb().blobs.get(key))) await getDb().blobs.put({ key, data, at: Date.now() }); }
  });
}

/** Sign-out hygiene on shared computers: drop every locally cached project and
 *  recovery copy. Synced projects stay safe on the server under their account. */
/** Set once this browser's copies have been wiped (sign-out, switching accounts): the page is about
 *  to reload, and the autosave's "write everything now" on page hide must not put the old
 *  document back — it would show up again for the next person on this computer. */
let wiped = false;
export async function clearLocalData() {
  wiped = true;
  for (const t of ['projects', 'blobs', 'ystates', 'yupdates'] as const) try { await getDb()[t].clear(); } catch { /* ignore */ }
  for (const key of [RECOVER, LAST, RECOVER_HISTORY]) try { localStorage.removeItem(key); } catch { /* ignore */ }
}

function readLocal(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function recover(doc: DiagramDocument, savedAt = Date.now(), historyData?: string) {
  if (wiped) return;
  // pictures by key: they are in IndexedDB already, and localStorage holds only ~5 MB
  localStorage.setItem(RECOVER, JSON.stringify({ ...stripDoc(doc), editorRecoveryAt: savedAt }));
  localStorage.setItem(LAST, doc.id);
  if (historyData) try { localStorage.setItem(RECOVER_HISTORY, historyData); } catch { /* keep the document if undo states exceed quota */ }
  else try { localStorage.removeItem(RECOVER_HISTORY); } catch { /* ignore */ }
}

/** Startup: last project → crash-recovery copy → legacy Iso Draw HTML data. */
export async function restoreLast(): Promise<{ doc: DiagramDocument; history?: StoredHistory; note?: string } | null> {
  const last = readLocal(LAST), raw = readLocal(RECOVER);
  let recovery: DiagramDocument | undefined;
  let recoveryAt: number | undefined;
  let recoveryData: string | undefined;
  try {
    if (raw) {
      const value = JSON.parse(raw);
      const payload = { ...value };
      delete payload.editorRecoveryAt;
      recoveryData = JSON.stringify(payload);
      recovery = migrate(payload).doc;
      recoveryAt = Number.isFinite(value.editorRecoveryAt) ? value.editorRecoveryAt : undefined;
    }
  } catch { /* invalid recovery */ }
  if (last) {
    try {
      const row = await getDb().projects.get(last);
      if (row) {
        const stored = migrate(JSON.parse(row.data)).doc;
        if (recovery?.id === last && (recoveryAt !== undefined ? recoveryAt >= row.updatedAt : recovery.updatedAt >= stored.updatedAt))
          // the tab / browser closed before the last autosave finished: the recovery copy has edits
          // the saved project does not — say so, so the user knows nothing was lost
          return { doc: await withPictures(recovery), history: parseHistory(readLocal(RECOVER_HISTORY), recoveryData!, recovery),
            note: recoveryData !== row.data ? 'Restored the changes you had not saved yet' : undefined };
        return { doc: await withPictures(stored), history: parseHistory(row.historyData, row.data, stored) };
      }
    } catch { /* use recovery */ }
  }
  if (recovery) return { doc: await withPictures(recovery), history: parseHistory(readLocal(RECOVER_HISTORY), recoveryData!, recovery), note: 'Recovered from last session' };
  // localStorage can be cleared or unavailable while IndexedDB still holds the
  // saved projects. Never show the starter template over an existing project.
  try {
    const row = await getDb().projects.orderBy('updatedAt').last();
    if (row) {
      const doc = await withPictures(migrate(JSON.parse(row.data)).doc);
      return { doc, history: parseHistory(row.historyData, row.data, doc), note: 'Restored latest local project' };
    }
  } catch { /* try the legacy keys below */ }
  for (const key of ['isodraw.v3', 'isodraw.v2', 'isodraw.v1']) {
    const raw = readLocal(key);
    try { if (raw) return { doc: migrate(JSON.parse(raw)).doc, note: `Imported diagram from Iso Draw (${key})` }; } catch { /* try next version */ }
  }
  return null;
}

export interface SessionCamera { x: number; y: number; zoom: number; az: number; el: number }
export interface SessionPageView extends Partial<PageViewState> { camera?: SessionCamera }
interface SessionView {
  docId: string; pageId: string; mode: '2d' | '3d'; leftOpen: boolean; rightOpen: boolean;
  selection?: string[]; tagFilter?: string; inspectorTab?: InspectorTab;
  tool?: Tool; libraryCategory?: 'all' | 'flowchart' | 'architecture' | 'general'; libraryQuery?: string;
  librarySections?: Record<string, boolean>; libraryScrollTop?: number; sideTab?: 'layers' | 'comments';
  timelineOpen?: boolean; mobileSheet?: null | 'inspector' | 'layers';
  camera?: SessionCamera;
  pageViews?: Record<string, SessionPageView>;
}

const SESSION = 'isodraw.session';
export function readSession(docId: string): SessionView | undefined {
  try {
    const value: SessionView = JSON.parse(readLocal(SESSION) ?? 'null');
    return value?.docId === docId ? value : undefined;
  } catch { return undefined; }
}

export function saveSession(camera?: SessionCamera, cameras?: Record<string, SessionCamera>) {
  const { doc, pageId, pageViews: inactiveViews, mode, leftOpen, rightOpen, present, selection, tagFilter, inspectorTab, tool, libraryCategory, libraryQuery, librarySections, libraryScrollTop, sideTab, timelineOpen, mobileSheet } = useEditor.getState();
  if (present || EMBED) return;
  const previous = readSession(doc.id);
  const pageViews: Record<string, SessionPageView> = {};
  for (const page of doc.pages) pageViews[page.id] = { ...previous?.pageViews?.[page.id], ...inactiveViews[page.id],
    ...(cameras?.[page.id] ? { camera: cameras[page.id] } : {}) };
  pageViews[pageId] = { ...pageViews[pageId], selection: [...selection], tagFilter, mode, inspectorTab, timelineOpen,
    tool, sideTab, leftOpen, rightOpen, libraryCategory, libraryQuery, librarySections, libraryScrollTop,
    camera: camera ?? pageViews[pageId]?.camera ?? (previous?.pageId === pageId ? previous.camera : undefined) };
  try { localStorage.setItem(SESSION, JSON.stringify({ docId: doc.id, pageId, mode, leftOpen, rightOpen,
    camera: pageViews[pageId].camera, pageViews, selection: [...selection], tagFilter, inspectorTab, tool, libraryCategory, libraryQuery,
    librarySections, libraryScrollTop, sideTab, timelineOpen, mobileSheet })); } catch { /* storage unavailable */ }
}

/** Restore view preferences only; corrupt or stale session values cannot alter the document. */
export function restoreSession(session: SessionView) {
  const state = useEditor.getState();
  const inspectors: InspectorTab[] = ['style', 'text', 'details', 'arrange', 'data', 'actions', 'animate', 'issues', 'components'];
  const tools: Tool[] = ['select', 'connect', 'rect', 'diamond', 'ellipse', 'text', 'container', 'image', 'hand', 'comment', 'freehand'];
  const categories = ['all', 'flowchart', 'architecture', 'general'];
  const sections = session.librarySections && typeof session.librarySections === 'object' && !Array.isArray(session.librarySections)
    ? Object.fromEntries(Object.entries(session.librarySections).filter(([key, value]) => key.length < 160 && typeof value === 'boolean').slice(0, 200)) : {};
  const views: Record<string, PageViewState> = {};
  for (const page of state.doc.pages) {
    const view = session.pageViews?.[page.id]; if (!view || typeof view !== 'object') continue;
    const ids = new Set([...page.nodes, ...page.edges].map((item) => item.id));
    views[page.id] = { selection: Array.isArray(view.selection) ? view.selection.filter((id) => ids.has(id)) : [],
      tagFilter: typeof view.tagFilter === 'string' ? view.tagFilter.slice(0, 160) : '',
      mode: view.mode === '2d' ? '2d' : '3d',
      inspectorTab: inspectors.includes(view.inspectorTab as InspectorTab) ? view.inspectorTab! : 'style',
      timelineOpen: view.timelineOpen === true,
      tool: tools.includes(view.tool as Tool) ? view.tool! : 'select',
      sideTab: view.sideTab === 'comments' ? 'comments' : 'layers',
      leftOpen: view.leftOpen !== false, rightOpen: view.rightOpen !== false,
      libraryCategory: categories.includes(view.libraryCategory as string) ? view.libraryCategory! : 'all',
      libraryQuery: typeof view.libraryQuery === 'string' ? view.libraryQuery.slice(0, 500) : '',
      librarySections: view.librarySections && typeof view.librarySections === 'object' && !Array.isArray(view.librarySections)
        ? Object.fromEntries(Object.entries(view.librarySections).filter(([key, value]) => key.length < 160 && typeof value === 'boolean').slice(0, 200)) : {},
      libraryScrollTop: Number.isFinite(view.libraryScrollTop) ? Math.max(0, view.libraryScrollTop!) : 0 };
  }
  const pageId = state.doc.pages.some((page) => page.id === session.pageId) ? session.pageId : state.pageId;
  // Workspace preferences just restored from the user's account (see prefs.ts)
  // win over this browser's older per-document session.
  if (sessionStorage.getItem('isodraw.prefs.override') === '1') {
    sessionStorage.removeItem('isodraw.prefs.override');
    const ws = { mode: state.mode, inspectorTab: state.inspectorTab, timelineOpen: state.timelineOpen, tool: state.tool, sideTab: state.sideTab,
      leftOpen: state.leftOpen, rightOpen: state.rightOpen, libraryCategory: state.libraryCategory, librarySections: state.librarySections };
    for (const id of Object.keys(views)) views[id] = { ...views[id], ...ws };
    state.set({ pageId, pageViews: views,
      tagFilter: typeof session.tagFilter === 'string' ? session.tagFilter.slice(0, 160) : views[pageId]?.tagFilter ?? '' });
  } else
  state.set({ pageId, pageViews: views, mode: session.mode === '2d' ? '2d' : '3d', leftOpen: session.leftOpen !== false, rightOpen: session.rightOpen !== false,
    inspectorTab: inspectors.includes(session.inspectorTab as InspectorTab) ? session.inspectorTab! : 'style',
    tool: tools.includes(session.tool as Tool) ? session.tool! : 'select',
    libraryCategory: categories.includes(session.libraryCategory as string) ? session.libraryCategory! : 'all',
    libraryQuery: typeof session.libraryQuery === 'string' ? session.libraryQuery.slice(0, 500) : '',
    librarySections: sections, libraryScrollTop: Number.isFinite(session.libraryScrollTop) ? Math.max(0, session.libraryScrollTop!) : 0,
    sideTab: session.sideTab === 'comments' ? 'comments' : 'layers', timelineOpen: session.timelineOpen === true,
    tagFilter: typeof session.tagFilter === 'string' ? session.tagFilter.slice(0, 160) : views[pageId]?.tagFilter ?? '',
    mobileSheet: session.mobileSheet === 'inspector' || session.mobileSheet === 'layers' ? session.mobileSheet : null });
  const page = useEditor.getState().doc.pages.find((p) => p.id === useEditor.getState().pageId);
  const ids = new Set([...(page?.nodes ?? []), ...(page?.edges ?? [])].map((item) => item.id));
  if (Array.isArray(session.selection)) state.select(session.selection.filter((id) => ids.has(id)));
}

export function startAutosave(delay = 800) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest = useEditor.getState().doc;
  let queued = Promise.resolve();
  const flush = () => {
    const s = useEditor.getState();
    if (s.readOnly || s.present) return queued;
    const doc = history.inTransaction ? latest : s.doc;
    const write = async () => {
      if (latest !== doc) return;
      // someone else's drag is drawn into this document: it is not stored anywhere, so neither is
      // this copy (the drag's end brings a new document, which is saved)
      if (activeSession(doc.id)?.transient(doc)) return;
      useEditor.setState({ saveState: 'saving' });
      try {
        const result = await saveProject(doc);
        if (latest === doc) useEditor.setState({ saveState: result });
      } catch {
        if (latest === doc) useEditor.setState({ saveState: 'error' });
      }
    };
    queued = queued.then(write);
    return queued;
  };
  // The crash-recovery copy is a full JSON.stringify + synchronous localStorage write. Doing it on
  // every change blocked the main thread several times a second while co-editors' live edits were
  // streaming in; once per second (and on page hide, below) is plenty for crash recovery.
  let recoverTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleRecover = () => {
    if (recoverTimer) return;
    recoverTimer = setTimeout(() => { recoverTimer = undefined; if (activeSession(latest.id)?.transient(latest)) return; try { recover(latest); } catch { /* IndexedDB is still available */ } }, 1000);
  };
  const unsub = useEditor.subscribe((s) => {
    if (s.doc === latest || s.present || s.readOnly || history.inTransaction) return;
    latest = s.doc;
    scheduleRecover();
    clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; void flush(); }, delay);
  });
  // Closing the tab, the browser, or (on phones) swiping the app away: write everything NOW.
  // Phones often never send "pagehide" when an app is killed from the switcher, but they do send
  // "visibilitychange → hidden" first, so both are handled. Text still being typed in a label
  // editor is committed first (CustomEvent 'isodraw:commit-drafts'), so it is not lost either.
  const onHide = () => {
    try { dispatchEvent(new Event(DRAFTS_EVENT)); } catch { /* old browser */ }
    const s = useEditor.getState();
    if (s.present || s.readOnly) return;
    if (!activeSession(latest.id)?.transient(latest)) {
      try { recover(latest, Date.now(), serializeHistory(latest, storedJson(latest).data, 1_400_000)); } catch { /* storage unavailable */ }
    }
    clearTimeout(recoverTimer); recoverTimer = undefined;
    // the IndexedDB copy too, if the browser gives us the time (it usually does on tab switch)
    if (timer !== undefined) { clearTimeout(timer); timer = undefined; void flush(); }
  };
  const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
  addEventListener('pagehide', onHide);
  addEventListener('freeze', onHide);
  document.addEventListener('visibilitychange', onVisibility);
  return { flush: () => { clearTimeout(timer); return flush(); }, stop: () => {
    clearTimeout(timer); clearTimeout(recoverTimer); unsub();
    removeEventListener('pagehide', onHide); removeEventListener('freeze', onHide); document.removeEventListener('visibilitychange', onVisibility);
  } };
}
