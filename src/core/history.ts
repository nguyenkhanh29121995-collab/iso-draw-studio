import { capTablePage } from './tableLayout';
import type { DiagramDocument, DiagramEdge, DiagramNode, DiagramPage, Id } from './types';
import { applyPatch, decodeChain, diffValue, encodeChain, type DeltaHistory, type Json, type Patch } from './docdiff';
import { clone } from './model';
import { removeSimulationTargets } from './simulation';
import { removeTimelineTargets } from './timeline';

/**
 * Command pattern. Every mutation of the document is a Command whose `apply`
 * returns a NEW document (structural sharing — untouched pages/nodes keep identity).
 * The same stream of commands feeds undo/redo, autosave and (later) collaboration.
 */
export interface Command {
  label: string;
  /** Typing coalescing (v1.31): commands with the same key that follow each other within
   *  MERGE_MS become ONE undo step — a title typed letter by letter undoes as a whole. */
  merge?: string;
  apply(doc: DiagramDocument): DiagramDocument;
}

export const command = (label: string, apply: (doc: DiagramDocument) => DiagramDocument): Command => ({ label, apply });
/** The same command, marked as part of a typing burst in one field (see Command.merge). */
export const typing = (cmd: Command, key: string): Command => ({ ...cmd, merge: key });
/** Longest pause between two keystrokes of one burst. */
export const MERGE_MS = 1600;

interface Entry {
  doc: DiagramDocument; label: string;
  /** redo only: the state my change started from (lets redo re-apply as a patch) */
  base?: DiagramDocument;
}
export interface HistorySnapshot { past: Entry[]; future: Entry[] }

/**
 * Undo stack with transactions: a continuous gesture (drag 100 nodes, resize, waypoint drag)
 * calls begin() once, previews many commands, then commit() pushes exactly ONE history entry.
 * cancel() returns the pre-gesture document (Escape / window blur) without touching history.
 */
export class History {
  private past: Entry[] = [];
  private future: Entry[] = [];
  private tx: { label: string; base: DiagramDocument } | null = null;
  /** canonical state right AFTER the newest past entry's change (current may
   *  drift away from it while collaborators edit live) */
  private lastAfter: DiagramDocument | null = null;
  /** the typing burst the newest entry belongs to (Command.merge) and when it last grew */
  private burst: { key: string; at: number } | null = null;
  constructor(private limit = 200) {}

  get inTransaction() { return this.tx !== null; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  get undoLabel() { return this.past[this.past.length - 1]?.label; }
  get redoLabel() { return this.future[this.future.length - 1]?.label; }
  get size() { return this.past.length; }
  /** Labels oldest → newest (past) and next-redo → last (future), for the History panel. */
  entries() { return { past: this.past.map((e) => e.label), future: [...this.future].reverse().map((e) => e.label) }; }

  /** Persist recent undo states with the document; commands themselves are not serializable. */
  snapshot(limit = 20): HistorySnapshot { const slim = (e: Entry) => ({ doc: e.doc, label: e.label }); return { past: this.past.slice(-limit).map(slim), future: this.future.slice(-limit).map(slim) }; }

  /**
   * The WHOLE stack as deltas anchored on `current` (the live document saved beside it).
   * Consecutive states share most content, so this stays small even after hundreds of actions.
   */
  snapshotDelta(current: DiagramDocument): DeltaHistory {
    type J = Parameters<typeof encodeChain>[0];
    return {
      v: 2,
      docId: current.id,
      past: encodeChain(current as unknown as J, this.past as unknown as { label: string; doc: J }[]),
      future: encodeChain(current as unknown as J, this.future as unknown as { label: string; doc: J }[])
    };
  }

  restoreDelta(value: DeltaHistory | undefined, current: DiagramDocument) {
    this.clear();
    if (!value || value.v !== 2 || value.docId !== current.id || !Array.isArray(value.past) || !Array.isArray(value.future)) return;
    type J = Parameters<typeof encodeChain>[0];
    try {
      const past = decodeChain(current as unknown as J, value.past.slice(0, this.limit)) as unknown as Entry[];
      const future = decodeChain(current as unknown as J, value.future.slice(0, this.limit)) as unknown as Entry[];
      const valid = (e: Entry) => !!e && typeof e.label === 'string' && !!e.doc && e.doc.id === current.id && Array.isArray(e.doc.pages);
      if (![...past, ...future].every(valid)) return;
      this.past = past;
      this.future = future;
      this.lastAfter = current;
    } catch { this.clear(); }
  }

  restore(value: HistorySnapshot | undefined, current: DiagramDocument) {
    this.clear();
    if (!value || !Array.isArray(value.past) || !Array.isArray(value.future)) return;
    const valid = (entry: Entry): entry is Entry => !!entry && typeof entry.label === 'string'
      && !!entry.doc && entry.doc.id === current.id && Array.isArray(entry.doc.pages)
      && entry.doc.schemaVersion === current.schemaVersion;
    this.past = value.past.slice(-this.limit).filter(valid);
    this.future = value.future.slice(-this.limit).filter(valid);
    this.lastAfter = current;
  }

  execute(doc: DiagramDocument, cmd: Command): DiagramDocument {
    const next = cmd.apply(doc);
    if (next === doc) return doc;
    if (!this.tx) {
      const now = Date.now(), b = this.burst;
      // the next keystroke of the same field joins the newest entry — unless something else
      // (a collaborator, an undo) changed the document since, then it starts its own step
      if (cmd.merge && b && b.key === cmd.merge && now - b.at < MERGE_MS && this.lastAfter === doc && this.past.length && !this.future.length) {
        b.at = now;
      } else {
        this.push(doc, cmd.label);
        if (cmd.merge) this.burst = { key: cmd.merge, at: now };
      }
      this.lastAfter = next;
    }
    return next;
  }

  /** End the current typing burst (the field lost focus): the next keystroke starts a new step. */
  seal() { this.burst = null; }

  begin(doc: DiagramDocument, label: string) {
    this.burst = null;
    if (!this.tx) this.tx = { label, base: doc };
  }

  commit(doc: DiagramDocument): boolean {
    if (!this.tx) return false;
    const { base, label } = this.tx;
    this.tx = null;
    if (doc === base) return false;
    this.push(base, label);
    this.lastAfter = doc;
    return true;
  }

  /**
   * Co-editing: someone else's change landed in the middle of my gesture (a drag). Apply it to the
   * gesture's starting point too, so committing records only MY change (undo will not revert theirs)
   * and cancelling (Escape) restores their change instead of the old state.
   */
  rebaseTransaction(remote: Patch | undefined) {
    if (!this.tx || !remote) return;
    try { this.tx.base = applyPatch(this.tx.base as unknown as Json, remote) as unknown as DiagramDocument; } catch { /* keep the old base */ }
  }

  cancel(): DiagramDocument | null {
    const base = this.tx?.base ?? null;
    this.tx = null;
    return base;
  }

  /**
   * Undo as an INVERSE PATCH applied to the live document (id-keyed merge).
   * Alone this is byte-equivalent to classic undo; while collaborating it
   * reverts only what I changed and keeps everyone else's edits that arrived
   * since — so remote updates no longer wipe the stack.
   */
  undo(doc: DiagramDocument): DiagramDocument | null {
    if (this.tx) return null;
    this.burst = null;
    const e = this.past.pop();
    if (!e) return null;
    const after = this.lastAfter ?? doc;
    let next: DiagramDocument = e.doc;
    try {
      const inverse = diffValue(after as unknown as Json, e.doc as unknown as Json);
      next = inverse === undefined ? doc : (applyPatch(doc as unknown as Json, inverse) as unknown as DiagramDocument);
    } catch { next = e.doc; }
    this.future.push({ doc: after, base: e.doc, label: e.label });
    this.lastAfter = e.doc; // the new top's "after" is the state this change started from
    return next;
  }

  redo(doc: DiagramDocument): DiagramDocument | null {
    if (this.tx) return null;
    this.burst = null;
    const e = this.future.pop();
    if (!e) return null;
    let next: DiagramDocument = e.doc;
    try {
      if (e.base) {
        const forward = diffValue(e.base as unknown as Json, e.doc as unknown as Json);
        next = forward === undefined ? doc : (applyPatch(doc as unknown as Json, forward) as unknown as DiagramDocument);
      }
    } catch { next = e.doc; }
    this.past.push({ doc: e.base ?? doc, label: e.label });
    this.lastAfter = e.doc;
    return next;
  }

  clear() { this.past = []; this.future = []; this.tx = null; this.lastAfter = null; this.burst = null; }

  private push(doc: DiagramDocument, label: string) {
    this.burst = null;
    this.past.push({ doc, label });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
}

/**
 * Copy-on-write editing of one page. Only nodes/edges you touch are cloned,
 * so commands stay cheap during 60 fps drags on large documents.
 */
export class PageDraft {
  page: DiagramPage;
  private touchedN = new Set<Id>();
  private touchedE = new Set<Id>();
  private idxN = new Map<Id, number>();
  private idxE = new Map<Id, number>();

  constructor(src: DiagramPage) {
    this.page = { ...src, nodes: [...src.nodes], edges: [...src.edges], layers: src.layers.map((l) => ({ ...l })) };
    this.reindex();
  }

  reindex() {
    this.idxN.clear(); this.idxE.clear();
    this.page.nodes.forEach((n, i) => this.idxN.set(n.id, i));
    this.page.edges.forEach((e, i) => this.idxE.set(e.id, i));
  }

  has(id: Id) { return this.idxN.has(id); }
  get(id: Id): DiagramNode | undefined { const i = this.idxN.get(id); return i === undefined ? undefined : this.page.nodes[i]; }
  getEdge(id: Id): DiagramEdge | undefined { const i = this.idxE.get(id); return i === undefined ? undefined : this.page.edges[i]; }

  /** Mutable clone of a node (cloned once per draft). */
  node(id: Id): DiagramNode | undefined {
    const i = this.idxN.get(id);
    if (i === undefined) return undefined;
    if (!this.touchedN.has(id)) { this.page.nodes[i] = clone(this.page.nodes[i]); this.touchedN.add(id); }
    return this.page.nodes[i];
  }

  edge(id: Id): DiagramEdge | undefined {
    const i = this.idxE.get(id);
    if (i === undefined) return undefined;
    if (!this.touchedE.has(id)) { this.page.edges[i] = clone(this.page.edges[i]); this.touchedE.add(id); }
    return this.page.edges[i];
  }

  addNodes(nodes: DiagramNode[], at?: number) {
    if (at === undefined) this.page.nodes.push(...nodes); else this.page.nodes.splice(at, 0, ...nodes);
    nodes.forEach((n) => this.touchedN.add(n.id));
    this.reindex();
  }

  addEdges(edges: DiagramEdge[]) { this.page.edges.push(...edges); edges.forEach((e) => this.touchedE.add(e.id)); this.reindex(); }

  removeNodes(ids: Set<Id>) {
    this.page.nodes = this.page.nodes.filter((n) => !ids.has(n.id));
    this.page.edges = this.page.edges.filter((e) => !ids.has(e.source.nodeId) && !ids.has(e.target.nodeId));
    this.reindex();
  }

  removeEdges(ids: Set<Id>) { this.page.edges = this.page.edges.filter((e) => !ids.has(e.id)); this.reindex(); }

  setNodeOrder(nodes: DiagramNode[]) { this.page.nodes = nodes; this.reindex(); }
}

/** Apply a draft edit to one page and return the new document (or the same doc if nothing changed). */
export function editPage(doc: DiagramDocument, pageId: Id, fn: (d: PageDraft) => void | false): DiagramDocument {
  const i = doc.pages.findIndex((p) => p.id === pageId);
  if (i < 0) return doc;
  const draft = new PageDraft(doc.pages[i]);
  if (fn(draft) === false) return doc;
  // Clean up exactly the targets removed by this command, including incident
  // connectors, layer deletion and auto-removed empty groups. Do not prune by
  // shape type, track group, selection or currently visible renderer objects.
  const before = doc.pages[i];
  if ((draft.page.timeline || draft.page.simulation) && (draft.page.nodes.length < before.nodes.length || draft.page.edges.length < before.edges.length)) {
    const live = new Set([...draft.page.nodes, ...draft.page.edges].map(item => item.id));
    const removed = new Set([...before.nodes, ...before.edges].filter(item => !live.has(item.id)).map(item => item.id));
    const nextTimeline = removeTimelineTargets(draft.page.timeline, removed);
    if (nextTimeline !== draft.page.timeline) draft.page.timeline = nextTimeline;
    const nextSim = removeSimulationTargets(draft.page.simulation, removed);
    if (nextSim !== draft.page.simulation) draft.page.simulation = nextSim;
  }
  const pages = [...doc.pages];
  pages[i] = capTablePage(draft.page);
  return { ...doc, pages, updatedAt: Date.now() };
}

export function editDoc(doc: DiagramDocument, fn: (d: DiagramDocument) => void | false): DiagramDocument {
  const next: DiagramDocument = { ...doc, pages: [...doc.pages], assets: { ...doc.assets }, libraries: [...doc.libraries] };
  if (fn(next) === false) return doc;
  next.updatedAt = Date.now();
  return next;
}
