/**
 * Live co-editing rooms (Yjs CRDT).
 *
 * Every project that someone has open live gets one room: a Y.Doc in memory, fed by the browsers'
 * Yjs updates (binary frames on the presence WebSocket, y-protocols sync format). Edits from
 * different people are merged by Yjs itself: there is no "baseVersion" for live editors and
 * therefore no conflict to resolve.
 *
 * Storage grows with the CHANGE, not with the document (v1.15):
 *  - about half a second after a change the room APPENDS the new Yjs updates to `project_updates`
 *    (a keystroke or a drag is a few hundred bytes);
 *  - now and then it COMPACTS: writes the full state (`projects.ydoc`) and the readable JSON
 *    (`projects.data`, what REST readers, exports, versions and backups use), bumps `version`
 *    (compare-and-set) and deletes the appended rows it covered. That happens a minute into a stretch
 *    of editing, when the log grows, when a REST reader needs the JSON and when the room closes.
 *    A compaction first loads every appended row, whoever wrote it, so nothing can be lost.
 *  - pictures never stay inside a room: an inline data URL is moved to the `blobs` table and the
 *    document keeps its key (blobs.ts);
 *  - drag previews (`MSG_PREVIEW`) are relayed to the others but never stored: only the drop is.
 *
 * Several API processes relay updates over the bus (Redis, or PostgreSQL LISTEN/NOTIFY); what does
 * not fit a message is appended at once and the others read it from the log. Older clients that save
 * whole documents over REST are merged relative to the version they started from. View-only members
 * receive everything, and whatever they send is ignored.
 */
import { randomUUID } from 'node:crypto';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as sync from 'y-protocols/sync';
import * as Y from 'yjs';
import { localBus, type Bus } from './bus.js';
import { externalizeAsset, externalizeDoc } from './blobs.js';
import type { Store } from './store/types.js';
import { changedLockedPages, restoreLockedPages } from './access.js';
import { applyJsonToY, genesis, generationOf, upgradeTexts, YJsonView, yToJson, type Json } from './ymodel.js';

/** First varUint of every binary frame. 0 = y-protocols sync (as y-websocket), 1 = a piece of a large
 *  frame (chunks.ts), 2 = a drag preview: client → server [2, json], server → client [2, from, json];
 *  an empty json ends that person's preview. */
export const MSG_SYNC = 0, MSG_PREVIEW = 2;

export interface CollabConn {
  /** send one binary frame to this browser tab */
  send(frame: Uint8Array): void;
  /** send a JSON control message (e.g. a notice) */
  notify?(message: unknown): void;
  /** close the socket (the browser reconnects) */
  close?(): void;
  userId: string;
  canEdit: boolean;
  /** identifies this tab's drag previews for the others */
  key?: string;
  /** v1.24: pages this person may not change (page locks) — their edits there are undone at once */
  lockedPages?: ReadonlySet<string>;
}
export interface Added { nodes: { id: string; pageId: string; type?: unknown; kind?: unknown }[]; newPages: string[]; pageCount: number }
export interface CollabHooks {
  /** a room was compacted as `version` (cache invalidation, version broadcast, automatic snapshots) */
  persisted?(projectId: string, version: number, data: Json, editorId: string | null): Promise<void> | void;
  /** server-side rules for blocks / pages someone just ADDED (shapes the admin turned off, page
   *  limit). Runs only for updates that add something. */
  policy?(userId: string, added: Added): Promise<{ replaceTypes?: Record<string, string>; dropPages?: string[]; notice?: string; vars?: Record<string, string | number> } | null>;
}
export interface CollabOptions {
  /** relay between API processes (default: none — a single process) */
  bus?: Bus;
  /** delay before appending new updates (ms) */
  appendDelayMs?: number;
  /** compaction: this long into a stretch of changes, or when the log reaches these sizes */
  compactAfterMs?: number; compactRows?: number; compactBytes?: number;
  idleMs?: number;
  /** how often rooms check the database for updates they did not hear about (multi-process only) */
  pollMs?: number;
  now?: () => number;
}

interface Room {
  id: string; doc: Y.Doc; view: YJsonView; gen: string; name: string;
  conns: Set<CollabConn>;
  /** projects.version at the last load / compaction, and the JSON compacted as recent versions */
  version: number; saved: Map<number, Json>;
  /** highest project_updates.seq this room holds */
  seq: number;
  /** this process's updates not appended yet */
  pending: Uint8Array[];
  appendTimer?: ReturnType<typeof setTimeout>;
  /** content changed since the last compaction */
  changed: boolean; firstChangeAt: number; compactTimer?: ReturnType<typeof setTimeout>;
  logRows: number; logBytes: number;
  /** appends and compactions run one after the other */
  lock: Promise<void>;
  /** user id credited with the next compaction (updated_by) */
  editor: string | null;
  idle?: ReturnType<typeof setTimeout>;
  closed: boolean;
  /** an update too large for the bus is only here: append at once and tell the others */
  urgent: boolean;
  /** what the update being applied ADDED (filled by the observer, read after applyUpdate) */
  added: { nodes: Map<string, string>; pages: Set<string>; assets: Set<string> };
  /** v1.24: updates held back while a change to a locked page is checked (and undone) */
  hold: Uint8Array[] | null;
}

const ORIGIN_DB = Symbol('db'), ORIGIN_BUS = Symbol('bus'), ORIGIN_REST = Symbol('rest'), ORIGIN_POLICY = Symbol('policy'), ORIGIN_UPGRADE = Symbol('upgrade'), ORIGIN_LOCK = Symbol('lock');
const KEEP_BASES = 40;
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
type YType = Y.AbstractType<unknown>;
const parentOf = (t: YType): YType | null => (t as unknown as { _item: { parent: YType } | null })._item?.parent ?? null;
const keyOf = (t: YType): string | null => (t as unknown as { _item: { parentSub: string | null } | null })._item?.parentSub ?? null;

export const syncFrame = (write: (enc: encoding.Encoder) => void) => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_SYNC);
  write(enc);
  return encoding.toUint8Array(enc);
};
const previewFrame = (from: string, json: Uint8Array) => {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MSG_PREVIEW);
  encoding.writeVarString(enc, from);
  encoding.writeVarUint8Array(enc, json);
  return encoding.toUint8Array(enc);
};

export type Collab = ReturnType<typeof createCollab>;
/** v1.38: the origin of a change made on the server for someone (an MCP action): stored and sent like their own edit */
export interface McpOrigin { mcpUser: string }

export function createCollab(store: Store, opts: CollabOptions = {}) {
  const now = opts.now ?? Date.now;
  const appendDelay = opts.appendDelayMs ?? 400, compactAfter = opts.compactAfterMs ?? 60_000;
  const compactRows = opts.compactRows ?? 300, compactBytes = opts.compactBytes ?? 1_000_000, idleMs = opts.idleMs ?? 30_000;
  const rooms = new Map<string, Room>();
  const opening = new Map<string, Promise<Room>>();
  const conns = new WeakSet<CollabConn>();
  const connKeys = new WeakMap<CollabConn, string>();
  const keyFor = (c: CollabConn) => c.key ?? connKeys.get(c) ?? (connKeys.set(c, randomUUID()), connKeys.get(c)!);
  let hooks: CollabHooks = {};

  /* ---------------------------------------------------------- multi-process relay */
  const bus = opts.bus ?? localBus();
  const instance = randomUUID(), channel = 'isodraw:collab:v1';
  type Relay = { instance: string; project: string; gen: string } & (
    | { kind: 'update' | 'want'; data: string }
    /** a drag preview (empty data = ended) */
    | { kind: 'preview'; from: string; data: string }
    /** appended to the log; full = it did not fit the bus, read it from the log */
    | { kind: 'appended'; seq: number; full?: boolean }
    /** compacted as `version`; sv = the state it holds */
    | { kind: 'compacted'; version: number; sv?: string });
  const send = (message: Relay) => {
    if (bus.kind === 'local') return true;
    const text = JSON.stringify(message);
    if (text.length > bus.maxBytes) return false;
    bus.publish(channel, text);
    return true;
  };
  const relay = (room: Room, kind: 'update' | 'want', data: Uint8Array) => {
    if (bus.kind === 'local' || send({ instance, project: room.id, gen: room.gen, kind, data: b64(data) })) return;
    if (kind === 'want') return; // a state vector: never that large
    // too big for the bus (a large paste, a long-offline catch-up): it is in `pending` — append it
    // right away and tell the others to read the log
    room.urgent = true;
    scheduleAppend(room);
  };
  const covers = (doc: Y.Doc, sv: Uint8Array) => {
    const mine = Y.decodeStateVector(Y.encodeStateVector(doc));
    for (const [client, clock] of Y.decodeStateVector(sv)) if ((mine.get(client) ?? 0) < clock) return false;
    return true;
  };
  bus.subscribe(channel, (raw) => {
    try {
      const m = JSON.parse(raw) as Relay;
      const room = rooms.get(m.project);
      if (m.instance === instance || !room || room.closed || m.gen !== room.gen) return;
      if (m.kind === 'update') Y.applyUpdate(room.doc, unb64(m.data), ORIGIN_BUS);
      else if (m.kind === 'want') relay(room, 'update', Y.encodeStateAsUpdate(room.doc, unb64(m.data)));
      else if (m.kind === 'preview') { const frame = previewFrame(m.from, unb64(m.data)); for (const c of room.conns) c.send(frame); }
      else if (m.kind === 'appended') { if (m.full && m.seq > room.seq) void readLog(room).catch(() => undefined); }
      else if (m.kind === 'compacted' && m.version > room.version) {
        // already holds everything they wrote: just move the version on; otherwise load it
        if (m.sv && covers(room.doc, unb64(m.sv))) room.version = m.version;
        else void catchUp(room).catch(() => undefined);
      }
    } catch { /* ignore malformed relay messages */ }
  });
  // messages sent while the connection was down are lost: read what others stored, store what we have
  bus.onReconnect(() => {
    for (const room of rooms.values()) {
      if (room.closed) continue;
      void catchUp(room).catch(() => undefined);
      // what this process stored meanwhile is in the log: tell the others to read it
      void append(room).then(() => { send({ instance, project: room.id, gen: room.gen, kind: 'appended', seq: room.seq, full: true }); }).catch(() => undefined);
    }
  });
  // safety net: updates another process stored while we did not listen
  const poll = bus.kind === 'local' ? undefined : setInterval(() => {
    for (const room of rooms.values()) {
      if (room.closed || !room.conns.size) continue;
      void store.projectHead(room.id).then((h) => {
        if (!h) return;
        if (h.version > room.version) return catchUp(room);
        if (h.seq > room.seq) return readLog(room);
      }).catch(() => undefined);
    }
  }, opts.pollMs ?? 10_000);
  poll?.unref?.();

  /* ---------------------------------------------------------------- persistence */
  const serial = (room: Room, task: () => Promise<void>) => {
    const run = room.lock.then(task, task);
    room.lock = run.catch((e) => { console.error('[collab] storage failed', room.id, (e as Error).message); });
    return run;
  };
  const scheduleAppend = (room: Room) => {
    if (room.closed && !room.pending.length) return;
    if (room.appendTimer && !room.urgent) return;
    clearTimeout(room.appendTimer);
    room.appendTimer = setTimeout(() => { room.appendTimer = undefined; void append(room).catch(() => undefined); }, room.urgent ? 0 : appendDelay);
    room.appendTimer.unref?.();
  };
  const scheduleCompact = (room: Room, delay?: number) => {
    if (!room.changed) return;
    clearTimeout(room.compactTimer);
    room.compactTimer = setTimeout(() => { room.compactTimer = undefined; void compact(room).catch(() => undefined); },
      delay ?? Math.max(0, room.firstChangeAt + compactAfter - now()));
    room.compactTimer.unref?.();
  };
  const markChanged = (room: Room, editor: string | null) => {
    if (editor) room.editor = editor;
    if (!room.changed) { room.changed = true; room.firstChangeAt = now(); scheduleCompact(room); }
    else if (!room.compactTimer) scheduleCompact(room);
  };

  /** Append this process's new updates to the log. */
  function append(room: Room) {
    return serial(room, async () => {
      if (!room.pending.length) return;
      const updates = room.pending.splice(0);
      const merged = updates.length === 1 ? updates[0] : Y.mergeUpdates(updates);
      try {
        const seq = await store.appendYUpdate(room.id, merged);
        room.seq = Math.max(room.seq, seq);
        room.logRows++; room.logBytes += merged.length;
        const full = room.urgent;
        room.urgent = false;
        send({ instance, project: room.id, gen: room.gen, kind: 'appended', seq, full });
        if (room.logRows >= compactRows || room.logBytes >= compactBytes) scheduleCompact(room, 0);
      } catch (e) {
        if (await store.projectHead(room.id).catch(() => null) === null) return; // project purged
        room.pending.unshift(merged);
        setTimeout(() => scheduleAppend(room), 1000).unref?.();
        throw e;
      }
    });
  }

  /** Apply log rows written after what this room holds (by other processes). */
  function readLog(room: Room) {
    return serial(room, async () => {
      for (const r of await store.listYUpdates(room.id, room.seq)) {
        Y.applyUpdate(room.doc, r.data, ORIGIN_DB);
        room.seq = Math.max(room.seq, r.seq);
      }
    });
  }

  /** Take a newer compacted state into the room: the binary state when it is of the same
   *  generation, otherwise (a backup restore) the JSON change relative to what we compacted. */
  function fold(room: Room, row: { version: number; data: unknown; ydoc: Uint8Array | null; updatedBy: string | null }) {
    if (row.version <= room.version) return;
    const base = room.saved.get(room.version) ?? room.view.json();
    let same = false;
    if (row.ydoc) {
      const other = new Y.Doc();
      try { Y.applyUpdate(other, row.ydoc); same = generationOf(other) === room.gen; } catch { same = false; }
      other.destroy();
      if (same) Y.applyUpdate(room.doc, row.ydoc, ORIGIN_DB);
    }
    if (!same) {
      applyJsonToY(room.doc, base, row.data as Json, ORIGIN_DB);
      markChanged(room, row.updatedBy); // the database holds no state of this generation now
    }
    room.version = row.version;
    room.saved.set(row.version, row.data as Json);
  }
  function catchUp(room: Room) {
    return serial(room, async () => {
      const row = await store.getYState(room.id);
      if (!row || room.closed) return;
      fold(room, row);
      for (const r of await store.listYUpdates(room.id, 0)) { Y.applyUpdate(room.doc, r.data, ORIGIN_DB); room.seq = Math.max(room.seq, r.seq); }
    });
  }

  /** Write the full state + JSON, drop the log rows it covers (compare-and-set on version). */
  function compact(room: Room, force = false) {
    clearTimeout(room.compactTimer); room.compactTimer = undefined;
    return serial(room, async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        if (!room.changed && !force) return;
        // everything in the log, whoever appended it: the full state must contain it all
        const rows = await store.listYUpdates(room.id, 0);
        for (const r of rows) Y.applyUpdate(room.doc, r.data, ORIGIN_DB);
        const upTo = rows.length ? rows[rows.length - 1].seq : 0;
        room.seq = Math.max(room.seq, upTo);
        const data = room.view.json();
        const pages = Array.isArray(data.pages) ? data.pages.length : 0;
        if (!pages) return; // transient state without pages (two people deleted the last two at once): wait
        const included = room.pending.length; // the full state below contains these too
        const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : room.name;
        room.changed = false;
        const res = await store.updateProject(room.id, room.version, { name, data, pages, updatedBy: room.editor, ydoc: Y.encodeStateAsUpdate(room.doc), compactUpTo: upTo }, now());
        if (res.ok) {
          room.pending.splice(0, included);
          if (!room.pending.length) { clearTimeout(room.appendTimer); room.appendTimer = undefined; }
          room.version = res.version; room.name = name; room.logRows = 0; room.logBytes = 0;
          room.saved.set(res.version, data);
          for (const v of room.saved.keys()) if (v <= res.version - KEEP_BASES) room.saved.delete(v);
          const sv = b64(Y.encodeStateVector(room.doc));
          if (!send({ instance, project: room.id, gen: room.gen, kind: 'compacted', version: res.version, sv }))
            send({ instance, project: room.id, gen: room.gen, kind: 'compacted', version: res.version });
          try { await hooks.persisted?.(room.id, res.version, data, room.editor); } catch (e) { console.error('[collab] after-save hook failed', (e as Error).message); }
          return;
        }
        // another process (or a REST save) compacted first: take theirs in and try again
        const row = await store.getYState(room.id);
        if (!row) return; // purged
        fold(room, row);
        room.changed = true;
      }
    });
  }

  /* ---------------------------------------------------------------- rooms */
  /** Move inline pictures of a room into the blob table (key stays in the document). */
  async function externalizeAssets(room: Room, ids: Iterable<string> | null, by: string | null) {
    const assets = room.doc.getMap('doc').get('assets');
    if (!(assets instanceof Y.Map)) return;
    const found: { id: string; dataUrl: string; value: Record<string, unknown> }[] = [];
    for (const id of ids ?? [...assets.keys()]) {
      const v = assets.get(id) as { dataUrl?: string } | undefined;
      const x = externalizeAsset(v);
      if (x) { found.push({ id, dataUrl: v!.dataUrl!, value: x.value }); await store.putBlob({ key: x.blob.key, mime: x.blob.mime, size: x.blob.data.length, data: x.blob.data, createdBy: by, createdAt: now() }); }
    }
    if (!found.length || room.closed) return;
    room.doc.transact(() => {
      for (const f of found) if ((assets.get(f.id) as { dataUrl?: string } | undefined)?.dataUrl === f.dataUrl) assets.set(f.id, f.value);
    }, ORIGIN_UPGRADE);
  }

  /** Server rules for what an editor just added (event-driven: nothing to do for most updates). */
  async function checkAdded(room: Room, conn: CollabConn, nodes: Map<string, string>, pages: Set<string>, assets: Set<string>) {
    if (assets.size) await externalizeAssets(room, assets, conn.userId);
    if (!hooks.policy || (!nodes.size && !pages.size)) return;
    const json = room.view.json() as { pages?: { id: string; nodes?: { id: string; type?: unknown; kind?: unknown }[] }[] };
    const list = Array.isArray(json.pages) ? json.pages : [];
    const added: Added = { nodes: [], newPages: [...pages], pageCount: list.length };
    for (const p of list) {
      if (!Array.isArray(p?.nodes)) continue;
      const whole = pages.has(p.id);
      for (const n of p.nodes) if (n && (whole || nodes.get(n.id) === p.id)) added.nodes.push({ id: n.id, pageId: p.id, type: n.type, kind: n.kind });
    }
    const res = await hooks.policy(conn.userId, added).catch(() => null);
    if (!res || room.closed) return;
    const after = room.view.json() as typeof json;
    const types = res.replaceTypes ?? {}, drop = new Set(res.dropPages ?? []);
    const fixed = { ...after, pages: (after.pages ?? []).filter((p) => !drop.has(p.id)).map((p) => !Array.isArray(p.nodes) || !p.nodes.some((n) => n && types[n.id]) ? p
      : { ...p, nodes: p.nodes.map((n) => n && types[n.id] ? { ...n, type: types[n.id] } : n) }) };
    room.editor = conn.userId;
    applyJsonToY(room.doc, after as Json, fixed as Json, ORIGIN_POLICY);
    if (res.notice) conn.notify?.({ type: 'notice', text: res.notice, vars: res.vars });
  }

  const wire = (room: Room) => {
    room.doc.on('update', (update: Uint8Array, origin: unknown) => {
      if (room.hold) { room.hold.push(update); return; } // receive() sends it on, with the undo
      const frame = syncFrame((enc) => sync.writeUpdate(enc, update));
      for (const c of room.conns) if (c !== origin) c.send(frame);
      if (origin === ORIGIN_BUS || origin === ORIGIN_DB) return; // another process stores it
      relay(room, 'update', update);
      room.pending.push(update);
      scheduleAppend(room);
      markChanged(room, conns.has(origin as CollabConn) ? (origin as CollabConn).userId : (origin as McpOrigin | null)?.mcpUser ?? null);
    });
    // what an editor's update ADDS: nodes and pages (server rules), pictures (to the blob table)
    room.doc.getMap('doc').observeDeep((events, tr) => {
      if (!conns.has(tr.origin as CollabConn)) return;
      for (const e of events) {
        if (!(e.target instanceof Y.Map)) continue;
        const target = e.target as YType;
        const added = [...(e as Y.YMapEvent<unknown>).changes.keys].filter(([, c]) => c.action !== 'delete').map(([k]) => k);
        if (!added.length) continue;
        const root = room.doc.getMap('doc');
        if (target === root) {
          // the whole pictures map is new (the first picture of a document)
          const assets = added.includes('assets') ? root.get('assets') : null;
          if (assets instanceof Y.Map) for (const k of assets.keys()) room.added.assets.add(k);
          continue;
        }
        if (keyOf(target) === 'assets' && parentOf(target) === root) { for (const k of added) room.added.assets.add(k); continue; }
        if (keyOf(target) !== '__items') continue;
        const collection = parentOf(target), field = collection && keyOf(collection);
        if (field === 'pages' && collection && parentOf(collection) === room.doc.getMap('doc')) for (const k of added) room.added.pages.add(k);
        else if (field === 'nodes' && collection) {
          const page = parentOf(collection), pageId = page && keyOf(page);
          if (pageId) for (const k of added) if ((e as Y.YMapEvent<unknown>).changes.keys.get(k)!.action === 'add') room.added.nodes.set(k, pageId);
        }
      }
    });
  };

  async function open(id: string): Promise<Room> {
    const live = rooms.get(id);
    if (live && !live.closed) { clearTimeout(live.idle); return live; }
    const pending = opening.get(id);
    if (pending) return pending;
    const task = (async () => {
      for (let attempt = 0; ; attempt++) {
        const row = await store.getYState(id);
        if (!row) throw new Error('Project not found');
        let doc: Y.Doc | undefined, gen: string | undefined;
        if (row.ydoc) {
          doc = new Y.Doc();
          try { Y.applyUpdate(doc, row.ydoc, ORIGIN_DB); gen = generationOf(doc); } catch { gen = undefined; }
        }
        if (!doc || !gen) {
          // first live session of this project (or after a backup restore): build it from the JSON,
          // pictures already moved out
          const ext = externalizeDoc(row.data);
          for (const b of ext.blobs) await store.putBlob({ key: b.key, mime: b.mime, size: b.data.length, data: b.data, createdBy: null, createdAt: now() });
          ({ doc, gen } = genesis(ext.doc as Json, `${id}:${row.version}`));
          if (!(await store.setYdoc(id, row.version, Y.encodeStateAsUpdate(doc))) && attempt < 4) continue; // compacted meanwhile: rebuild
        }
        let seq = 0;
        for (const r of await store.listYUpdates(id, 0)) { Y.applyUpdate(doc, r.data, ORIGIN_DB); seq = r.seq; }
        const room: Room = { id, doc, view: new YJsonView(doc), gen, name: row.name, conns: new Set(), version: row.version,
          saved: new Map([[row.version, row.data as Json]]), seq, pending: [], changed: false, firstChangeAt: 0, logRows: 0, logBytes: 0,
          lock: Promise.resolve(), editor: null, closed: false, urgent: false, added: { nodes: new Map(), pages: new Set(), assets: new Set() }, hold: null };
        wire(room);
        rooms.set(id, room);
        // a room stored by 1.13 holds text as plain strings, and by ≤ 1.14 pictures inline: convert
        upgradeTexts(doc, ORIGIN_UPGRADE);
        await externalizeAssets(room, null, null);
        relay(room, 'want', Y.encodeStateVector(doc)); // other processes send what this one lacks
        return room;
      }
    })().finally(() => opening.delete(id));
    opening.set(id, task);
    return task;
  }

  async function close(room: Room) {
    if (room.conns.size || room.closed) return;
    await append(room);
    await compact(room);
    if (room.conns.size || room.changed || room.pending.length) return;
    room.closed = true;
    clearTimeout(room.appendTimer); clearTimeout(room.compactTimer); clearTimeout(room.idle);
    if (rooms.get(room.id) === room) rooms.delete(room.id);
    room.doc.destroy();
  }
  const idleClose = (room: Room) => {
    clearTimeout(room.idle);
    room.idle = setTimeout(() => { void close(room).catch(() => undefined); }, idleMs);
    room.idle.unref?.();
  };

  /** Compact a project whose room is in another process (or gone): stored state + log → JSON. */
  async function compactCold(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const head = await store.projectHead(id);
      if (!head?.seq) return false; // nothing appended: the JSON is current
      const rows = await store.listYUpdates(id, 0);
      if (!rows.length) return false;
      const row = await store.getYState(id);
      if (!row?.ydoc) return false;
      const doc = new Y.Doc();
      try {
        Y.applyUpdate(doc, row.ydoc);
        const gen = generationOf(doc);
        for (const r of rows) Y.applyUpdate(doc, r.data);
        const data = yToJson(doc);
        const pages = Array.isArray(data.pages) ? data.pages.length : 0;
        if (!pages || !gen) return false;
        const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : row.name;
        const res = await store.updateProject(id, row.version, { name, data, pages, updatedBy: row.updatedBy, ydoc: Y.encodeStateAsUpdate(doc), compactUpTo: rows[rows.length - 1].seq }, now());
        if (!res.ok) continue;
        send({ instance, project: id, gen, kind: 'compacted', version: res.version, sv: b64(Y.encodeStateVector(doc)) });
        try { await hooks.persisted?.(id, res.version, data, row.updatedBy); } catch { /* cache only */ }
        return true;
      } finally { doc.destroy(); }
    }
    return false;
  }

  /** A REST write for a project with no room in this process: into its stored Yjs state. */
  async function applyCold(id: string, json: Json, userId: string, baseVersion?: number): Promise<{ version: number } | { conflict: number } | null> {
    const row = await store.getYState(id);
    if (!row?.ydoc) return null;
    if (baseVersion !== undefined && row.version !== baseVersion) return { conflict: row.version };
    const doc = new Y.Doc();
    try {
      try { Y.applyUpdate(doc, row.ydoc); } catch { return null; }
      const gen = generationOf(doc);
      if (!gen) return null;
      const rows = await store.listYUpdates(id, 0);
      for (const r of rows) Y.applyUpdate(doc, r.data);
      upgradeTexts(doc);
      applyJsonToY(doc, baseVersion !== undefined ? row.data as Json : yToJson(doc), json, ORIGIN_REST);
      const data = yToJson(doc);
      const pages = Array.isArray(data.pages) ? data.pages.length : 0;
      if (!pages) return null;
      const name = typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 120) : row.name;
      const res = await store.updateProject(id, row.version, { name, data, pages, updatedBy: userId, ydoc: Y.encodeStateAsUpdate(doc), compactUpTo: rows.length ? rows[rows.length - 1].seq : 0 }, now());
      if (!res.ok) return { conflict: res.currentVersion };
      send({ instance, project: id, gen, kind: 'compacted', version: res.version }); // rooms elsewhere load it
      return { version: res.version };
    } finally { doc.destroy(); }
  }

  return {
    configure(h: CollabHooks) { hooks = { ...hooks, ...h }; },

    /** Add a browser tab to the project's room. `ready` runs first (the hello message), then the
     *  server's sync step 1 goes out. */
    async join(projectId: string, conn: CollabConn, ready: (info: { gen: string; version: number }) => void) {
      let room = await open(projectId);
      if (room.closed) room = await open(projectId);
      conns.add(conn);
      room.conns.add(conn);
      clearTimeout(room.idle);
      ready({ gen: room.gen, version: room.version });
      conn.send(syncFrame((enc) => sync.writeSyncStep1(enc, room.doc)));
    },

    /** One binary frame from a browser tab. */
    receive(projectId: string, conn: CollabConn, frame: Uint8Array) {
      const room = rooms.get(projectId);
      if (!room || room.closed || !room.conns.has(conn)) return;
      let type: number, kind = 0, payload: Uint8Array;
      try {
        const dec = decoding.createDecoder(frame);
        type = decoding.readVarUint(dec);
        if (type === MSG_SYNC) kind = decoding.readVarUint(dec);
        else if (type !== MSG_PREVIEW) return;
        payload = decoding.readVarUint8Array(dec);
      } catch { return; }
      if (type === MSG_PREVIEW) {
        // a drag in progress: show it to the others, store nothing
        if (!conn.canEdit || payload.length > 4 * 1024 * 1024) return;
        const from = keyFor(conn), out = previewFrame(from, payload);
        for (const c of room.conns) if (c !== conn) c.send(out);
        send({ instance, project: room.id, gen: room.gen, kind: 'preview', from, data: b64(payload) });
        return;
      }
      if (kind === sync.messageYjsSyncStep1) {
        conn.send(syncFrame((enc) => sync.writeSyncStep2(enc, room.doc, payload)));
        return;
      }
      if ((kind !== sync.messageYjsSyncStep2 && kind !== sync.messageYjsUpdate) || !conn.canEdit) return;
      room.added = { nodes: new Map(), pages: new Set(), assets: new Set() };
      const locked = conn.lockedPages;
      if (locked?.size) {
        // v1.24 page locks: apply, compare the locked pages, undo what changed there — then everyone
        // (the sender too) gets the edit and its undo as one update, so nobody ever shows the change
        const before = room.view.json();
        room.hold = [];
        let undone: string[] = [];
        try {
          Y.applyUpdate(room.doc, payload, conn);
          const after = room.view.json();
          const restored = restoreLockedPages(before, after, locked);
          if (restored) {
            undone = changedLockedPages(before, after, locked);
            room.editor = conn.userId;
            applyJsonToY(room.doc, after, restored, ORIGIN_LOCK);
          }
        } catch (e) { console.warn('[collab] rejected a malformed update', projectId, (e as Error).message); }
        finally {
          const held = room.hold; room.hold = null;
          if (held.length) {
            const update = held.length === 1 ? held[0] : Y.mergeUpdates(held);
            const frame = syncFrame((enc) => sync.writeUpdate(enc, update));
            for (const c of room.conns) if (c !== conn || undone.length) c.send(frame);
            relay(room, 'update', update);
            room.pending.push(update);
            scheduleAppend(room);
            markChanged(room, conn.userId);
          }
        }
        if (undone.length) conn.notify?.({ type: 'notice', text: 'This page is locked — only the people the owner chose can edit it', vars: {}, pages: undone });
      } else {
        try { Y.applyUpdate(room.doc, payload, conn); } catch (e) { console.warn('[collab] rejected a malformed update', projectId, (e as Error).message); return; }
      }
      const { nodes, pages, assets } = room.added;
      if (nodes.size || pages.size || assets.size) void checkAdded(room, conn, nodes, pages, assets).catch(() => undefined);
    },

    leave(projectId: string, conn: CollabConn) {
      const room = rooms.get(projectId);
      if (!room || !room.conns.delete(conn)) return;
      // a drag this tab had going ends for everyone
      const end = previewFrame(keyFor(conn), new Uint8Array());
      for (const c of room.conns) c.send(end);
      send({ instance, project: room.id, gen: room.gen, kind: 'preview', from: keyFor(conn), data: '' });
      if (room.conns.size) return;
      void append(room).catch(() => undefined);
      idleClose(room);
    },

    hasRoom: (projectId: string) => !!rooms.get(projectId) && !rooms.get(projectId)!.closed,
    /** v1.24: the JSON of a version this process compacted or loaded (a REST writer's base), while it keeps it */
    savedJson(projectId: string, version: number): Json | undefined { const room = rooms.get(projectId); return room && !room.closed ? room.saved.get(version) : undefined; },

    /** The full Yjs state of a project (opening its room), for a browser that opens it: one
     *  download, and the live sync afterwards only sends what changed since. */
    async stateFor(projectId: string): Promise<{ state: Uint8Array; gen: string; version: number }> {
      const room = await open(projectId);
      if (!room.conns.size) idleClose(room);
      return { state: Y.encodeStateAsUpdate(room.doc), gen: room.gen, version: room.version };
    },

    /** Make `projects.data` current (REST readers, named versions, backups): compact the room here,
     *  or — when another process holds it — the appended log. */
    async flush(projectId: string): Promise<boolean> {
      const room = rooms.get(projectId);
      if (room && !room.closed) { const before = room.version; await append(room); await compact(room); return room.version !== before; }
      return compactCold(projectId);
    },
    async flushAll() { await Promise.allSettled([...rooms.values()].map(async (r) => { await append(r); await compact(r); })); },

    /**
     * A whole-document write from REST (a client without the live channel, a version restore).
     * `baseVersion` = the version the writer started from: only ITS changes are applied, live edits
     * made since stay. Without `baseVersion` the document is replaced (restore).
     *  - a room is open here: into the room (compacted at once, so the writer gets a new version);
     *  - the project has a Yjs state: into that state, compacted with the JSON;
     *  - no Yjs state yet: null, the caller saves the JSON as before.
     * `{ conflict }` = the base is too old to merge.
     */
    /** v1.38 — the document as the live room has it now (opens the room; it closes again when idle) */
    async read(projectId: string): Promise<Json> {
      const room = await open(projectId);
      try { return room.view.json(); } finally { if (!room.conns.size) idleClose(room); }
    },
    /** v1.38 — a change made on the server for `userId` (an MCP action). It goes into the live room as that
     *  person's edit would: everyone in the room receives the Yjs delta at once (no reload, never the whole
     *  document), and it is appended and compacted later like any edit — not saved in full every time, as
     *  applyJson does. `fn` gets the document READ-ONLY (shared with the room's cache) and returns the new one
     *  built copy-on-write — what it does not touch keeps its identity and is skipped by the diff — or null. */
    async mutate(projectId: string, userId: string, fn: (doc: Json) => Json | null): Promise<{ before: Json; after: Json; changed: boolean }> {
      const room = await open(projectId);
      try {
        await room.lock;
        const before = room.view.json();
        const next = fn(before);
        if (!next) return { before, after: before, changed: false };
        const origin: McpOrigin = { mcpUser: userId };
        applyJsonToY(room.doc, before, next, origin);
        return { before, after: room.view.json(), changed: true };
      } finally { if (!room.conns.size) idleClose(room); }
    },
    async applyJson(projectId: string, json: Json, userId: string, baseVersion?: number): Promise<{ version: number } | { conflict: number } | null> {
      const room = rooms.get(projectId);
      if (!room || room.closed) return applyCold(projectId, json, userId, baseVersion);
      await room.lock;
      let base: Json | undefined;
      if (baseVersion !== undefined) {
        if (baseVersion > room.version) await catchUp(room);
        base = room.saved.get(baseVersion);
        if (base === undefined) {
          // a version another process compacted: its JSON is still the row when nobody compacted since
          const row = await store.getYState(projectId);
          if (row && row.version === baseVersion) { base = row.data as Json; room.saved.set(row.version, base); if (row.version > room.version) fold(room, row); }
        }
        if (base === undefined) return { conflict: room.version };
      } else base = room.view.json();
      applyJsonToY(room.doc, base, json, ORIGIN_REST);
      room.editor = userId;
      await compact(room, true);
      return { version: room.version };
    },

    /** An account was locked, deleted or signed out by an admin: its live sockets close at once
     *  (the browser's reconnect then fails its access check). */
    dropUser(userId: string) {
      for (const room of rooms.values()) for (const c of [...room.conns]) if (c.userId === userId) c.close?.();
    },
    /** A project was moved, trashed or deleted by an admin: everyone in its room reconnects, and
     *  the reconnect checks access again. */
    dropProject(projectId: string) {
      const room = rooms.get(projectId);
      if (room) for (const c of [...room.conns]) c.close?.();
    },
    /** After a backup restore: rooms of the old data go away, browsers reconnect to the new one. */
    dropAll() {
      for (const room of rooms.values()) {
        room.closed = true;
        clearTimeout(room.appendTimer); clearTimeout(room.compactTimer); clearTimeout(room.idle);
        for (const c of room.conns) c.close?.();
        room.doc.destroy();
      }
      rooms.clear();
    },

    stats: () => ({ rooms: rooms.size, editors: [...rooms.values()].reduce((n, r) => n + r.conns.size, 0) }),
    /** v1.22 — Admin → System status → Live rooms: what is open on this process right now */
    roomList: () => [...rooms.values()].filter((r) => !r.closed).map((r) => {
      const people = new Map<string, { userId: string; tabs: number; canEdit: boolean }>();
      for (const c of r.conns) { const p = people.get(c.userId) ?? { userId: c.userId, tabs: 0, canEdit: false }; p.tabs++; p.canEdit ||= c.canEdit; people.set(c.userId, p); }
      return { projectId: r.id, name: r.name, version: r.version, tabs: r.conns.size, people: [...people.values()],
        unsaved: r.changed || r.pending.length > 0, changedSince: r.changed ? r.firstChangeAt : null, logRows: r.logRows };
    }),

    /** Shutdown: everything appended and compacted. */
    async close() {
      clearInterval(poll);
      await Promise.allSettled([...rooms.values()].map(async (r) => { await append(r); await compact(r); }));
    }
  };
}
