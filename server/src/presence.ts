import type { IncomingMessage, Server } from 'node:http';
import { COLLAB_MODEL } from './ymodel.js';
import { randomUUID } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { sha256 } from './auth.js';
import { parseCookies } from './http.js';
import type { AppConfig } from './app.js';
import type { CollabConn } from './collab.js';
import type { McpEvent } from './mcp/service.js';
import { localBus, type Bus } from './bus.js';
import { FrameAssembler, splitFrame } from './chunks.js';
import { matchesSession, sessionDenial } from './sessionSecurity.js';
import type { Store } from './store/types.js';

/** `key` is one connection (a browser tab); `u` is an opaque per-account token, so clients can count
 *  people rather than tabs and hide their own other tabs. */
type Peer = { key: string; u?: string; name: string; pageId: string; x?: number; y?: number; selection?: string[] };
type Change = { by: string; byId: string; label: string; at: number };
type Session = { socket: WebSocket; userId: string; sh: string; revoked: boolean; canEdit: boolean; peer: Peer };
/** Text frames are presence/control JSON; binary frames are Yjs sync messages (see collab.ts). */
const MAX_TEXT_FRAME = 16_384;

/** `bus` relays presence between API processes (Redis or PostgreSQL, see bus.ts). */
export function attachPresence(server: Server, store: Store, cfg: AppConfig, bus: Bus = localBus()) {
  // cursor packets are tiny; large Yjs frames (the first sync of a diagram full of images) arrive in
  // pieces of ~192 KB (chunks.ts), so one message never needs more than this
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 * 1024 * 1024 });
  const maxFrame = Math.max(cfg.maxBodyBytes, 4 * 1024 * 1024);
  const collab = cfg.collab;
  const rooms = new Map<string, Set<Session>>();
  cfg.dropPresenceProject = id => { for (const m of rooms.get(id) ?? []) { m.revoked = true; m.socket.close(4001, 'reload'); } };
  const revoke = (member: Session, why: string) => { member.revoked = true; member.socket.close(4003, why); };
  cfg.revokePresence = (match, why) => { for (const room of rooms.values()) for (const m of room) if (matchesSession(match, { uid: m.userId, sh: m.sh })) revoke(m, why); };
  const remote = new Map<string, Map<string, { peer: Peer; seen: number }>>();
  const instance = randomUUID();
  const channel = 'isodraw:presence:v1';
  const relay = (data: { project: string; action: 'upsert' | 'remove' | 'hello' | 'version'; peer?: Peer; version?: number; change?: Change }) => {
    if (bus.kind !== 'local') bus.publish(channel, JSON.stringify({ ...data, instance }));
  };
  const send = (socket: WebSocket, data: unknown) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  const publish = (project: string, version?: number, change?: Change) => {
    const room = rooms.get(project);
    if (!room) return;
    for (const member of room) send(member.socket, {
      type: 'presence', version, you: member.peer.u,
      // the author already sees their own edit — only tell everyone else who did it
      change: change && change.byId !== member.userId ? { by: change.by, label: change.label, at: change.at } : undefined,
      peers: [...room].filter((other) => other !== member).map((other) => other.peer)
        .concat([...remote.get(project)?.values() ?? []].map((entry) => entry.peer))
    });
  };
  {
    bus.subscribe(channel, (raw) => {
      try {
        const event = JSON.parse(raw) as { instance: string; project: string; action: 'upsert' | 'remove' | 'hello' | 'version'; peer?: Peer; version?: number; change?: Change };
        if (event.instance === instance || typeof event.project !== 'string') return;
        if (event.action === 'version') { publish(event.project, event.version, event.change); return; }
        if (event.action === 'hello') {
          for (const member of rooms.get(event.project) ?? []) relay({ project: event.project, action: 'upsert', peer: member.peer });
          return;
        }
        if (!event.peer?.key) return;
        const peers = remote.get(event.project) ?? new Map<string, { peer: Peer; seen: number }>();
        if (event.action === 'remove') peers.delete(event.peer.key);
        else peers.set(event.peer.key, { peer: event.peer, seen: Date.now() });
        if (peers.size) remote.set(event.project, peers); else remote.delete(event.project);
        publish(event.project);
      } catch { /* Ignore invalid relay messages. */ }
    });
    // back after a dropped connection: ask the other processes who is there again
    bus.onReconnect(() => { for (const project of rooms.keys()) relay({ project, action: 'hello' }); });
  }
  /* v1.38 — Claude Desktop (MCP) activity, on these same sockets (no extra connection per action). Events
   * for one socket are sent together every 40 ms at most, in order. Session and action events go to the
   * token owner's tabs (any project) and, for an action on a project, to everyone in that project's room;
   * Claude's cursor goes to the project's room. Other processes get them over the bus. */
  {
    const aiChannel = 'isodraw:mcp:v1';
    const queued = new Map<WebSocket, unknown[]>();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => { timer = null; for (const [ws, events] of queued) send(ws, { type: 'ai', events }); queued.clear(); };
    const deliver = (e: McpEvent) => {
      const to = new Set<WebSocket>();
      if (e.t === 'cursor') for (const m of rooms.get(e.projectId) ?? []) to.add(m.socket);
      else {
        for (const room of rooms.values()) for (const m of room) if (m.userId === e.userId) to.add(m.socket);
        if ((e.t === 'action' || e.t === 'plan') && e.projectId) for (const m of rooms.get(e.projectId) ?? []) to.add(m.socket);
      }
      for (const ws of to) { const q = queued.get(ws); if (q) q.push(e); else queued.set(ws, [e]); }
      if (to.size && !timer) { timer = setTimeout(flush, 40); timer.unref?.(); }
    };
    cfg.mcpEmit = (e) => { deliver(e); if (bus.kind !== 'local') bus.publish(aiChannel, JSON.stringify({ instance, e })); };
    if (bus.kind !== 'local') bus.subscribe(aiChannel, (raw) => { try { const m = JSON.parse(raw) as { instance: string; e: McpEvent }; if (m.instance !== instance && m.e?.t) deliver(m.e); } catch { /* ignore */ } });
    // blocks someone else has selected (and so may be dragging or typing in) right now: id → their name
    cfg.mcpBusy = (projectId, userId) => {
      const out = new Map<string, string>(), mine = sha256('presence:' + userId).slice(0, 16);
      for (const m of rooms.get(projectId) ?? []) if (m.userId !== userId) for (const id of m.peer.selection ?? []) out.set(id, m.peer.name);
      for (const { peer } of remote.get(projectId)?.values() ?? []) if (peer.u !== mine) for (const id of peer.selection ?? []) out.set(id, peer.name);
      return out;
    };
  }
  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const match = /^\/api\/projects\/([^/]+)\/presence$/.exec(url.pathname);
    if (!match) { socket.destroy(); return; }
    const reject = () => { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); };
    void (async () => {
      const origin = req.headers.origin;
      if (!origin || (new URL(origin).host !== req.headers.host && !cfg.allowedOrigins.includes(origin))) return reject();
      if (cfg.featureOn && !(await cfg.featureOn('presence'))) return reject();
      const token = parseCookies(req.headers.cookie).isodraw_sid;
      if (!token) return reject();
      const sh = sha256(token);
      const session = await store.getSessionIdentity(sh);
      if (cfg.sessionCheck && !(await cfg.sessionCheck(sh)).userId) return reject();
      if (!session || session.disabled || session.mustChangePassword || session.expiresAt <= Date.now()) return reject();
      const projectId = decodeURIComponent(match[1]);
      const project = await store.getProject(projectId);
      // v1.24: the same rules as the REST API (team projects, groups, managers, page locks)
      const acc = !project ? null : cfg.projectAccess ? await cfg.projectAccess(projectId, session.userId)
        // without the app (tests): owner or member, as before 1.24
        : { role: project.ownerId === session.userId ? 'owner' as const : await store.getMemberRole(projectId, session.userId), lockedPages: [] as string[] };
      if (!project || project.deletedAt !== null || !acc?.role) return reject();
      const roomLocked = await store.isRoomLocked(projectId);
      const role = acc.role !== 'view' && !roomLocked;
      const lockedPages = new Set(acc.lockedPages);
      const user = await store.getUserById(session.userId);
      // maintenance pauses live edits too (admins excepted), checked on every update
      const admin = !!user && !!cfg.isAdminAccount?.(user);
      const editable = () => role && (admin || !cfg.maintenanceNow?.());
      const canEdit = editable();
      if (!user || user.disabled || (rooms.get(projectId)?.size ?? 0) >= 200) return reject();
      // live co-editing (Yjs) for this person? Off = the browser keeps saving whole documents over REST
      const wantsLive = !!collab && (!cfg.featureOn || await cfg.featureOn('coEditing', user.id));
      // v1.31.1: a browser still running an older app writes an older shape of the shared document
      // (it could replace a whole list of simulation steps others edit one by one): keep it out of the
      // live room — it saves whole documents, which the version check guards — and ask it to reload
      const outdated = wantsLive && Number(url.searchParams.get('cv') ?? 0) < COLLAB_MODEL;
      const coEdit = wantsLive && !outdated;
      sockets.handleUpgrade(req, socket, head, (ws) => {
        const member: Session = { socket: ws, userId: user.id, sh, revoked: false, get canEdit() { return !this.revoked && editable(); }, peer: { key: `p-${randomUUID()}`, u: sha256('presence:' + user.id).slice(0, 16), name: user.name, pageId: '' } };
        const room = rooms.get(projectId) ?? new Set<Session>();
        room.add(member); rooms.set(projectId, room);
        // Frames are handled strictly in order; the Yjs room may still be loading when the first ones arrive.
        let queue: Promise<unknown> = Promise.resolve();
        const conn: CollabConn = {
          userId: user.id, get canEdit() { return member.canEdit; }, key: member.peer.key, lockedPages,
          close: () => ws.close(4001, 'reload'),
          send: (frame) => { if (ws.readyState === WebSocket.OPEN) for (const piece of splitFrame(frame)) ws.send(piece, { binary: true }); },
          notify: (message) => send(ws, message)
        };
        let joined = false;
        const pieces = new FrameAssembler(maxFrame);
        if (collab && coEdit) {
          queue = collab.join(projectId, conn, (info) => { joined = true; send(ws, { type: 'hello', collab: true, gen: info.gen, version: info.version, canEdit, role: roomLocked ? 'view' : acc.role, roomLocked, lockedPages: [...lockedPages] }); })
            .catch((e) => { console.warn('[collab] could not open a live room', projectId, (e as Error).message); send(ws, { type: 'hello', collab: false }); });
        } else send(ws, { type: 'hello', collab: false, role: roomLocked ? 'view' : acc.role, roomLocked, lockedPages: [...lockedPages] });
        if (outdated) send(ws, { type: 'notice', text: 'Iso Draw Studio was updated. Reload the page to keep editing together live.' });
        publish(projectId, project.version);
        relay({ project: projectId, action: 'hello' });
        relay({ project: projectId, action: 'upsert', peer: member.peer });
        let checkedAt = 0;
        const allowed = async () => {
          if (member.revoked || ws.readyState !== WebSocket.OPEN) return false;
          if (Date.now() - checkedAt < 2000) return true;
          if (role && await store.isRoomLocked(projectId)) { member.revoked = true; ws.close(4001, 'reload'); return false; }
          const row = cfg.sessionCheck ? null : await store.getSessionIdentity(sh);
          const why = cfg.sessionCheck ? undefined : sessionDenial(row, 'public', Date.now());
          const result = cfg.sessionCheck ? await cfg.sessionCheck(sh) : { userId: why ? undefined : row?.userId, why };
          if (member.revoked || result.userId !== user.id) { revoke(member, result.why ?? 'revoked'); return false; }
          checkedAt = Date.now(); return true;
        };
        ws.on('message', (raw, isBinary) => {
          if (member.revoked) return;
          if (isBinary) {
            if (!collab || !coEdit) return;
            const frame = pieces.push(new Uint8Array(Buffer.isBuffer(raw) ? raw : Buffer.concat(raw as Buffer[])));
            if (!frame) return; // more pieces to come
            queue = queue.then(async () => { if (joined && await allowed()) collab.receive(projectId, conn, frame); }).catch(() => ws.close(1011, 'session check unavailable'));
            return;
          }
          const text = raw.toString();
          if (text.length > MAX_TEXT_FRAME) return;
          let value: { type?: string; pageId?: unknown; x?: unknown; y?: unknown; selection?: unknown; label?: unknown; id?: unknown };
          try { value = JSON.parse(text); } catch { return; }
          if (value.type === 'barrier') {
            // "has the server seen everything I sent?" — answered after all earlier frames were applied
            const id = typeof value.id === 'number' ? value.id : 0;
            queue = queue.then(async () => { if (!(await allowed())) return; if (joined) await collab?.flush(projectId); send(ws, { type: 'barrier', id }); }).catch(() => undefined);
            return;
          }
          if (value.type === 'activity') {
            // a live editor finished an action ("Moved 3 blocks"): tell the others for the activity feed
            if (!member.canEdit || typeof value.label !== 'string' || !value.label.trim()) return;
            const change: Change = { by: member.peer.name, byId: member.userId, label: value.label.trim().slice(0, 120), at: Date.now() };
            publish(projectId, undefined, change);
            relay({ project: projectId, action: 'version', change });
            return;
          }
          if (value.type !== 'cursor' || typeof value.pageId !== 'string' || value.pageId.length > 128) return;
          member.peer = { ...member.peer, pageId: value.pageId };
          member.peer.selection = Array.isArray(value.selection) ? value.selection.filter((id): id is string => typeof id === 'string' && id.length < 128).slice(0, 20) : [];
          if (typeof value.x === 'number' && typeof value.y === 'number' && Number.isFinite(value.x) && Number.isFinite(value.y)) {
            member.peer.x = value.x; member.peer.y = value.y;
          } else { delete member.peer.x; delete member.peer.y; }
          publish(projectId);
          relay({ project: projectId, action: 'upsert', peer: member.peer });
        });
        ws.on('close', () => {
          room.delete(member); if (!room.size) rooms.delete(projectId); else publish(projectId); relay({ project: projectId, action: 'remove', peer: member.peer });
          if (collab && coEdit) void queue.then(() => collab.leave(projectId, conn));
        });
        ws.on('error', () => undefined);
      });
    })().catch(() => reject());
  });
  const keepAlive = setInterval(() => {
    for (const [project, peers] of remote) {
      for (const [key, entry] of peers) if (Date.now() - entry.seen > 45_000) peers.delete(key);
      if (!peers.size) remote.delete(project);
      publish(project);
    }
    for (const [project, room] of rooms) for (const member of room) {
      if (member.socket.readyState === WebSocket.OPEN) {
        if (cfg.sessionCheck) void cfg.sessionCheck(member.sh).then((r) => { if (r.userId !== member.userId) revoke(member, r.why ?? 'revoked'); }).catch(() => member.socket.close(1011, 'session check unavailable'));
        member.socket.ping();
        relay({ project, action: 'upsert', peer: member.peer });
      }
    }
  }, 20_000);
  keepAlive.unref();
  server.on('close', () => { clearInterval(keepAlive); sockets.close(); });
  return {
    publish: (project: string, version: number, change?: Change) => { publish(project, version, change); relay({ project, action: 'version', version, change }); },
    stats: () => ({ rooms: rooms.size, connections: [...rooms.values()].reduce((sum, room) => sum + room.size, 0) })
  };
}
