import { capTablePage } from '../core/tableLayout';
/**
 * Live co-editing in the browser, on Yjs.
 *
 * One CollabSession per open cloud project. It keeps a Y.Doc next to the editor store:
 *  - local edits (every store document change: commands, drags, undo) are written into the Y.Doc as
 *    small operations — the difference against `shadow`, the JSON the store last got from Y — and
 *    travel to the server as Yjs updates on the presence WebSocket;
 *  - remote updates are applied to the Y.Doc at once and folded into the store once per frame, with
 *    unchanged blocks keeping their object identity;
 *  - Yjs merges everything, so there is no "someone else changed this project" while both are live.
 *    The conflict dialog only remains for the first contact after a long offline stretch with no
 *    local Yjs state to merge from (older data), as before.
 *
 * The browser also keeps its Y state in IndexedDB next to the project, so edits made offline (or in
 * a tab that closed before they were sent) merge with everyone else's on the next connection.
 */
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { applyPatch, diffValue, type Json as DJson, type Patch } from '../core/docdiff';
import type { DiagramDocument, DiagramPage } from '../core/types';
import { history, useEditor } from '../state/store';
import { applyJsonToY, YJsonView, yToJson, type Json } from './ymodel';
import { ensureUploaded, hydrateDoc, stripDoc } from './blobs';
import { FrameAssembler, splitFrame } from './chunks';
import { cloudBridge, localYStore, setCurrentSession, currentSession, takePreloaded, type LiveSession, type LocalYSave } from './registry';

export const MSG_SYNC = 0, MSG_PREVIEW = 2;
type Doc = DiagramDocument;
/** what Presence.tsx gives the session: a way to send on the socket */
export interface Transport { send(data: Uint8Array | string): void }
export interface CollabHello { collab: boolean; gen?: string; version?: number; canEdit?: boolean }
export { connectCloud, endSession, activeSession, collabActive, type CloudBridge, type LocalYState } from './registry';
const bridgeOf = () => cloudBridge();

const LOCAL = Symbol('local'), REMOTE = Symbol('remote'), RESTORE = Symbol('restore');

const syncFrame = (write: (e: encoding.Encoder) => void) => { const e = encoding.createEncoder(); encoding.writeVarUint(e, MSG_SYNC); write(e); return encoding.toUint8Array(e); };
const validDoc = (v: unknown): v is Doc => !!v && typeof v === 'object' && Array.isArray((v as Doc).pages) && typeof (v as Doc).id === 'string';

/**
 * Small fixes for what the editor is shown after a merge: connectors to a block someone deleted at the
 * same moment, a parent that no longer exists, an active layer that is gone. Only the view is fixed —
 * the Y.Doc keeps the data (an undo that brings the block back reconnects everything).
 */
const repaired = new WeakMap<DiagramPage, DiagramPage>();
export function repairView(doc: Doc): Doc {
  let pages: DiagramPage[] | null = null;
  doc.pages.forEach((p, i) => {
    const known = repaired.get(p);
    if (known) { if (known !== p) { pages ??= [...doc.pages]; pages[i] = known; } return; }
    repaired.set(p, p);
    if (!Array.isArray(p.nodes) || !Array.isArray(p.edges) || !Array.isArray(p.layers) || !p.layers.length) return;
    const ids = new Set(p.nodes.map((n) => n.id));
    const ok = (end: { nodeId?: string; point?: unknown }) => !!end && (ids.has(end.nodeId ?? '') || (!!end.point && !end.nodeId));
    const edges = p.edges.some((e) => !ok(e.source) || !ok(e.target)) ? p.edges.filter((e) => ok(e.source) && ok(e.target)) : p.edges;
    const nodes = p.nodes.some((n) => n.parentId && !ids.has(n.parentId)) ? p.nodes.map((n) => n.parentId && !ids.has(n.parentId) ? { ...n, parentId: undefined } : n) : p.nodes;
    const active = p.layers.some((l) => l.id === p.activeLayerId) ? p.activeLayerId : p.layers[0].id;
    const safe = capTablePage(edges === p.edges && nodes === p.nodes && active === p.activeLayerId ? p : { ...p, edges, nodes, activeLayerId: active });
    if (safe === p) return;
    pages ??= [...doc.pages];
    pages[i] = safe;
    repaired.set(p, pages[i]); repaired.set(pages[i], pages[i]);
  });
  return pages ? { ...doc, pages } : doc;
}

/** Structural gaps a merge can leave (two people deleted the last two pages at once): written into
 *  the Y.Doc itself with fixed ids, so every browser repairing it at once still ends up with one page. */
function structuralFix(doc: Doc): Doc | null {
  const blank = (id: string, name: string): DiagramPage => ({ id, name, layers: [{ id: id + '-layer', name: 'Layer 1', visible: true, locked: false }], activeLayerId: id + '-layer', nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, background: { color: '', grid: true, gridSize: 10 } });
  if (!doc.pages.length) return { ...doc, pages: [blank('page-restored', 'Page 1')] };
  if (!doc.pages.some((p) => !Array.isArray(p.layers) || !p.layers.length)) return null;
  return { ...doc, pages: doc.pages.map((p) => Array.isArray(p.layers) && p.layers.length ? p : { ...p, layers: [{ id: p.id + '-layer', name: 'Layer 1', visible: true, locked: false }], activeLayerId: p.id + '-layer' }) };
}

export class CollabSession implements LiveSession {
  ydoc = new Y.Doc();
  view = new YJsonView(this.ydoc);
  /** what the editor was last given from Y (with others' drag previews); local edits = the editor's
   *  document minus this. Null until the first sync. */
  shadow: Doc | null = null;
  gen?: string;
  /** after the server rebuilt the document: the last JSON shown, as the base of the edits since */
  private restartBase: Doc | null = null;
  private helloVersion = 0;
  private canEdit = true;
  private transport: Transport | null = null;
  private live = false;          // hello said collab: true and the socket is open
  private synced = false;        // first sync step 2 received on this connection
  private conflict: Doc | null = null; // server JSON while the user chooses
  private inbox: Promise<unknown> = Promise.resolve();
  private pieces = new FrameAssembler(256 * 1024 * 1024);
  private frame = 0;
  private applying = false;
  private remotePending = false;
  /** others' drags in progress: shown, never stored */
  private previews = new Map<string, { patch: Patch; at: number }>();
  private previewExpiry: ReturnType<typeof setTimeout> | undefined;
  /** my own drag in progress: sent as previews, written into Y only when it ends */
  private previewing = false;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  /** counts local Yjs updates, so a confirmation knows whether something new happened meanwhile */
  private localSeq = 0;
  private barrierSeq = 0;
  private barrierTimer: ReturnType<typeof setTimeout> | undefined;
  private barriers = new Map<number, () => void>();
  private lastActivity = { label: '', at: 0 };
  private historySize = history.size;
  /** local storage (IndexedDB): a full base once, then only the updates since the last autosave */
  private savedBase = false;
  private saveBuffer: Uint8Array[] = [];
  private appendsSinceFull = 0;
  private unsubscribe: () => void;
  disposed = false;

  constructor(readonly docId: string) {
    this.wireDoc();
    this.unsubscribe = useEditor.subscribe((s, prev) => this.onStore(s, prev));
  }

  private wireDoc() {
    this.ydoc.on('update', (update: Uint8Array, origin: unknown) => {
      if (origin !== RESTORE) {
        this.saveBuffer.push(update);
        if (this.saveBuffer.length > 400) this.saveBuffer = [Y.mergeUpdates(this.saveBuffer)];
      }
      if (origin === REMOTE) { this.scheduleRebuild(); return; }
      if (origin === RESTORE) return; // the sync handshake sends it
      if (this.live && this.transport) this.transport.send(syncFrame((e) => sync.writeUpdate(e, update)));
      this.localSeq++;
      bridgeOf()?.status(this.live ? 'syncing' : 'offline');
      this.scheduleBarrier();
    });
  }

  /** True while edits of this project travel through Yjs (cloud.ts then stops saving whole documents). */
  get active() { return !this.disposed && (this.live || this.shadow !== null); }
  get isLive() { return this.live && this.synced && this.shadow !== null; }

  /** the server document the store document derives from (rebase base for edits made meanwhile) */
  private serverBase(): Doc | null { return this.restartBase ?? bridgeOf()?.base(this.docId) ?? null; }

  /* ------------------------------------------------------------ transport */

  /** large frames go out in pieces (chunks.ts) */
  attach(t: Transport) {
    this.transport = { send: (data) => { if (typeof data === 'string') t.send(data); else for (const piece of splitFrame(data)) t.send(piece); } };
    this.synced = false;
    this.pieces = new FrameAssembler(256 * 1024 * 1024);
  }
  detach() {
    this.transport = null; this.live = false; this.synced = false;
    for (const done of this.barriers.values()) done();
    this.barriers.clear();
    if (this.previews.size) { this.previews.clear(); this.scheduleRebuild(); }
    if (this.shadow) bridgeOf()?.status('offline');
  }

  onHello(h: CollabHello) {
    this.inbox = this.inbox.then(() => this.hello(h)).catch((e) => console.warn('[collab] hello failed', e));
  }
  onFrame(data: Uint8Array) {
    const whole = this.pieces.push(data);
    if (!whole) return; // more pieces to come
    this.inbox = this.inbox.then(() => this.receive(whole)).catch((e) => console.warn('[collab] frame failed', e));
  }
  onBarrier(id: number) { const done = this.barriers.get(id); if (done) { this.barriers.delete(id); done(); } }

  private async hello(h: CollabHello) {
    if (this.disposed || !this.transport) return;
    if (!h.collab || !h.gen) { this.live = false; return; } // the server saves whole documents for this person
    this.canEdit = h.canEdit !== false;
    this.helloVersion = h.version ?? 0;
    if (this.gen && this.gen !== h.gen) this.restart(); // the server rebuilt the document from plain JSON
    this.gen = h.gen;
    this.live = true;
    if (!this.shadow && this.view.empty) {
      // first contact. The state the project was just opened from (one download), and this browser's
      // own saved state of the same generation — it holds edits that may never have reached the
      // server (offline, a tab closed too early): they merge, not conflict
      const pre = takePreloaded(this.docId);
      const local = await localYStore().load(this.docId).catch(() => null);
      if (this.disposed || !this.transport) { this.live = false; return; }
      const apply = (st: Uint8Array) => { try { Y.applyUpdate(this.ydoc, st, RESTORE); } catch { /* a damaged copy: the server sync covers it */ } };
      if (local?.gen === h.gen) for (const st of [local.state, ...(local.updates ?? [])]) apply(st);
      const restored = local?.gen === h.gen ? this.view.json() : null;
      const s = useEditor.getState();
      if (validDoc(restored) && !this.serverBase() && s.doc.id === this.docId) {
        // the screen continues from that saved state: whatever differs are local edits
        const shownThen = repairView(restored as unknown as Doc);
        if (this.canEdit && !s.readOnly) applyJsonToY(this.ydoc, shownThen as unknown as Json, stripDoc(s.doc) as unknown as Json, LOCAL);
        this.shadow = s.readOnly ? hydrateDoc(shownThen) : s.doc;
      }
      // the downloaded state goes in after: what others changed meanwhile merges in (first sync shows it)
      if (pre?.gen === h.gen) apply(pre.state);
    }
    this.transport.send(syncFrame((e) => sync.writeSyncStep1(e, this.ydoc)));
  }

  private restart() {
    const base = this.shadow;
    this.ydoc.destroy();
    this.ydoc = new Y.Doc();
    this.view = new YJsonView(this.ydoc);
    this.wireDoc();
    this.shadow = null;
    this.restartBase = base;
    this.savedBase = false; this.saveBuffer = [];
  }

  private receive(data: Uint8Array) {
    if (this.disposed || !this.transport || !this.live) return;
    const dec = decoding.createDecoder(data);
    const type = decoding.readVarUint(dec);
    if (type === MSG_PREVIEW) {
      // someone's drag in progress: drawn on top of the document, never stored
      const from = decoding.readVarString(dec), body = decoding.readVarUint8Array(dec);
      if (!body.length) this.previews.delete(from);
      else { try { this.previews.set(from, { patch: JSON.parse(new TextDecoder().decode(body)), at: Date.now() }); } catch { return; } }
      this.scheduleRebuild();
      return;
    }
    if (type !== MSG_SYNC) return;
    const reply = encoding.createEncoder();
    encoding.writeVarUint(reply, MSG_SYNC);
    const kind = sync.readSyncMessage(dec, reply, this.ydoc, REMOTE);
    if (encoding.length(reply) > 1) this.transport.send(encoding.toUint8Array(reply));
    if (kind === sync.messageYjsSyncStep2 && !this.synced) { this.synced = true; this.firstSync(); }
  }

  /** The server's state is here. Rebase what the screen shows onto it. */
  private firstSync() {
    if (this.shadow) { this.scheduleRebuild(); this.scheduleBarrier(0); return; }
    const server = this.view.json() as unknown as Doc;
    if (!validDoc(server)) return;
    const s = useEditor.getState();
    if (s.doc.id !== this.docId || s.readOnly || !this.canEdit) { this.adopt(server); return; }
    const meta = bridgeOf()?.meta(this.docId);
    let base: Doc | null = this.serverBase();
    if (!base && meta?.contentKey && bridgeOf()?.revision(s.doc) === meta.contentKey) base = s.doc; // nothing unsynced here
    if (!base && meta && meta.version === this.helloVersion) base = server; // the server did not move: the difference is ours
    if (!base) {
      // edits from an older session, and the server moved on, with no Yjs state to merge them by:
      // the user picks (same dialog as before)
      this.conflict = server;
      bridgeOf()?.status('conflict', this.helloVersion);
      return;
    }
    const mine = diffValue(stripDoc(base) as unknown as DJson, stripDoc(s.doc) as unknown as DJson);
    const next = mine ? applyPatch(server as unknown as DJson, mine) as unknown as Doc : server;
    if (next !== server && validDoc(next)) applyJsonToY(this.ydoc, server as unknown as Json, next as unknown as Json, LOCAL);
    this.restartBase = null;
    this.adopt(this.view.json() as unknown as Doc);
    void ensureUploaded(s.doc);
    this.scheduleBarrier(0);
  }

  /** The user's choice in the conflict dialog. */
  resolve(choice: 'theirs' | 'mine') {
    const server = this.conflict;
    if (!server) return false;
    this.conflict = null;
    const s = useEditor.getState();
    if (choice === 'mine' && s.doc.id === this.docId) {
      applyJsonToY(this.ydoc, server as unknown as Json, stripDoc(s.doc) as unknown as Json, LOCAL);
      void ensureUploaded(s.doc);
    }
    this.adopt(this.view.json() as unknown as Doc);
    this.restartBase = null;
    this.scheduleBarrier(0);
    return true;
  }
  get inConflict() { return this.conflict !== null; }

  /** Show Y's content (stored form: pictures by key) in the editor, with others' drags in progress
   *  drawn on top — and my own, if I am in the middle of one. */
  private adopt(yJson: Doc) {
    const fixed = this.canEdit && !useEditor.getState().readOnly ? structuralFix(yJson) : null;
    if (fixed) { applyJsonToY(this.ydoc, yJson as unknown as Json, fixed as unknown as Json, LOCAL); yJson = fixed; }
    let drawn = yJson;
    for (const [from, p] of this.previews) {
      try { drawn = applyPatch(drawn as unknown as DJson, p.patch) as unknown as Doc; } catch { this.previews.delete(from); }
    }
    const shadow = hydrateDoc(repairView(validDoc(drawn) ? drawn : yJson));
    const s = useEditor.getState();
    // my drag in progress stays on screen; it is written into Y when I let go
    const mine = history.inTransaction && this.shadow && s.doc.id === this.docId ? diffValue(stripDoc(this.shadow) as unknown as DJson, stripDoc(s.doc) as unknown as DJson) : undefined;
    let shown = shadow;
    if (mine) { try { const d = applyPatch(stripDoc(shadow) as unknown as DJson, mine) as unknown as Doc; if (validDoc(d)) shown = hydrateDoc(repairView(d)); } catch { /* drop the overlay */ } }
    // what changed underneath a gesture also moves its starting point (undo / Escape keep it)
    if (history.inTransaction && this.shadow) history.rebaseTransaction(diffValue(stripDoc(this.shadow) as unknown as DJson, stripDoc(shadow) as unknown as DJson));
    this.shadow = shadow;
    if (s.doc.id !== this.docId || s.doc === shown) return;
    const pageId = shown.pages.some((p) => p.id === s.pageId) ? s.pageId : shown.pages[0].id;
    const page = shown.pages.find((p) => p.id === pageId)!;
    const ids = new Set([...page.nodes, ...page.edges].map((x) => x.id));
    const selection = [...s.selection].every((id) => ids.has(id)) ? s.selection : new Set([...s.selection].filter((id) => ids.has(id)));
    this.applying = true;
    try { useEditor.setState({ doc: shown, pageId, selection, ...(pageId !== s.pageId ? { pageBack: [] } : {}) }); }
    finally { this.applying = false; }
  }

  /* -------------------------------------------------------- remote → store */

  private scheduleRebuild() {
    if (this.frame || this.disposed) return;
    const run = () => { this.frame = 0; this.rebuild(); };
    this.frame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(run) : (setTimeout(run, 16) as unknown as number);
  }
  /** Fold remote changes into the store: one store update per frame, whatever arrived. */
  rebuild() {
    if (!this.shadow || this.disposed) return;
    const s = useEditor.getState();
    if (s.doc.id !== this.docId) return;
    if (s.present) { this.remotePending = true; return; } // presentation mode shows a frozen copy
    this.remotePending = false;
    // a preview whose sender vanished without saying so (crash, lost socket) fades after a few seconds
    const now = Date.now();
    for (const [from, p] of this.previews) if (now - p.at > 6000) this.previews.delete(from);
    clearTimeout(this.previewExpiry);
    if (this.previews.size) this.previewExpiry = setTimeout(() => this.scheduleRebuild(), 6500);
    this.flushLocal();
    const next = this.view.json() as unknown as Doc;
    if (!validDoc(next)) return;
    this.adopt(next);
  }

  /* --------------------------------------------------------- store → Y */

  private onStore(s: ReturnType<typeof useEditor.getState>, prev: ReturnType<typeof useEditor.getState>) {
    if (this.disposed) return;
    if (s.doc.id !== this.docId) { if (prev.doc.id === this.docId) this.dispose(); return; } // another project was opened
    if (prev.present && !s.present && this.remotePending) this.scheduleRebuild();
    if (this.previewing && !history.inTransaction) {
      // the gesture ended (dropped, or cancelled with Escape): store its result once, end the preview
      this.previewing = false;
      clearTimeout(this.previewTimer); this.previewTimer = undefined;
      this.flushLocal();
      this.sendPreview(true);
    }
    if (s.doc === prev.doc || this.applying || !this.shadow) return;
    if (history.size !== this.historySize) {
      const grew = history.size > this.historySize;
      this.historySize = history.size;
      if (grew && history.undoLabel) this.activity(history.undoLabel);
    }
    if (history.inTransaction) {
      // a drag: the others see it move ~16 times a second, nothing is stored until it ends
      this.previewing = true;
      if (!this.previewTimer) this.previewTimer = setTimeout(() => { this.previewTimer = undefined; this.sendPreview(false); }, 60);
    } else queueMicrotask(() => this.flushLocal());
  }

  /** My drag in progress, as a patch on what everyone has (or its end). */
  private sendPreview(end: boolean) {
    if (!this.isLive || !this.transport || !this.shadow) return;
    let body = new Uint8Array();
    if (!end) {
      const s = useEditor.getState();
      if (s.doc.id !== this.docId || !this.canEdit || s.readOnly) return;
      const patch = diffValue(stripDoc(this.shadow) as unknown as DJson, stripDoc(s.doc) as unknown as DJson);
      if (!patch) return;
      body = new TextEncoder().encode(JSON.stringify(patch));
    }
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_PREVIEW);
    encoding.writeVarUint8Array(e, body);
    this.transport.send(encoding.toUint8Array(e));
  }

  /** Write what changed on screen since `shadow` into the Y.Doc (pictures by key). */
  flushLocal() {
    const s = useEditor.getState();
    if (!this.shadow || this.disposed || s.doc.id !== this.docId || s.doc === this.shadow || s.present || history.inTransaction) return;
    if (s.readOnly || !this.canEdit) return;
    const before = stripDoc(this.shadow), after = stripDoc(s.doc);
    try { if (before !== after) applyJsonToY(this.ydoc, before as unknown as Json, after as unknown as Json, LOCAL); }
    catch (e) { console.warn('[collab] could not record an edit', e); return; }
    if (s.doc.assets !== this.shadow.assets) void ensureUploaded(s.doc); // new pictures: to the server, once
    this.shadow = s.doc;
  }

  private activity(label: string) {
    const now = Date.now();
    if (!this.isLive || (label === this.lastActivity.label && now - this.lastActivity.at < 4000)) return;
    this.lastActivity = { label, at: now };
    this.transport?.send(JSON.stringify({ type: 'activity', label }));
  }

  /* ------------------------------------------------- confirmation (barrier) */

  private scheduleBarrier(delay = 900) {
    clearTimeout(this.barrierTimer);
    this.barrierTimer = setTimeout(() => { void this.confirm(); }, delay);
  }
  /** Ask the server to acknowledge everything sent so far (it also stores it). */
  async confirm(timeoutMs = 6000): Promise<boolean> {
    this.flushLocal();
    if (!this.isLive || !this.transport) return false;
    const id = ++this.barrierSeq;
    const before = this.localSeq;
    const ok = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => { this.barriers.delete(id); resolve(false); }, timeoutMs);
      this.barriers.set(id, () => { clearTimeout(timer); resolve(this.live); });
      this.transport!.send(JSON.stringify({ type: 'barrier', id }));
    });
    if (ok && before === this.localSeq && !this.disposed) {
      const s = useEditor.getState();
      if (s.doc.id === this.docId && s.doc === this.shadow && !this.previews.size) bridgeOf()?.confirmed(this.docId, s.doc);
      bridgeOf()?.status('synced');
    } else if (ok) this.scheduleBarrier();
    return ok;
  }

  /** Saving a named version, sharing: make sure the server has everything first. */
  async flush() { this.flushLocal(); if (this.isLive) await this.confirm(); }

  /** `doc` shows someone else's drag in progress, which is not stored anywhere: autosave skips it.
   *  (My own drag never reaches autosave: it saves the document from before the gesture.) */
  transient(doc: Doc) { return doc.id === this.docId && this.previews.size > 0; }

  /** What an autosave of exactly `doc` stores locally: a full base now and then, otherwise only the
   *  updates since the last autosave. Undefined when `doc` is not exactly what Y holds right now. */
  ySaveFor(doc: Doc): LocalYSave | undefined {
    if (this.disposed || !this.gen || doc.id !== this.docId || doc !== this.shadow || this.frame || this.remotePending || this.previews.size || history.inTransaction) return;
    if (!this.savedBase || this.appendsSinceFull >= 40) {
      this.saveBuffer = []; this.savedBase = true; this.appendsSinceFull = 0;
      return { gen: this.gen, full: Y.encodeStateAsUpdate(this.ydoc) };
    }
    if (!this.saveBuffer.length) return { gen: this.gen };
    const update = this.saveBuffer.length === 1 ? this.saveBuffer[0] : Y.mergeUpdates(this.saveBuffer);
    this.saveBuffer = []; this.appendsSinceFull++;
    return { gen: this.gen, update };
  }
  ySaveFailed() { this.savedBase = false; }

  dispose() {
    if (this.disposed) return;
    this.flushLocal();
    if (this.previewing) this.sendPreview(true);
    // edits that were not confirmed by the server yet stay mergeable after a reload
    if (this.shadow && this.gen && !this.previews.size) void localYStore().save(this.shadow, { state: Y.encodeStateAsUpdate(this.ydoc), gen: this.gen }).catch(() => undefined);
    this.disposed = true;
    this.unsubscribe();
    clearTimeout(this.previewTimer); clearTimeout(this.barrierTimer); clearTimeout(this.previewExpiry);
    if (this.frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.frame);
    for (const done of this.barriers.values()) done();
    this.ydoc.destroy();
  }
}

/** A project's JSON from its Yjs state (opening it with one download). */
export function docFromState(state: Uint8Array): unknown {
  const d = new Y.Doc();
  try { Y.applyUpdate(d, state); return yToJson(d); } finally { d.destroy(); }
}

/* ----------------------------------------------------------- one at a time */

/** The session of the open project (created on first use; the registry keeps it for cloud.ts). */
export function sessionFor(docId: string): CollabSession {
  const cur = currentSession();
  if (cur instanceof CollabSession && cur.docId === docId && !cur.disposed) return cur;
  const next = new CollabSession(docId);
  setCurrentSession(next);
  return next;
}
