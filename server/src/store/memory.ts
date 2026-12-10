import { ROLE_RANK } from './types.js';
import type { AccessFacts, Grant, PageLockRow, ProjectGroupRow, ProjectListRow, ActivityStats, AdminProjectRow, AdminShareRow, AdminUserQuery, AdminUserRow, AiUsageRow, AiUsageSummary, ApiTokenRow, AuditEntry, AuditGroupRow, BlobRow, BackupCounts, BackupDump, BackupReader, BackupSection, DayCount, RestoreWriter, GroupMember, GroupRow, Membership, NotificationRow, OrgAssetMeta, OrgAssetRow, ProjectRow, Session, SessionInfo, SettingsHistoryRow, ShareRow, Store, TableSize, UpdateResult, User, UserCounts, UserDirRow, UserRole, UserStatusFilter, VersionRow, WebhookRow, McpTokenRow, McpSessionRow, McpActionRow, McpActionQuery } from './types.js';

import { matchAccounts } from '../backup.js';

const copy = <T>(v: T): T => (v === null || v === undefined ? v : structuredClone(v));

/** In-memory Store with the same semantics as the PostgreSQL adapter (used by tests and `STORE=memory`). */
const itemsOf = (data: unknown) => { const d = data as { items?: unknown[]; page?: { nodes?: unknown[] } } | null; return Array.isArray(d?.items) ? d!.items.length : Array.isArray(d?.page?.nodes) ? d!.page!.nodes!.length : 0; };

export class MemoryStore implements Store {
  users = new Map<string, User>();
  sessions = new Map<string, Session>();
  projects = new Map<string, ProjectRow>();
  members = new Map<string, Map<string, Grant>>();
  /** `${projectId} ${userId}` → who added them */
  memberBy = new Map<string, string | null>();
  /** v1.24: groups added to projects, per-page edit locks */
  projectGroups = new Map<string, Map<string, { role: Grant; addedBy: string | null; addedAt: number }>>();
  pageLocks = new Map<string, Map<string, PageLockRow>>();
  versions: VersionRow[] = [];
  identities = new Map<string, string>(); // `${provider}:${subject}` -> userId
  shares = new Map<string, ShareRow>();

  async migrate() {}
  async ping() { return true; }
  async close() {}

  async createUser(u: User) {
    if ([...this.users.values()].some((x) => x.email.toLowerCase() === u.email.toLowerCase())) throw Object.assign(new Error('duplicate email'), { code: '23505' });
    this.users.set(u.id, copy(u));
  }
  async getUserByEmail(email: string) { return copy([...this.users.values()].find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null); }
  async getUserById(id: string) { return copy(this.users.get(id) ?? null); }
  async updateUser(id: string, patch: { email: string; name: string; passwordHash: string }) {
    const u = this.users.get(id); if (!u) throw new Error('user not found');
    if ([...this.users.values()].some((x) => x.id !== id && x.email.toLowerCase() === patch.email.toLowerCase())) throw Object.assign(new Error('duplicate email'), { code: '23505' });
    this.users.set(id, { ...u, ...copy(patch) });
  }

  async setUserFlags(id: string, flags: { disabled?: boolean; verifiedAt?: number | null }) {
    const u = this.users.get(id); if (!u) return;
    this.users.set(id, { ...u, ...(flags.disabled !== undefined ? { disabled: flags.disabled } : {}), ...(flags.verifiedAt !== undefined ? { verifiedAt: flags.verifiedAt } : {}) });
  }
  /** what a person stores: their live projects plus the pictures they uploaded first (= the quota) */
  private usageRow(u: User): AdminUserRow {
    const mine = [...this.projects.values()].filter((p) => p.ownerId === u.id && p.deletedAt === null);
    let bytes = mine.reduce((s, p) => s + JSON.stringify(p.data ?? '').length, 0);
    for (const b of this.blobs.values()) if (b.createdBy === u.id) bytes += b.size;
    return { ...copy(u), projects: mine.length, bytes, lastSeenAt: this.userSeen.get(u.id) ?? null };
  }
  async adminListUsers(limit: number) {
    return [...this.users.values()].map((u) => this.usageRow(u)).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
  }
  async adminStats() {
    const users = [...this.users.values()];
    const projects = [...this.projects.values()];
    const projectBytes = projects.reduce((s, p) => s + JSON.stringify(p.data).length, 0);
    const blobBytes = [...this.blobs.values()].reduce((s, b) => s + b.size, 0);
    const versionBytes = this.versions.reduce((s, v) => s + JSON.stringify(v.data ?? '').length, 0);
    return {
      users: users.filter((u) => !u.email.endsWith('@guest.invalid')).length,
      guests: users.filter((u) => u.email.endsWith('@guest.invalid')).length,
      projects: projects.filter((p) => p.deletedAt === null).length,
      trashed: projects.filter((p) => p.deletedAt !== null).length,
      bytes: projectBytes + blobBytes + versionBytes, projectBytes, blobBytes, versionBytes,
      sessions: this.sessions.size
    };
  }
  /* ---------------------------------------------- v1.22 */
  private statusOf(u: User, now: number, inactiveDays: number, staffEmails: Set<string>): Set<UserStatusFilter> {
    const guest = u.email.endsWith('@guest.invalid'), seen = this.userSeen.get(u.id) ?? null, cutoff = now - inactiveDays * 86400e3;
    const out = new Set<UserStatusFilter>(['all']);
    if (u.disabled) out.add('locked'); else if (!guest) out.add('active');
    if (guest) out.add('guests'); else out.add('accounts');
    if (!guest && !u.totpEnabled) out.add('no2fa');
    if (!guest && (seen === null ? u.createdAt < cutoff : seen < cutoff)) out.add('inactive');
    if (!guest && seen === null) out.add('never');
    if ((u.role && u.role !== 'user') || staffEmails.has(u.email.toLowerCase())) out.add('staff');
    if (u.mustChangePassword) out.add('mustChange');
    return out;
  }
  async adminUserPage(o: AdminUserQuery) {
    const q = o.q?.trim().toLowerCase();
    const inGroup = o.groupId ? new Set(this.gm.filter((m) => m.groupId === o.groupId).map((m) => m.userId)) : null;
    const only = o.ids ? new Set(o.ids) : null, staff = new Set((o.staffEmails ?? []).map((e) => e.toLowerCase()));
    const base = [...this.users.values()].filter((u) => (!q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)) && (!inGroup || inGroup.has(u.id)) && (!only || only.has(u.id)));
    const counts = { all: 0, accounts: 0, active: 0, locked: 0, guests: 0, no2fa: 0, inactive: 0, never: 0, staff: 0, mustChange: 0 } as UserCounts;
    const want = o.status ?? 'all';
    const picked: User[] = [];
    for (const u of base) {
      const st = this.statusOf(u, o.now, o.inactiveDays, staff);
      for (const k of st) counts[k as keyof UserCounts]++;
      if (st.has(want)) picked.push(u);
    }
    const rows = picked.map((u) => this.usageRow(u));
    const dir = o.desc === undefined ? (o.sort === 'name' ? 1 : -1) : o.desc ? -1 : 1;
    const key = (r: AdminUserRow): number | string => o.sort === 'name' ? r.name.toLowerCase() : o.sort === 'lastSeen' ? (r.lastSeenAt ?? -1) : o.sort === 'storage' ? r.bytes : o.sort === 'projects' ? r.projects : r.createdAt;
    rows.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || a.id.localeCompare(b.id); });
    return { rows: rows.slice(o.offset, o.offset + o.limit), total: rows.length, counts };
  }
  async adminDirectory(): Promise<UserDirRow[]> {
    return [...this.users.values()].map((u) => ({ id: u.id, email: u.email, name: u.name, role: (u.role ?? 'user') as UserRole, disabled: !!u.disabled, createdAt: u.createdAt, lastSeenAt: this.userSeen.get(u.id) ?? null, totpEnabled: !!u.totpEnabled }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }
  async allMemberships(userIds?: string[]): Promise<Membership[]> {
    const only = userIds && new Set(userIds);
    return this.gm.filter((m) => this.groups.has(m.groupId) && this.users.has(m.userId) && (!only || only.has(m.userId))).map((m) => ({ userId: m.userId, groupId: m.groupId, groupName: this.groups.get(m.groupId)!.name, isManager: m.isManager }));
  }
  async setMustChangePassword(id: string, value: boolean) { const u = this.users.get(id); if (u) this.users.set(id, { ...u, mustChangePassword: value }); }
  async identitiesForUser(userId: string) {
    return [...this.identities].filter(([, uid]) => uid === userId).map(([k]) => { const i = k.indexOf(':'); return { provider: k.slice(0, i), subject: k.slice(i + 1) }; });
  }
  async listAiUsageForUser(userId: string, limit: number) { return this.aiUsage.filter((u) => u.userId === userId).slice(-limit).reverse().map(copy); }
  private tokens = new Map<string, ApiTokenRow>();
  // v1.38 — MCP
  private mcpTokens = new Map<string, McpTokenRow>();
  private mcpSessions = new Map<string, McpSessionRow>();
  private mcpActions: McpActionRow[] = [];
  private mcpSeq = 0;
  async createMcpToken(t: McpTokenRow) { this.mcpTokens.set(t.id, { ...t }); }
  async listMcpTokens(userId: string) { return [...this.mcpTokens.values()].filter((t) => t.userId === userId).sort((a, b) => b.createdAt - a.createdAt).map((t) => ({ ...t })); }
  async getMcpTokenByHash(hash: string) { const t = [...this.mcpTokens.values()].find((x) => x.tokenHash === hash); return t ? { ...t } : null; }
  async revokeMcpToken(id: string, userId: string, at: number) { const t = this.mcpTokens.get(id); if (!t || t.userId !== userId || t.revokedAt) return false; t.revokedAt = at; return true; }
  async touchMcpToken(id: string, at: number) { const t = this.mcpTokens.get(id); if (t) t.lastUsedAt = at; }
  async createMcpSession(s: McpSessionRow) { this.mcpSessions.set(s.id, { ...s, snapshots: { ...s.snapshots } }); }
  async getMcpSession(id: string) { const s = this.mcpSessions.get(id); return s ? { ...s, snapshots: { ...s.snapshots } } : null; }
  async updateMcpSession(id: string, patch: Partial<Pick<McpSessionRow, 'lastSeenAt' | 'endedAt' | 'stopRequested' | 'snapshots'>>) { const s = this.mcpSessions.get(id); if (s) Object.assign(s, structuredClone(patch)); }
  async listMcpSessions(userId: string, limit: number) { return [...this.mcpSessions.values()].filter((s) => s.userId === userId).sort((a, b) => b.startedAt - a.startedAt).slice(0, limit).map((s) => ({ ...s, snapshots: { ...s.snapshots } })); }
  async addMcpAction(a: Omit<McpActionRow, 'seq'>) { const seq = ++this.mcpSeq; this.mcpActions.push(structuredClone({ ...a, seq })); return seq; }
  async updateMcpAction(id: string, patch: Partial<Pick<McpActionRow, 'status' | 'output' | 'error' | 'targets' | 'undo' | 'undone' | 'finishedAt' | 'projectId' | 'pageId'>>) {
    const a = this.mcpActions.find((x) => x.id === id); if (a) Object.assign(a, structuredClone(patch));
  }
  async getMcpAction(id: string) { const a = this.mcpActions.find((x) => x.id === id); return a ? structuredClone(a) : null; }
  async listMcpActions(q: McpActionQuery) {
    const rows = this.mcpActions.filter((a) => (!q.userId || a.userId === q.userId) && (!q.projectId || a.projectId === q.projectId) && (!q.sessionId || a.sessionId === q.sessionId)
      && (q.afterSeq === undefined || a.seq > q.afterSeq) && (q.beforeSeq === undefined || a.seq < q.beforeSeq));
    // after a sequence number: the oldest first (catching up); otherwise the newest ones, in order
    const pick = q.afterSeq !== undefined ? rows.slice(0, q.limit) : rows.slice(-q.limit);
    return pick.map((a) => structuredClone(a));
  }
  async pruneMcpActions(before: number) { const n = this.mcpActions.length; this.mcpActions = this.mcpActions.filter((a) => (a.finishedAt ?? a.startedAt) >= before); return n - this.mcpActions.length; }
  async createApiToken(t: ApiTokenRow) { this.tokens.set(t.id, copy(t)); }
  async listApiTokens() { return [...this.tokens.values()].sort((a, b) => b.createdAt - a.createdAt).map(copy); }
  async getApiTokenByHash(hash: string) { return copy([...this.tokens.values()].find((t) => t.tokenHash === hash) ?? null); }
  async revokeApiToken(id: string, at: number) { const t = this.tokens.get(id); if (!t || t.revokedAt) return false; t.revokedAt = at; return true; }
  async touchApiToken(id: string, at: number, ip: string | null) { const t = this.tokens.get(id); if (t) { t.lastUsedAt = at; t.lastIp = ip; } }
  private hooks = new Map<string, WebhookRow>();
  async listWebhooks() { return [...this.hooks.values()].sort((a, b) => a.createdAt - b.createdAt).map(copy); }
  async saveWebhook(w: WebhookRow) { this.hooks.set(w.id, copy(w)); }
  async deleteWebhook(id: string) { return this.hooks.delete(id); }
  async recordWebhook(id: string, r: { at: number; status: number | null; error: string | null; ok: boolean }) {
    const w = this.hooks.get(id); if (!w) return;
    Object.assign(w, { lastAt: r.at, lastStatus: r.status, lastError: r.error, failures: r.ok ? 0 : w.failures + 1 });
  }
  async dbTableSizes(): Promise<TableSize[]> {
    const size = (v: unknown) => JSON.stringify(v ?? null).length;
    const out: TableSize[] = [
      { name: 'projects', rows: this.projects.size, bytes: [...this.projects.values()].reduce((s, p) => s + size(p.data), 0) },
      { name: 'project_versions', rows: this.versions.length, bytes: this.versions.reduce((s, v) => s + size(v.data), 0) },
      { name: 'blobs', rows: this.blobs.size, bytes: [...this.blobs.values()].reduce((s, b) => s + b.size, 0) },
      { name: 'audit_log', rows: this.audit.length, bytes: this.audit.reduce((s, e) => s + size(e), 0) },
      { name: 'users', rows: this.users.size, bytes: size([...this.users.values()]) },
      { name: 'sessions', rows: this.sessions.size, bytes: size([...this.sessions.values()]) },
    ];
    return out.sort((a, b) => b.bytes - a.bytes);
  }
  async auditGroup(o: { action: string; since: number; by: 'target' | 'ip'; limit: number }): Promise<AuditGroupRow[]> {
    const m = new Map<string, AuditGroupRow>();
    for (const e of this.audit) {
      if (e.action !== o.action || e.at < o.since) continue;
      const k = (o.by === 'ip' ? e.ip : e.target) ?? '';
      if (!k) continue;
      const row = m.get(k) ?? { key: k, n: 0, last: 0 };
      row.n++; row.last = Math.max(row.last, e.at); m.set(k, row);
    }
    return [...m.values()].sort((a, b) => b.n - a.n || b.last - a.last).slice(0, o.limit);
  }
  async getIdentityUser(provider: string, subject: string) { return this.identities.get(provider + ':' + subject) ?? null; }
  async linkIdentity(provider: string, subject: string, userId: string) { this.identities.set(provider + ':' + subject, userId); }
  async listIdentities(provider: string) {
    return [...this.identities].filter(([k]) => k.startsWith(provider + ':')).map(([k, userId]) => ({ subject: k.slice(provider.length + 1), userId }));
  }

  async createSession(s: Session) {
    const at = s.createdAt ?? Date.now();
    this.sessions.set(s.tokenHash, { ...copy(s), createdAt: at });
    this.lastSeen.set(s.tokenHash, at); this.userSeen.set(s.userId, at);
  }
  async getSession(h: string) { return copy(this.sessions.get(h) ?? null); }
  async getSessionIdentity(h: string) {
    const s = this.sessions.get(h); if (!s) return null;
    const u = await this.getUserById(s.userId); return u ? { userId: s.userId, expiresAt: s.expiresAt, email: u.email, disabled: !!u.disabled, groupLocked: await this.isGroupLockedForUser(u.id), mustChangePassword: !!u.mustChangePassword } : null;
  }
  async deleteSession(h: string) { this.sessions.delete(h); }
  async deleteSessionsForUser(userId: string) { const gone: string[] = []; for (const [k, v] of this.sessions) if (v.userId === userId) { this.sessions.delete(k); gone.push(k); } return gone; }
  async purgeExpiredSessions(now: number) { let n = 0; for (const [k, s] of this.sessions) if (s.expiresAt <= now) { this.sessions.delete(k); n++; } return n; }

  private factsFor(p: ProjectRow, userId: string): AccessFacts {
    const mine = new Map(this.gm.filter((m) => m.userId === userId).map((m) => [m.groupId, m.isManager]));
    const groupRoles: Grant[] = [];
    for (const [gid, g] of this.projectGroups.get(p.id) ?? []) if (mine.has(gid)) groupRoles.push(g.role);
    const og = p.groupId && mine.has(p.groupId) ? { manager: mine.get(p.groupId) === true } : null;
    return { memberRole: this.members.get(p.id)?.get(userId) ?? null, groupRoles, ownerGroup: og };
  }
  async listProjects(userId: string, trashed: boolean): Promise<ProjectListRow[]> {
    const out: ProjectListRow[] = [];
    for (const p of this.projects.values()) {
      if ((p.deletedAt !== null) !== trashed) continue;
      const f = this.factsFor(p, userId);
      const reach = p.ownerId === userId || !!f.ownerGroup || !!f.memberRole || f.groupRoles.length > 0;
      if (!reach || (trashed && p.ownerId !== userId && !f.ownerGroup?.manager)) continue;
      out.push({ id: p.id, name: p.name, pages: p.pages, version: p.version, updatedAt: p.updatedAt, ownerId: p.ownerId, ownerName: this.users.get(p.ownerId)?.name ?? '', deletedAt: p.deletedAt,
        groupId: p.groupId ?? null, groupName: p.groupId ? this.groups.get(p.groupId)?.name ?? null : null, groupRole: p.groupRole === 'view' ? 'view' : 'edit', roomLocked: !!p.roomLocked, facts: f });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async accessFacts(pid: string, uid: string): Promise<AccessFacts> {
    const p = this.projects.get(pid);
    return p ? this.factsFor(p, uid) : { memberRole: null, groupRoles: [], ownerGroup: null };
  }
  async listProjectGroups(pid: string): Promise<ProjectGroupRow[]> {
    return [...this.projectGroups.get(pid) ?? []].map(([groupId, g]) => ({ projectId: pid, groupId, role: g.role, addedBy: g.addedBy, addedAt: g.addedAt, name: this.groups.get(groupId)?.name ?? '', members: this.gm.filter((m) => m.groupId === groupId).length }))
      .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  }
  async setProjectGroup(g: ProjectGroupRow) {
    const m = this.projectGroups.get(g.projectId) ?? new Map(); this.projectGroups.set(g.projectId, m);
    const was = m.get(g.groupId);
    m.set(g.groupId, { role: g.role, addedBy: was?.addedBy ?? g.addedBy, addedAt: was?.addedAt ?? g.addedAt });
  }
  async removeProjectGroup(pid: string, gid: string) { this.projectGroups.get(pid)?.delete(gid); }
  async setProjectTeam(pid: string, groupId: string | null, groupRole: 'view' | 'edit', ownerId?: string) {
    const p = this.projects.get(pid); if (!p) return;
    this.projects.set(pid, { ...p, groupId, groupRole, ...(ownerId ? { ownerId } : {}) });
    if (ownerId) this.members.get(pid)?.delete(ownerId);
  }
  async teamProjectsOwnedBy(uid: string) { return [...this.projects.values()].filter((p) => p.ownerId === uid && p.groupId).map((p) => ({ id: p.id, groupId: p.groupId! })); }
  async projectsOfGroup(gid: string) {
    const ids = new Set([...this.projects.values()].filter((p) => p.groupId === gid).map((p) => p.id));
    for (const [pid, m] of this.projectGroups) if (m.has(gid)) ids.add(pid);
    return [...ids];
  }
  async listPageLocks(pid: string) { return [...this.pageLocks.get(pid)?.values() ?? []].map(copy).sort((a, b) => a.pageId.localeCompare(b.pageId)); }
  async setPageLock(l: PageLockRow) { const m = this.pageLocks.get(l.projectId) ?? new Map(); this.pageLocks.set(l.projectId, m); m.set(l.pageId, copy(l)); }
  async deletePageLock(pid: string, pageId: string) { this.pageLocks.get(pid)?.delete(pageId); }
  async getProject(id: string) { return copy(this.projects.get(id) ?? null); }
  async isRoomLocked(id: string) { return !!this.projects.get(id)?.roomLocked; }
  async setRoomLocked(id: string, locked: boolean) { const p = this.projects.get(id); if (!p) return false; p.roomLocked = locked; return true; }
  async listLockedRooms() { return [...this.projects.values()].filter(p => p.roomLocked).map(p => ({ projectId: p.id, name: p.name })).sort((a,b) => a.name.localeCompare(b.name)); }
  async createProject(p: ProjectRow) {
    if (this.projects.has(p.id)) throw Object.assign(new Error('duplicate project'), { code: '23505' });
    this.projects.set(p.id, copy(p));
  }
  async updateProject(id: string, base: number, patch: { name: string; data: unknown; pages: number; updatedBy: string | null; ydoc?: Uint8Array; compactUpTo?: number }, now: number): Promise<UpdateResult> {
    const p = this.projects.get(id);
    if (!p) return { ok: false, currentVersion: 0 };
    if (p.version !== base) return { ok: false, currentVersion: p.version };
    Object.assign(p, { name: patch.name, data: copy(patch.data), pages: patch.pages, updatedBy: patch.updatedBy, version: p.version + 1, updatedAt: now });
    if (patch.ydoc) this.ydocs.set(id, new Uint8Array(patch.ydoc)); else this.ydocs.delete(id);
    if (patch.compactUpTo) this.yupdates = this.yupdates.filter((u) => u.projectId !== id || u.seq > patch.compactUpTo!);
    return { ok: true, version: p.version, updatedAt: now };
  }
  private yupdates: { seq: number; projectId: string; data: Uint8Array }[] = [];
  private yseq = 0;
  /** test hook: how many appended updates a project has */
  pendingYUpdates(id: string) { return this.yupdates.filter((u) => u.projectId === id).length; }
  async appendYUpdate(projectId: string, data: Uint8Array) {
    if (!this.projects.has(projectId)) throw new Error('Project not found');
    const seq = ++this.yseq;
    this.yupdates.push({ seq, projectId, data: new Uint8Array(data) });
    return seq;
  }
  async listYUpdates(projectId: string, afterSeq: number) {
    return this.yupdates.filter((u) => u.projectId === projectId && u.seq > afterSeq).map((u) => ({ seq: u.seq, data: u.data }));
  }
  async projectHead(id: string) {
    const p = this.projects.get(id);
    if (!p) return null;
    let seq = 0;
    for (const u of this.yupdates) if (u.projectId === id && u.seq > seq) seq = u.seq;
    return { version: p.version, seq };
  }
  private blobs = new Map<string, BlobRow>();
  async putBlob(b: BlobRow) { if (this.blobs.has(b.key)) return false; this.blobs.set(b.key, { ...b }); return true; }
  async getBlob(key: string) { const b = this.blobs.get(key); return b ? { ...b } : null; }
  async missingBlobs(keys: string[]) { return keys.filter((k) => !this.blobs.has(k)); }
  private ydocs = new Map<string, Uint8Array>();
  async getYState(id: string) {
    const p = this.projects.get(id);
    return p ? { id, name: p.name, data: copy(p.data), version: p.version, ydoc: this.ydocs.get(id) ?? null, updatedBy: p.updatedBy, deletedAt: p.deletedAt } : null;
  }
  async setYdoc(id: string, version: number, ydoc: Uint8Array) {
    const p = this.projects.get(id);
    if (!p || p.version !== version) return false;
    this.ydocs.set(id, new Uint8Array(ydoc));
    return true;
  }
  async setDeleted(id: string, at: number | null) { const p = this.projects.get(id); if (p) p.deletedAt = at; }
  async purgeProject(id: string) {
    this.projects.delete(id); this.members.delete(id); this.projectGroups.delete(id); this.pageLocks.delete(id); this.ydocs.delete(id); this.yupdates = this.yupdates.filter((u) => u.projectId !== id);
    this.versions = this.versions.filter((v) => v.projectId !== id);
    for (const [k, s] of this.shares) if (s.projectId === id) this.shares.delete(k);
  }
  async purgeTrash(olderThan: number) { let n = 0; for (const p of [...this.projects.values()]) if (p.deletedAt !== null && p.deletedAt < olderThan) { await this.purgeProject(p.id); n++; } return n; }

  async getMemberRole(pid: string, uid: string) { return this.members.get(pid)?.get(uid) ?? null; }
  async addMember(pid: string, uid: string, role: Grant) {
    const m = this.members.get(pid) ?? new Map<string, Grant>(); this.members.set(pid, m);
    const was = m.get(uid);
    if (!was || ROLE_RANK[role] > ROLE_RANK[was]) m.set(uid, role);
  }
  async setMemberRole(pid: string, uid: string, role: Grant, addedBy: string | null) {
    const m = this.members.get(pid) ?? new Map(); this.members.set(pid, m);
    if (!m.has(uid)) this.memberBy.set(pid + ' ' + uid, addedBy);
    m.set(uid, role);
  }
  async removeMember(pid: string, uid: string) { this.members.get(pid)?.delete(uid); this.memberBy.delete(pid + ' ' + uid); }
  async listMembers(pid: string) {
    return [...(this.members.get(pid) ?? new Map<string, Grant>())].map(([userId, role]) => { const u = this.users.get(userId)!; return { userId, role, name: u?.name ?? '', email: u?.email ?? '', addedBy: this.memberBy.get(pid + ' ' + userId) ?? null }; })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createVersion(v: Omit<VersionRow, 'authorName'>) { this.versions.push({ ...copy(v), authorName: null }); }
  async listVersions(pid: string, limit: number, offset = 0) {
    return this.versions.filter((v) => v.projectId === pid).sort((a, b) => b.createdAt - a.createdAt || b.version - a.version).slice(offset, offset + limit)
      .map(({ data: _d, ...v }) => ({ ...v, authorName: v.authorId ? this.users.get(v.authorId)?.name ?? null : null }));
  }
  async getVersion(pid: string, id: string) { const v = this.versions.find((x) => x.projectId === pid && x.id === id); return v ? { ...copy(v), authorName: v.authorId ? this.users.get(v.authorId)?.name ?? null : null } : null; }
  async lastVersionAt(pid: string) { const t = this.versions.filter((v) => v.projectId === pid).map((v) => v.createdAt); return t.length ? Math.max(...t) : null; }
  /** same buckets as PostgreSQL: UTC days for 30 days, then ISO weeks (Monday) */
  async thinVersions(o: { now: number; projectId?: string }) {
    const DAY = 86400e3, recent = o.now - 30 * DAY;
    const seen = new Set<string>(), drop = new Set<string>();
    const cand = this.versions.filter((v) => v.label == null && v.createdAt < o.now - DAY && (!o.projectId || v.projectId === o.projectId))
      .sort((a, b) => b.createdAt - a.createdAt || b.version - a.version || (a.id < b.id ? 1 : -1));
    for (const v of cand) {
      const day = Math.floor(v.createdAt / DAY);
      const bucket = v.createdAt >= recent ? `d${day}` : `w${Math.floor((day + 3) / 7)}`;
      const k = v.projectId + ' ' + bucket;
      if (seen.has(k)) drop.add(v.id); else seen.add(k);
    }
    if (drop.size) this.versions = this.versions.filter((v) => !drop.has(v.id));
    return drop.size;
  }
  async backfillSizes() { return 0; }
  async maintainAudit(now: number, keepDays: number) { return { deleted: keepDays > 0 ? await this.purgeAudit(now - keepDays * 86400e3) : 0, droppedMonths: 0 }; }
  async pruneVersions(pid: string, keep: number) {
    const mine = this.versions.filter((v) => v.projectId === pid).sort((a, b) => b.createdAt - a.createdAt || b.version - a.version);
    const drop = new Set(mine.slice(keep).map((v) => v.id));
    this.versions = this.versions.filter((v) => !drop.has(v.id));
  }

  private settings: unknown | null = null;
  async getSettings() { return this.settings === null ? null : copy(this.settings); }
  async saveSettings(data: unknown) { this.settings = copy(data); }

  private userSettings = new Map<string, unknown>();
  async getUserSettings(userId: string) { const v = this.userSettings.get(userId); return v === undefined ? null : copy(v); }
  async saveUserSettings(userId: string, data: unknown) { this.userSettings.set(userId, copy(data)); }
  async adminUpdateUser(id: string, patch: { name?: string; email?: string; passwordHash?: string }) {
    const u = this.users.get(id); if (!u) return;
    this.users.set(id, { ...u, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.email !== undefined ? { email: patch.email } : {}), ...(patch.passwordHash !== undefined ? { passwordHash: patch.passwordHash } : {}) });
  }
  async deleteUser(id: string) {
    this.users.delete(id); this.userSettings.delete(id); this.prefs.delete(id); this.gm = this.gm.filter((m) => m.userId !== id); this.notes = this.notes.filter((n) => n.userId !== id);
    for (const [k, v] of this.sessions) if (v.userId === id) this.sessions.delete(k);
    for (const [k, v] of this.identities) if (v === id) this.identities.delete(k);
    for (const [pid, p] of this.projects) if (p.ownerId === id) { this.projects.delete(pid); this.members.delete(pid); this.versions = this.versions.filter((x) => x.projectId !== pid); for (const [sid, sh] of this.shares) if (sh.projectId === pid) this.shares.delete(sid); }
    for (const m of this.members.values()) m.delete(id);
    for (const [k, t] of this.tokens) if (t.createdBy === id) this.tokens.delete(k);
  }
  async userUsage(id: string) {
    let projects = 0, bytes = 0;
    for (const p of this.projects.values()) if (p.ownerId === id && p.deletedAt === null) { projects++; bytes += JSON.stringify(p.data ?? '').length; }
    for (const b of this.blobs.values()) if (b.createdBy === id) bytes += b.size;
    return { projects, bytes };
  }

  async purgeIdleGuests(cutoffMs: number) {
    let n = 0;
    const hasSession = new Set([...this.sessions.values()].map((x) => x.userId));
    for (const u of [...this.users.values()])
      if (u.email.endsWith('@guest.invalid') && u.createdAt < cutoffMs && !hasSession.has(u.id)) { await this.deleteUser(u.id); n++; }
    return n;
  }

  /* ----------------------------------------------------------- v1.5 */
  private prefs = new Map<string, unknown>();
  private audit: AuditEntry[] = [];
  private auditSeq = 0;
  private orgAssets = new Map<string, OrgAssetRow>();
  private notes: NotificationRow[] = [];
  async listOrgAssets(): Promise<OrgAssetMeta[]> {
    return [...this.orgAssets.values()].map(({ data, ...meta }) => ({ ...copy(meta), bytes: JSON.stringify(data).length, items: itemsOf(data) }))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }
  async getOrgAsset(id: string) { const a = this.orgAssets.get(id); return a ? copy(a) : null; }
  async saveOrgAsset(a: OrgAssetRow) { this.orgAssets.set(a.id, copy(a)); }
  async deleteOrgAsset(id: string) { this.orgAssets.delete(id); }
  async addNotifications(rows: NotificationRow[]) { this.notes.push(...rows.map(copy)); if (this.notes.length > 50000) this.notes.splice(0, this.notes.length - 50000); }
  async listNotifications(userId: string, limit: number) { return this.notes.filter((n) => n.userId === userId).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit).map(copy); }
  async unreadNotifications(userId: string) { return this.notes.filter((n) => n.userId === userId && n.readAt == null).length; }
  async markNotificationsRead(userId: string, ids: string[] | null, at: number) {
    const set = ids ? new Set(ids) : null;
    for (const n of this.notes) if (n.userId === userId && n.readAt == null && (!set || set.has(n.id))) n.readAt = at;
  }
  private groups = new Map<string, GroupRow>();
  private gm: { groupId: string; userId: string; isManager: boolean }[] = [];
  async setUserRole(id: string, role: UserRole) { const u = this.users.get(id); if (u) this.users.set(id, { ...u, role }); }
  async setTotp(id: string, secret: string | null, enabled: boolean) { const u = this.users.get(id); if (u) this.users.set(id, { ...u, totpSecret: secret, totpEnabled: enabled }); }
  async getUserPrefs(userId: string) { const v = this.prefs.get(userId); return v === undefined ? null : copy(v); }
  async saveUserPrefs(userId: string, data: unknown) { this.prefs.set(userId, copy(data)); }
  async addAudit(e: AuditEntry) { this.audit.push({ ...copy(e), id: ++this.auditSeq }); if (this.audit.length > 20000) this.audit.shift(); }
  async purgeAudit(before: number) { const n = this.audit.length; this.audit = this.audit.filter((e) => e.at >= before); return n - this.audit.length; }
  async listAudit(o: { limit: number; before?: number; action?: string; q?: string; from?: number; to?: number }) {
    const q = o.q?.toLowerCase();
    return this.audit.filter((e) => (!o.before || (e.id ?? 0) < o.before) && (!o.action || e.action.startsWith(o.action)) && (!o.from || e.at >= o.from) && (!o.to || e.at < o.to)
      && (!q || (e.actorEmail ?? '').toLowerCase().includes(q) || (e.target ?? '').toLowerCase().includes(q)))
      .sort((a, b) => (b.id ?? 0) - (a.id ?? 0)).slice(0, o.limit).map(copy);
  }
  async listGroups() {
    return [...this.groups.values()].map((g) => ({ ...copy(g), members: this.gm.filter((m) => m.groupId === g.id).length }))
      .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  }
  async getGroup(id: string) { const g = this.groups.get(id); return g ? copy(g) : null; }
  async saveGroup(g: GroupRow) { const { members: _m, ...rest } = g; void _m; this.groups.set(g.id, copy({ ...rest, locked: this.groups.get(g.id)?.locked ?? rest.locked })); }
  async setGroupLocked(id: string, locked: boolean) { const g = this.groups.get(id); if (!g) return false; g.locked = locked; return true; }
  async isGroupLockedForUser(userId: string) { return this.gm.some(m => m.userId === userId && !!this.groups.get(m.groupId)?.locked); }
  async deleteGroup(id: string) {
    this.groups.delete(id); this.gm = this.gm.filter((m) => m.groupId !== id);
    // like the foreign keys: team projects go back to whoever made them, the group leaves projects it was added to
    for (const [pid, p] of this.projects) if (p.groupId === id) this.projects.set(pid, { ...p, groupId: null });
    for (const m of this.projectGroups.values()) m.delete(id);
  }
  async groupMembers(groupId: string): Promise<GroupMember[]> {
    return this.gm.filter((m) => m.groupId === groupId && this.users.has(m.userId)).map((m) => {
      const u = this.users.get(m.userId)!; return { ...m, name: u.name, email: u.email };
    }).sort((a, b) => Number(b.isManager) - Number(a.isManager) || a.name!.localeCompare(b.name!));
  }
  async setGroupMembers(groupId: string, members: { userId: string; isManager: boolean }[]) {
    this.gm = this.gm.filter((m) => m.groupId !== groupId);
    const seen = new Set<string>();
    for (const m of members) if (!seen.has(m.userId) && this.users.has(m.userId)) { seen.add(m.userId); this.gm.push({ groupId, userId: m.userId, isManager: m.isManager }); }
  }
  async groupsForUser(userId: string) {
    return this.gm.filter((m) => m.userId === userId && this.groups.has(m.groupId))
      .map((m) => ({ group: copy(this.groups.get(m.groupId)!), isManager: m.isManager }));
  }
  /** v1.23: the same reader / writer as PostgreSQL; a copy of the current data is the snapshot */
  async openBackup(): Promise<BackupReader> {
    const members: (BackupDump['members'][number] & { addedBy: string | null })[] = [];
    for (const [projectId, map] of this.members) for (const [userId, role] of map) members.push({ projectId, userId, role, addedBy: this.memberBy.get(projectId + ' ' + userId) ?? null });
    const projectGroups: ProjectGroupRow[] = [];
    for (const [projectId, map] of this.projectGroups) for (const [groupId, g] of map) projectGroups.push({ projectId, groupId, ...g });
    const pageLocks = [...this.pageLocks.values()].flatMap((m) => [...m.values()]);
    const snap: Record<BackupSection, unknown[]> = copy({
      users: [...this.users.values()], groups: [...this.groups.values()], groupMembers: this.gm, projects: [...this.projects.values()], versions: this.versions,
      shares: [...this.shares.values()], members, projectGroups, pageLocks, userSettings: [...this.userSettings].map(([userId, data]) => ({ userId, data })),
      prefs: [...this.prefs].map(([userId, data]) => ({ userId, data })), orgAssets: [...this.orgAssets.values()], blobs: [...this.blobs.values()].map((x) => ({ ...x })),
      apiTokens: [...this.tokens.values()], webhooks: [...this.hooks.values()],
    });
    const counts = Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, v.length])) as BackupCounts;
    return { settings: copy(this.settings), counts, rows: (s: BackupSection) => (async function* () { if (snap[s].length) yield snap[s]; })(), close: async () => undefined };
  }
  /** rows are gathered and applied at commit, so a failed restore changes nothing (like the transaction) */
  async beginRestore(): Promise<RestoreWriter> {
    const d = { users: [], projects: [], versions: [], shares: [], members: [], projectGroups: [], pageLocks: [], settings: null, userSettings: [], prefs: [], groups: [], groupMembers: [], orgAssets: [], blobs: [], apiTokens: [], webhooks: [] } as unknown as BackupDump;
    const renamed = new Map<string, string>();
    const byEmail = async (emails: string[]) => { const want = new Set(emails); return new Map([...this.users.values()].filter((u) => want.has(u.email.toLowerCase())).map((u) => [u.email.toLowerCase(), u.id])); };
    return {
      settings: async (data: unknown) => { d.settings = copy(data); },
      rows: async (s: BackupSection, rows: unknown[]) => { const list = copy(rows) as Record<string, unknown>[]; await matchAccounts(s, list, renamed, byEmail); (d[s] as unknown[]).push(...list); },
      commit: async () => { await this.applyRestore(d); return { renamed: Object.fromEntries(renamed) }; },
      rollback: async () => undefined,
    };
  }
  private async applyRestore(d: BackupDump) {
    for (const u of d.users) this.users.set(u.id, copy(u));
    for (const p of d.projects) { this.projects.set(p.id, copy(p)); this.ydocs.delete(p.id); this.yupdates = this.yupdates.filter((u) => u.projectId !== p.id); }
    for (const b of d.blobs ?? []) if (!this.blobs.has(b.key)) this.blobs.set(b.key, { ...b, createdBy: null });
    for (const v of d.versions) if (!this.versions.some((x) => x.id === v.id)) this.versions.push(copy(v));
    for (const sh of d.shares) if (!this.shares.has(sh.id)) this.shares.set(sh.id, copy(sh));
    for (const m of d.members) { if (!this.members.has(m.projectId)) this.members.set(m.projectId, new Map()); this.members.get(m.projectId)!.set(m.userId, m.role); const by = (m as { addedBy?: string | null }).addedBy; if (by !== undefined) this.memberBy.set(m.projectId + ' ' + m.userId, by); }
    for (const g of d.projectGroups ?? []) await this.setProjectGroup({ ...g, addedAt: g.addedAt || Date.now() });
    for (const l of d.pageLocks ?? []) await this.setPageLock(l);
    if (d.settings) this.settings = copy(d.settings);
    for (const x of d.userSettings) this.userSettings.set(x.userId, copy(x.data));
    for (const x of d.prefs) this.prefs.set(x.userId, copy(x.data));
    for (const g of d.groups) { await this.saveGroup(g); await this.setGroupLocked(g.id, !!g.locked); }
    for (const a of d.orgAssets ?? []) await this.saveOrgAsset(a);
    for (const x of d.apiTokens ?? []) if (!this.tokens.has(x.id)) this.tokens.set(x.id, copy(x));
    for (const x of d.webhooks ?? []) this.hooks.set(x.id, copy(x));
    for (const m of d.groupMembers) { this.gm = this.gm.filter((x) => !(x.groupId === m.groupId && x.userId === m.userId)); this.gm.push(copy(m)); }
    return { users: d.users.length, projects: d.projects.length, versions: d.versions.length };
  }

  async createShare(s: ShareRow) { this.shares.set(s.id, copy(s)); }
  async listShares(pid: string) { return [...this.shares.values()].filter((s) => s.projectId === pid).sort((a, b) => b.createdAt - a.createdAt).map(copy); }
  async getShareByToken(token: string) { return copy([...this.shares.values()].find((s) => s.token === token) ?? null); }
  async deleteShare(pid: string, id: string) { const s = this.shares.get(id); if (!s || s.projectId !== pid) return false; this.shares.delete(id); return true; }

  /* ---------------------------------------------- v1.20 admin operations */
  private lastSeen = new Map<string, number>(); // session token hash → last activity
  private userSeen = new Map<string, number>(); // user id → last activity
  private aiUsage: AiUsageRow[] = [];
  private settingsHistory: SettingsHistoryRow[] = [];
  async touchSession(h: string, now: number) { const sess = this.sessions.get(h); if (!sess) return; this.lastSeen.set(h, now); this.userSeen.set(sess.userId, now); }
  async listSessionsForUser(userId: string): Promise<SessionInfo[]> {
    return [...this.sessions.values()].filter((x) => x.userId === userId).map((x) => ({ tokenHash: x.tokenHash, createdAt: x.createdAt ?? 0, lastSeenAt: this.lastSeen.get(x.tokenHash) ?? null, expiresAt: x.expiresAt, ip: x.ip ?? null, userAgent: x.userAgent ?? null }))
      .sort((a, b) => (b.lastSeenAt ?? b.createdAt) - (a.lastSeenAt ?? a.createdAt));
  }
  private adminRow(p: ProjectRow): AdminProjectRow {
    const o = this.users.get(p.ownerId);
    return { id: p.id, name: p.name, ownerId: p.ownerId, ownerName: o?.name ?? '', ownerEmail: o?.email ?? '', pages: p.pages, version: p.version, createdAt: p.createdAt, updatedAt: p.updatedAt, deletedAt: p.deletedAt,
      bytes: JSON.stringify(p.data ?? '').length, members: this.members.get(p.id)?.size ?? 0, shares: [...this.shares.values()].filter((x) => x.projectId === p.id).length,
      groupId: p.groupId ?? null, groupName: p.groupId ? this.groups.get(p.groupId)?.name ?? null : null, groups: this.projectGroups.get(p.id)?.size ?? 0 };
  }
  async adminListProjects(o: { q?: string; ownerId?: string; trashed?: boolean; sort?: 'updated' | 'size' | 'name'; limit: number; offset: number }) {
    const q = o.q?.toLowerCase();
    let rows = [...this.projects.values()].map((p) => this.adminRow(p)).filter((r) => (!q || r.name.toLowerCase().includes(q) || r.ownerEmail.toLowerCase().includes(q) || r.ownerName.toLowerCase().includes(q) || r.id === o.q)
      && (!o.ownerId || r.ownerId === o.ownerId) && (o.trashed === undefined || (r.deletedAt !== null) === o.trashed));
    rows = rows.sort((a, b) => (o.sort === 'size' ? b.bytes - a.bytes : o.sort === 'name' ? a.name.toLowerCase().localeCompare(b.name.toLowerCase()) : b.updatedAt - a.updatedAt));
    return { rows: rows.slice(o.offset, o.offset + o.limit), total: rows.length };
  }
  async transferProject(id: string, toUserId: string, keepOldAs: Grant | null) {
    const p = this.projects.get(id); if (!p || p.ownerId === toUserId) return;
    const from = p.ownerId;
    this.projects.set(id, { ...p, ownerId: toUserId });
    const m = this.members.get(id) ?? new Map<string, Grant>(); this.members.set(id, m);
    m.delete(toUserId);
    if (keepOldAs) m.set(from, keepOldAs);
  }
  async transferOwnedProjects(fromUserId: string, toUserId: string) {
    const ids: string[] = [];
    for (const [id, p] of this.projects) if (p.ownerId === fromUserId) { this.projects.set(id, { ...p, ownerId: toUserId }); this.members.get(id)?.delete(toUserId); ids.push(id); }
    for (const [k, sh] of this.shares) if (sh.createdBy === fromUserId && ids.includes(sh.projectId)) this.shares.set(k, { ...sh, createdBy: toUserId });
    return ids;
  }
  async adminListShares(o: { q?: string; expired?: boolean; createdBy?: string; limit: number; offset: number; now: number }) {
    const q = o.q?.toLowerCase();
    const rows: AdminShareRow[] = [];
    for (const sh of this.shares.values()) {
      const p = this.projects.get(sh.projectId); if (!p) continue;
      const owner = this.users.get(p.ownerId), c = this.users.get(sh.createdBy);
      const row: AdminShareRow = { ...copy(sh), projectName: p.name, ownerId: p.ownerId, ownerName: owner?.name ?? '', creatorName: c?.name ?? null, creatorEmail: c?.email ?? null, projectDeleted: p.deletedAt !== null };
      const expired = sh.expiresAt !== null && sh.expiresAt <= o.now;
      if (q && !(p.name.toLowerCase().includes(q) || (c?.email ?? '').toLowerCase().includes(q) || (owner?.email ?? '').toLowerCase().includes(q))) continue;
      if (o.createdBy && sh.createdBy !== o.createdBy) continue;
      if (o.expired !== undefined && expired !== o.expired) continue;
      rows.push(row);
    }
    rows.sort((a, b) => b.createdAt - a.createdAt);
    return { rows: rows.slice(o.offset, o.offset + o.limit), total: rows.length };
  }
  async deleteSharesByIds(ids: string[]) { let n = 0; for (const id of ids) if (this.shares.delete(id)) n++; return n; }
  async addAiUsage(u: AiUsageRow) { this.aiUsage.push({ ...copy(u), id: this.aiUsage.length + 1 }); }
  async aiRequestsSince(userId: string, since: number) { return this.aiUsage.filter((u) => u.userId === userId && u.at >= since && u.ok).length; }
  async aiUsageSummary(since: number, limit: number): Promise<AiUsageSummary[]> {
    const by = new Map<string, AiUsageSummary>();
    for (const u of this.aiUsage) {
      if (u.at < since) continue;
      const k = u.userId ?? '', usr = u.userId ? this.users.get(u.userId) : undefined;
      const row = by.get(k) ?? { userId: u.userId, email: usr?.email ?? null, name: usr?.name ?? null, requests: 0, inputTokens: 0, outputTokens: 0 };
      row.requests++; row.inputTokens += u.inputTokens; row.outputTokens += u.outputTokens; by.set(k, row);
    }
    return [...by.values()].sort((a, b) => b.requests - a.requests).slice(0, limit);
  }
  async listAiUsage(limit: number) { return this.aiUsage.slice(-limit).reverse().map((u) => ({ ...copy(u), email: u.userId ? this.users.get(u.userId)?.email ?? null : null })); }
  async addSettingsHistory(h: Omit<SettingsHistoryRow, 'id'>) { this.settingsHistory.push({ ...copy(h), id: (this.settingsHistory.at(-1)?.id ?? 0) + 1 }); if (this.settingsHistory.length > 200) this.settingsHistory.shift(); }
  async listSettingsHistory(limit: number) { return this.settingsHistory.slice(-limit).reverse().map(({ data: _d, ...rest }) => { void _d; return copy(rest); }); }
  async getSettingsHistory(id: number) { const h = this.settingsHistory.find((x) => x.id === id); return h ? copy(h) : null; }
  async activityStats(now: number): Promise<ActivityStats> {
    const day = 86400e3, real = [...this.users.values()].filter((u) => !u.email.endsWith('@guest.invalid'));
    const seen = (since: number) => real.filter((u) => (this.userSeen.get(u.id) ?? 0) >= since).length;
    const perDay = (times: number[]): DayCount[] => { const m = new Map<string, number>(); for (const at of times) if (at >= now - 30 * day) { const d = new Date(at).toISOString().slice(0, 10); m.set(d, (m.get(d) ?? 0) + 1); } return [...m].sort().map(([d, n]) => ({ day: d, n })); };
    // the same numbers as the quota and the Users list: live projects plus the pictures they uploaded
    const owned = new Map<string, { bytes: number; projects: number }>();
    for (const u of this.users.values()) { const r = this.usageRow(u); if (r.projects || r.bytes) owned.set(u.id, { bytes: r.bytes, projects: r.projects }); }
    return {
      activeUsers: { d1: seen(now - day), d7: seen(now - 7 * day), d30: seen(now - 30 * day) },
      signups: perDay(real.map((u) => u.createdAt)), projectsCreated: perDay([...this.projects.values()].map((p) => p.createdAt)),
      topStorage: [...owned].map(([userId, o]) => { const u = this.users.get(userId); return { userId, email: u?.email ?? '', name: u?.name ?? '', ...o }; }).sort((a, b) => b.bytes - a.bytes).slice(0, 10),
    };
  }
  async auditDaily(actionPrefix: string, since: number): Promise<DayCount[]> {
    const m = new Map<string, number>();
    for (const e of this.audit) if (e.action.startsWith(actionPrefix) && e.at >= since) { const d = new Date(e.at).toISOString().slice(0, 10); m.set(d, (m.get(d) ?? 0) + 1); }
    return [...m].sort().map(([day, n]) => ({ day, n }));
  }
}
