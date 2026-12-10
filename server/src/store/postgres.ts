import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { BACKUP_SECTIONS, BATCH, matchAccounts } from '../backup.js';
import { RAW_DATA } from './types.js';
import type { AdminStats, AccessFacts, Grant, PageLockRow, ProjectGroupRow, ProjectListRow, ActivityStats, AdminProjectRow, AdminShareRow, AdminUserQuery, AdminUserRow, AiUsageRow, AiUsageSummary, ApiTokenRow, BlobRow, AuditEntry, AuditGroupRow, BackupCounts, BackupReader, BackupSection, DayCount, RestoreWriter, GroupMember, GroupRow, Membership, NotificationRow, OrgAssetMeta, OrgAssetRow, ProjectRow, Session, SessionInfo, SettingsHistoryRow, ShareRow, Store, TableSize, UpdateResult, User, UserCounts, UserDirRow, UserRole, VersionRow, WebhookRow, McpTokenRow, McpSessionRow, McpActionRow, McpActionQuery } from './types.js';

/** v1.36: "contains" for LIKE — lower case, with % _ and \ taken literally */
const likeContains = (q: string) => '%' + q.trim().toLowerCase().replace(/[\\%_]/g, (m) => '\\' + m) + '%';
/** v1.36: the expressions the admin search indexes are built on (migration 017) — keep them identical */
const USER_SEARCH = (a: string) => `(LOWER(${a}.name) || chr(1) || LOWER(${a}.email::text))`;
const AUDIT_SEARCH = `(LOWER(COALESCE(actor_email, '')) || chr(1) || LOWER(COALESCE(target, '')))`;

const ms = (d: Date | null | undefined) => (d ? new Date(d).getTime() : null);
const ts = (n: number | null | undefined) => (n == null ? null : new Date(n));
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const roleOf = (v: unknown): UserRole => (v === 'admin' || v === 'auditor' || v === 'support' ? v : 'user');
const user = (r: Row): User => ({ id: r.id, email: r.email, name: r.name, passwordHash: r.password_hash, createdAt: ms(r.created_at)!, disabled: r.disabled === true, verifiedAt: ms(r.verified_at) ?? null, role: roleOf(r.role), totpSecret: r.totp_secret ?? null, totpEnabled: r.totp_enabled === true, ...(r.must_change_password === true ? { mustChangePassword: true } : {}) });
const mcpToken = (r: Row): McpTokenRow => ({ id: r.id, userId: r.user_id, name: r.name, tokenHash: r.token_hash, prefix: r.prefix, createdAt: ms(r.created_at)!, lastUsedAt: ms(r.last_used_at), revokedAt: ms(r.revoked_at) });
const mcpSession = (r: Row): McpSessionRow => ({ id: r.id, userId: r.user_id, tokenId: r.token_id ?? null, client: r.client, startedAt: ms(r.started_at)!, lastSeenAt: ms(r.last_seen_at)!,
  endedAt: ms(r.ended_at), stopRequested: !!r.stop_requested, snapshots: r.snapshots ?? {} });
const mcpAction = (r: Row): McpActionRow => ({ seq: Number(r.seq), id: r.id, sessionId: r.session_id, userId: r.user_id, projectId: r.project_id ?? null, pageId: r.page_id ?? null,
  tool: r.tool, kind: r.kind, status: r.status, input: r.input ?? null, output: r.output ?? null, error: r.error ?? null, targets: r.targets ?? [], undo: r.undo ?? null,
  undone: !!r.undone, retryOf: r.retry_of ?? null, startedAt: ms(r.started_at)!, finishedAt: ms(r.finished_at) });
const token = (r: Row): ApiTokenRow => ({ id: r.id, name: r.name, tokenHash: r.token_hash, prefix: r.prefix, scope: r.scope, createdBy: r.created_by ?? null, createdAt: ms(r.created_at)!, expiresAt: ms(r.expires_at), lastUsedAt: ms(r.last_used_at), lastIp: r.last_ip ?? null, revokedAt: ms(r.revoked_at) });
const hook = (r: Row): WebhookRow => ({ id: r.id, name: r.name, url: r.url, secret: r.secret, events: Array.isArray(r.events) ? r.events : [], enabled: r.enabled === true, createdBy: r.created_by ?? null, createdAt: ms(r.created_at)!,
  lastAt: ms(r.last_at), lastStatus: r.last_status ?? null, lastError: r.last_error ?? null, failures: Number(r.failures ?? 0) });
/** a person's storage = their live projects + the pictures they uploaded first (what the quota counts) */
/** v1.23: the stored size (migration 013), or the old way for a row the background fill has not reached */
const SIZE = 'COALESCE(data_bytes, octet_length(data::text))';
const USAGE_JOIN = `LEFT JOIN (SELECT owner_id, COUNT(*)::int AS n, SUM(${SIZE})::bigint AS bytes FROM projects WHERE deleted_at IS NULL GROUP BY owner_id) p ON p.owner_id = u.id
  LEFT JOIN (SELECT created_by, SUM(size)::bigint AS bytes FROM blobs WHERE created_by IS NOT NULL GROUP BY created_by) b ON b.created_by = u.id`;
const project = (r: Row): ProjectRow => ({ id: r.id, ownerId: r.owner_id, name: r.name, data: r.data, pages: r.pages, version: r.version, createdAt: ms(r.created_at)!, updatedAt: ms(r.updated_at)!, updatedBy: r.updated_by, deletedAt: ms(r.deleted_at),
  roomLocked: r.room_locked === true, groupId: r.group_id ?? null, groupRole: r.group_role === 'view' ? 'view' : 'edit' });
const grants = (v: unknown): Grant[] => (Array.isArray(v) ? v : []).filter((x): x is Grant => x === 'view' || x === 'edit' || x === 'manage');
const facts = (r: Row): AccessFacts => ({ memberRole: (r.member_role as Grant | null) ?? null, groupRoles: grants(r.group_roles), ownerGroup: r.owner_group_manager === null || r.owner_group_manager === undefined ? null : { manager: r.owner_group_manager === true } });
const lockRow = (r: Row): PageLockRow => ({ projectId: r.project_id, pageId: r.page_id, userIds: Array.isArray(r.user_ids) ? r.user_ids : [], groupIds: Array.isArray(r.group_ids) ? r.group_ids : [], updatedBy: r.updated_by ?? null, updatedAt: ms(r.updated_at) ?? 0 });
const orgAsset = (r: Row): OrgAssetRow => ({ id: r.id, kind: r.kind, name: r.name, description: r.description ?? '', data: r.data, groupIds: Array.isArray(r.group_ids) ? r.group_ids : [], createdBy: r.created_by, createdAt: ms(r.created_at)!, updatedAt: ms(r.updated_at)! });
const note = (r: Row): NotificationRow => ({ id: r.id, userId: r.user_id, kind: r.kind, data: r.data, createdAt: ms(r.created_at)!, readAt: ms(r.read_at) });
const group = (r: Row): GroupRow => ({ id: r.id, name: r.name, data: r.data ?? {}, locked: r.locked === true, createdAt: ms(r.created_at)!, ...(r.members != null ? { members: Number(r.members) } : {}) });
const audit = (r: Row): AuditEntry => ({ id: Number(r.id), at: ms(r.at)!, actorId: r.actor_id, actorEmail: r.actor_email, action: r.action, target: r.target, detail: r.detail ?? undefined, ip: r.ip });
const share = (r: Row): ShareRow => ({ id: r.id, projectId: r.project_id, token: r.token, role: r.role, createdBy: r.created_by, expiresAt: ms(r.expires_at), createdAt: ms(r.created_at)! });

/** v1.23 backups: what each section reads (backup) and how it is written back (restore) */
const BACKUP_SQL: Record<BackupSection, { table: string; sql: string; map: (r: Row) => unknown }> = {
  users: { table: 'users', sql: 'SELECT * FROM users', map: user },
  groups: { table: 'user_groups', sql: 'SELECT id, name, data, created_at, locked FROM user_groups', map: group },
  groupMembers: { table: 'user_group_members', sql: 'SELECT group_id, user_id, is_manager FROM user_group_members', map: (x) => ({ groupId: x.group_id, userId: x.user_id, isManager: x.is_manager === true }) },
  projects: { table: 'projects', sql: 'SELECT id, owner_id, name, data::text AS data_json, pages, version, created_at, updated_at, updated_by, deleted_at, group_id, group_role, room_locked FROM projects',
    map: (r) => ({ ...project({ ...r, data: undefined }), [RAW_DATA]: r.data_json as string }) },
  versions: { table: 'project_versions', sql: 'SELECT id, project_id, version, label, data::text AS data_json, author_id, created_at FROM project_versions',
    map: (v) => ({ id: v.id, projectId: v.project_id, version: v.version, label: v.label, authorId: v.author_id, authorName: null, createdAt: ms(v.created_at)!, [RAW_DATA]: v.data_json as string }) },
  shares: { table: 'share_links', sql: 'SELECT * FROM share_links', map: share },
  members: { table: 'project_members', sql: 'SELECT project_id, user_id, role, added_by FROM project_members', map: (m) => ({ projectId: m.project_id, userId: m.user_id, role: m.role, addedBy: m.added_by ?? null }) },
  projectGroups: { table: 'project_groups', sql: 'SELECT project_id, group_id, role, added_by, added_at FROM project_groups',
    map: (g) => ({ projectId: g.project_id, groupId: g.group_id, role: g.role, addedBy: g.added_by ?? null, addedAt: ms(g.added_at) ?? 0 }) },
  pageLocks: { table: 'project_page_locks', sql: 'SELECT * FROM project_page_locks', map: lockRow },
  userSettings: { table: 'user_settings', sql: 'SELECT user_id, data FROM user_settings', map: (x) => ({ userId: x.user_id, data: x.data }) },
  prefs: { table: 'user_prefs', sql: 'SELECT user_id, data FROM user_prefs', map: (x) => ({ userId: x.user_id, data: x.data }) },
  orgAssets: { table: 'org_assets', sql: 'SELECT * FROM org_assets', map: orgAsset },
  blobs: { table: 'blobs', sql: 'SELECT key, mime, size, data, created_by, created_at FROM blobs', map: (x) => ({ key: x.key, mime: x.mime, size: x.size, data: x.data, createdBy: x.created_by ?? null, createdAt: ms(x.created_at) ?? 0 }) },
  apiTokens: { table: 'api_tokens', sql: 'SELECT * FROM api_tokens', map: token },
  webhooks: { table: 'webhooks', sql: 'SELECT * FROM webhooks', map: hook },
};
type Col = [name: string, cast: string];
const T = 'text', TS = 'timestamptz', B = 'boolean', J = 'jsonb', I = 'int';
const jsonText = (v: unknown) => JSON.stringify(v ?? null);
const RESTORE_SQL: Record<BackupSection, { table: string; cols: Col[]; conflict: string; key: (r: Row) => string; values: (r: Row) => unknown[]; before?: (c: pg.PoolClient, rows: Row[]) => Promise<void> }> = {
  users: { table: 'users', key: (u) => u.id,
    cols: [['id', T], ['email', T], ['name', T], ['password_hash', T], ['created_at', TS], ['disabled', B], ['verified_at', TS], ['role', T], ['totp_secret', T], ['totp_enabled', B], ['must_change_password', B]],
    values: (u) => [u.id, u.email, u.name, u.passwordHash ?? '', ts(u.createdAt), !!u.disabled, ts(u.verifiedAt ?? null), u.role ?? 'user', u.totpSecret ?? null, !!u.totpEnabled, !!u.mustChangePassword],
    conflict: `ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, disabled = EXCLUDED.disabled, verified_at = EXCLUDED.verified_at,
      role = EXCLUDED.role, totp_secret = EXCLUDED.totp_secret, totp_enabled = EXCLUDED.totp_enabled, must_change_password = EXCLUDED.must_change_password` },
  groups: { table: 'user_groups', key: (g) => g.id, cols: [['id', T], ['name', T], ['data', J], ['created_at', TS], ['locked', B]],
    values: (g) => [g.id, g.name, jsonText(g.data ?? {}), ts(g.createdAt), !!g.locked], conflict: 'ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, data = EXCLUDED.data, locked = EXCLUDED.locked' },
  groupMembers: { table: 'user_group_members', key: (m) => m.groupId + ' ' + m.userId, cols: [['group_id', T], ['user_id', T], ['is_manager', B]],
    values: (m) => [m.groupId, m.userId, !!m.isManager], conflict: 'ON CONFLICT (group_id, user_id) DO UPDATE SET is_manager = EXCLUDED.is_manager' },
  projects: { table: 'projects', key: (p) => p.id,
    cols: [['id', T], ['owner_id', T], ['name', T], ['data', J], ['pages', I], ['version', I], ['created_at', TS], ['updated_at', TS], ['updated_by', T], ['deleted_at', TS], ['group_id', T], ['group_role', T], ['room_locked', B]],
    values: (p) => [p.id, p.ownerId, p.name, jsonText(p.data), p.pages ?? 1, p.version ?? 1, ts(p.createdAt), ts(p.updatedAt), p.updatedBy ?? null, ts(p.deletedAt ?? null), p.groupId ?? null, p.groupRole === 'view' ? 'view' : 'edit', !!p.roomLocked],
    // a restored project starts from its JSON: forget the live state and appended updates of the old one
    before: async (c, rows) => { await c.query('DELETE FROM project_updates WHERE project_id = ANY($1::text[])', [rows.map((p) => p.id)]); },
    conflict: `ON CONFLICT (id) DO UPDATE SET owner_id = EXCLUDED.owner_id, name = EXCLUDED.name, data = EXCLUDED.data, pages = EXCLUDED.pages, version = EXCLUDED.version,
      updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by, deleted_at = EXCLUDED.deleted_at, ydoc = NULL, group_id = EXCLUDED.group_id, group_role = EXCLUDED.group_role, room_locked = EXCLUDED.room_locked` },
  versions: { table: 'project_versions', key: (v) => v.id, cols: [['id', T], ['project_id', T], ['version', I], ['label', T], ['data', J], ['author_id', T], ['created_at', TS]],
    values: (v) => [v.id, v.projectId, v.version, v.label ?? null, jsonText(v.data), v.authorId ?? null, ts(v.createdAt)], conflict: 'ON CONFLICT (id) DO NOTHING' },
  shares: { table: 'share_links', key: (s) => s.id, cols: [['id', T], ['project_id', T], ['token', T], ['role', T], ['created_by', T], ['expires_at', TS], ['created_at', TS]],
    values: (s) => [s.id, s.projectId, s.token, s.role, s.createdBy ?? null, ts(s.expiresAt ?? null), ts(s.createdAt)], conflict: 'ON CONFLICT DO NOTHING' },
  members: { table: 'project_members', key: (m) => m.projectId + ' ' + m.userId, cols: [['project_id', T], ['user_id', T], ['role', T], ['added_by', T]],
    values: (m) => [m.projectId, m.userId, m.role, m.addedBy ?? null], conflict: 'ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role' },
  projectGroups: { table: 'project_groups', key: (g) => g.projectId + ' ' + g.groupId, cols: [['project_id', T], ['group_id', T], ['role', T], ['added_by', T], ['added_at', TS]],
    values: (g) => [g.projectId, g.groupId, g.role, g.addedBy ?? null, ts(g.addedAt || Date.now())], conflict: 'ON CONFLICT (project_id, group_id) DO UPDATE SET role = EXCLUDED.role' },
  pageLocks: { table: 'project_page_locks', key: (l) => l.projectId + ' ' + l.pageId, cols: [['project_id', T], ['page_id', T], ['user_ids', J], ['group_ids', J], ['updated_by', T], ['updated_at', TS]],
    values: (l) => [l.projectId, l.pageId, jsonText(Array.isArray(l.userIds) ? l.userIds : []), jsonText(Array.isArray(l.groupIds) ? l.groupIds : []), l.updatedBy ?? null, ts(l.updatedAt || Date.now())],
    conflict: 'ON CONFLICT (project_id, page_id) DO UPDATE SET user_ids = EXCLUDED.user_ids, group_ids = EXCLUDED.group_ids, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at' },
  userSettings: { table: 'user_settings', key: (x) => x.userId, cols: [['user_id', T], ['data', J]],
    values: (x) => [x.userId, jsonText(x.data)], conflict: 'ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data' },
  prefs: { table: 'user_prefs', key: (x) => x.userId, cols: [['user_id', T], ['data', J]],
    values: (x) => [x.userId, jsonText(x.data)], conflict: 'ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data' },
  orgAssets: { table: 'org_assets', key: (a) => a.id,
    cols: [['id', T], ['kind', T], ['name', T], ['description', T], ['data', J], ['group_ids', J], ['created_by', T], ['created_at', TS], ['updated_at', TS]],
    values: (a) => [a.id, a.kind, a.name, a.description ?? '', jsonText(a.data), jsonText(Array.isArray(a.groupIds) ? a.groupIds : []), a.createdBy ?? null, ts(a.createdAt), ts(a.updatedAt)],
    conflict: 'ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, data = EXCLUDED.data, group_ids = EXCLUDED.group_ids, updated_at = EXCLUDED.updated_at' },
  // pictures are shared by key; who uploaded one first is not restored (it would count against them)
  blobs: { table: 'blobs', key: (b) => b.key, cols: [['key', T], ['mime', T], ['size', I], ['data', T], ['created_by', T], ['created_at', TS]],
    values: (b) => [b.key, b.mime, b.size, b.data, null, ts(b.createdAt || Date.now())], conflict: 'ON CONFLICT (key) DO NOTHING' },
  apiTokens: { table: 'api_tokens', key: (t) => t.id,
    cols: [['id', T], ['name', T], ['token_hash', T], ['prefix', T], ['scope', T], ['created_by', T], ['created_at', TS], ['expires_at', TS], ['last_used_at', TS], ['last_ip', T], ['revoked_at', TS]],
    values: (t) => [t.id, t.name, t.tokenHash, t.prefix, t.scope, t.createdBy ?? null, ts(t.createdAt), ts(t.expiresAt ?? null), ts(t.lastUsedAt ?? null), t.lastIp ?? null, ts(t.revokedAt ?? null)],
    conflict: 'ON CONFLICT DO NOTHING' },
  webhooks: { table: 'webhooks', key: (w) => w.id,
    cols: [['id', T], ['name', T], ['url', T], ['secret', T], ['events', J], ['enabled', B], ['created_by', T], ['created_at', TS], ['failures', I]],
    values: (w) => [w.id, w.name, w.url, w.secret, jsonText(Array.isArray(w.events) ? w.events : []), !!w.enabled, w.createdBy ?? null, ts(w.createdAt), 0],
    conflict: 'ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url, secret = EXCLUDED.secret, events = EXCLUDED.events, enabled = EXCLUDED.enabled' },
};

/** PostgreSQL adapter. All queries are parameterised; project writes are compare-and-set on `version`. */
export class PostgresStore implements Store {
  readonly pool: pg.Pool;
  constructor(connectionString: string, max = 10) {
    this.pool = new pg.Pool({ connectionString, max, idleTimeoutMillis: 30_000 });
    this.pool.on('error', (e) => console.error('[pg] idle client error', e.message));
  }
  private q(text: string, values: unknown[] = []) { return this.pool.query(text, values); }

  async migrate() {
    const dir = process.env.MIGRATIONS_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const c = await this.pool.connect();
    try {
      await c.query('SELECT pg_advisory_lock(424242)'); // one migrator at a time
      await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
      const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map((r: Row) => r.name));
      for (const f of files) {
        if (done.has(f)) continue;
        const sql = await readFile(join(dir, f), 'utf8');
        await c.query('BEGIN');
        try { await c.query(sql); await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]); await c.query('COMMIT'); console.log('[pg] applied', f); }
        catch (e) { await c.query('ROLLBACK'); throw e; }
      }
    } finally { await c.query('SELECT pg_advisory_unlock(424242)').catch(() => undefined); c.release(); }
  }
  async ping() { try { await this.q('SELECT 1'); return true; } catch { return false; } }
  async close() { await this.pool.end(); }

  async createUser(u: User) { await this.q('INSERT INTO users(id, email, name, password_hash, created_at) VALUES ($1,$2,$3,$4,$5)', [u.id, u.email, u.name, u.passwordHash, ts(u.createdAt)]); }
  async getUserByEmail(email: string) { const r = await this.q('SELECT * FROM users WHERE email = $1', [email]); return r.rows[0] ? user(r.rows[0]) : null; }
  async getUserById(id: string) { const r = await this.q('SELECT * FROM users WHERE id = $1', [id]); return r.rows[0] ? user(r.rows[0]) : null; }
  async updateUser(id: string, patch: { email: string; name: string; passwordHash: string }) { await this.q('UPDATE users SET email = $2, name = $3, password_hash = $4 WHERE id = $1', [id, patch.email, patch.name, patch.passwordHash]); }

  async setUserFlags(id: string, flags: { disabled?: boolean; verifiedAt?: number | null }) {
    if (flags.disabled !== undefined) await this.q('UPDATE users SET disabled = $2 WHERE id = $1', [id, flags.disabled]);
    if (flags.verifiedAt !== undefined) await this.q('UPDATE users SET verified_at = $2 WHERE id = $1', [id, flags.verifiedAt === null ? null : ts(flags.verifiedAt)]);
  }
  async adminListUsers(limit: number) {
    const r = await this.q(
      `SELECT u.*, COALESCE(p.n, 0) AS projects, COALESCE(p.bytes, 0) + COALESCE(b.bytes, 0) AS bytes
       FROM users u ${USAGE_JOIN}
       ORDER BY u.created_at DESC LIMIT $1`, [limit]);
    return r.rows.map((row) => ({ ...user(row), projects: Number(row.projects), bytes: Number(row.bytes), lastSeenAt: ms(row.last_seen_at) }));
  }
  /** The overview asks every few seconds while it is open; one answer is shared for 2 s (10 s in 1.34,
   *  when the totals still scanned whole tables — v1.36 keeps them as they change, see adminStatsNow). */
  private statsMemo: { at: number; value: Promise<AdminStats> } | null = null;
  async adminStats(): Promise<AdminStats> {
    const now = Date.now();
    if (this.statsMemo && now - this.statsMemo.at < 2_000) return this.statsMemo.value;
    const value = this.adminStatsNow();
    this.statsMemo = { at: now, value };
    value.catch(() => { if (this.statsMemo?.value === value) this.statsMemo = null; });
    return value;
  }
  /** v1.36: the totals are kept by triggers as (key, delta) rows (migration 018), so reading them is a
   *  sum over a small table. Now and then the rows are folded into one per key; every 6 hours they are
   *  checked against a full count and set right if anything drifted (both in one REPEATABLE READ
   *  transaction: rows appended meanwhile by other saves are not in its snapshot and are kept). */
  private lastRecount = 0;
  private async adminStatsNow(): Promise<AdminStats> {
    const r = await this.q('SELECT key, SUM(delta)::bigint AS v, COUNT(*)::int AS n FROM admin_totals GROUP BY key');
    const rows = r.rows as { key: string; v: string; n: number }[];
    const recount = Date.now() - this.lastRecount > 6 * 3600e3;
    if (recount || rows.reduce((a, x) => a + x.n, 0) > 500) await this.foldAdminTotals(recount);
    const v = recount ? Object.fromEntries((await this.q('SELECT key, SUM(delta)::bigint AS v FROM admin_totals GROUP BY key')).rows.map((x: Row) => [x.key, Number(x.v)]))
      : Object.fromEntries(rows.map((x) => [x.key, Number(x.v)]));
    const n = (k: string) => Number(v[k] ?? 0);
    const projectBytes = n('project_bytes'), blobBytes = n('blob_bytes'), versionBytes = n('version_bytes');
    return { users: n('users'), guests: n('guests'), projects: n('projects'), trashed: n('trashed'),
      bytes: projectBytes + blobBytes + versionBytes, projectBytes, blobBytes, versionBytes, sessions: n('sessions') };
  }
  /** One row per key again — from the rows themselves, or (recount) from a full count of the tables. */
  private async foldAdminTotals(recount: boolean) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const totals = recount ? (await c.query(`SELECT * FROM (VALUES
          ('users', (SELECT COUNT(*) FROM users WHERE email NOT LIKE '%@guest.invalid')),
          ('guests', (SELECT COUNT(*) FROM users WHERE email LIKE '%@guest.invalid')),
          ('projects', (SELECT COUNT(*) FROM projects WHERE deleted_at IS NULL)),
          ('trashed', (SELECT COUNT(*) FROM projects WHERE deleted_at IS NOT NULL)),
          ('project_bytes', (SELECT COALESCE(SUM(${SIZE}), 0) FROM projects)),
          ('version_bytes', (SELECT COALESCE(SUM(${SIZE}), 0) FROM project_versions)),
          ('blob_bytes', (SELECT COALESCE(SUM(size), 0) FROM blobs)),
          ('sessions', (SELECT COUNT(*) FROM sessions))) AS v(key, delta)`)).rows
        : (await c.query('SELECT key, SUM(delta)::bigint AS delta FROM admin_totals GROUP BY key')).rows;
      await c.query('DELETE FROM admin_totals');
      for (const t of totals) await c.query('INSERT INTO admin_totals (key, delta) VALUES ($1, $2)', [t.key, t.delta]);
      await c.query('COMMIT');
      if (recount) this.lastRecount = Date.now();
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      // a serialization conflict with another fold is harmless: the rows are summed either way
      if ((e as { code?: string }).code !== '40001') throw e;
    } finally { c.release(); }
  }
  /* ---------------------------------------------- v1.22 */
  async adminUserPage(o: AdminUserQuery) {
    const where: string[] = [], vals: unknown[] = [];
    const q = o.q?.trim().toLowerCase();
    if (q) { vals.push(likeContains(q)); where.push(`${USER_SEARCH('u')} LIKE $${vals.length}`); }
    if (o.groupId) { vals.push(o.groupId); where.push(`u.id IN (SELECT user_id FROM user_group_members WHERE group_id = $${vals.length})`); }
    if (o.ids) { vals.push(o.ids); where.push(`u.id = ANY($${vals.length}::text[])`); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    // the inactivity cut-off and the ADMIN_EMAILS list are parameters only where a condition uses them
    // (PostgreSQL refuses parameters a statement never mentions)
    const cutoff = new Date(o.now - o.inactiveDays * 86400e3), staffList = (o.staffEmails ?? []).map((e) => e.toLowerCase());
    const conds = (cut: string, staff: string): Record<string, string> => {
      // v1.37: compared as text — email is citext, whose LIKE lower-cases both sides on every row
      // (guest addresses are written in lower case); the counts went from 118 to 38 ms on 50,000 people
      const guest = `u.email::text LIKE '%@guest.invalid'`;
      return {
        all: 'TRUE', accounts: `NOT (${guest})`, active: `NOT u.disabled AND NOT (${guest})`, locked: 'u.disabled', guests: guest,
        no2fa: `NOT (${guest}) AND NOT u.totp_enabled`,
        inactive: `NOT (${guest}) AND COALESCE(u.last_seen_at, u.created_at) < ${cut}`,
        never: `NOT (${guest}) AND u.last_seen_at IS NULL`,
        staff: `(u.role <> 'user' OR LOWER(u.email) = ANY(${staff}))`, mustChange: 'u.must_change_password',
      };
    };
    const cv = [...vals, cutoff, staffList];
    const cond = conds(`$${cv.length - 1}::timestamptz`, `$${cv.length}::text[]`);
    const c = (await this.q(`SELECT ${Object.entries(cond).map(([k, x]) => `COUNT(*) FILTER (WHERE ${x})::int AS "${k}"`).join(', ')} FROM users u ${w}`, cv)).rows[0];
    const counts = Object.fromEntries(Object.keys(cond).map((k) => [k, Number(c[k])])) as UserCounts;
    const status = o.status ?? 'all';
    if (status === 'inactive') vals.push(cutoff); else if (status === 'staff') vals.push(staffList);
    const st = conds(`$${vals.length}::timestamptz`, `$${vals.length}::text[]`)[status] ?? 'TRUE';
    const pageWhere = `${w ? w + ' AND' : 'WHERE'} ${st}`;
    const dir = (dflt: 'ASC' | 'DESC') => (o.desc === undefined ? dflt : o.desc ? 'DESC' : 'ASC');
    const total = counts[(o.status ?? 'all') as keyof UserCounts] ?? 0;
    const heavy = o.sort === 'storage' || o.sort === 'projects';
    vals.push(o.limit, o.offset);
    const lim = `LIMIT $${vals.length - 1} OFFSET $${vals.length}`;
    let rows: Row[];
    if (heavy) {
      // sorting by usage needs the sums of everyone: the explicit choice of the person sorting
      const order = o.sort === 'storage' ? `(COALESCE(p.bytes, 0) + COALESCE(b.bytes, 0)) ${dir('DESC')}` : `COALESCE(p.n, 0) ${dir('DESC')}`;
      rows = (await this.q(`SELECT u.*, COALESCE(p.n, 0) AS projects, COALESCE(p.bytes, 0) + COALESCE(b.bytes, 0) AS bytes FROM users u ${USAGE_JOIN} ${pageWhere} ORDER BY ${order}, u.id ${lim}`, vals)).rows;
    } else {
      const order = o.sort === 'name' ? `LOWER(u.name) ${dir('ASC')}` : o.sort === 'lastSeen' ? `u.last_seen_at ${dir('DESC')} NULLS LAST` : `u.created_at ${dir('DESC')}`;
      rows = (await this.q(`SELECT u.* FROM users u ${pageWhere} ORDER BY ${order}, u.id ${lim}`, vals)).rows;
      // usage only for the people on this page
      const ids = rows.map((x) => String(x.id));
      if (ids.length) {
        const use = new Map<string, { n: number; bytes: number }>();
        for (const x of (await this.q(`SELECT owner_id, COUNT(*)::int AS n, SUM(${SIZE})::bigint AS bytes FROM projects WHERE deleted_at IS NULL AND owner_id = ANY($1::text[]) GROUP BY owner_id`, [ids])).rows)
          use.set(x.owner_id, { n: Number(x.n), bytes: Number(x.bytes) });
        for (const x of (await this.q(`SELECT created_by, SUM(size)::bigint AS bytes FROM blobs WHERE created_by = ANY($1::text[]) GROUP BY created_by`, [ids])).rows) {
          const u = use.get(x.created_by) ?? { n: 0, bytes: 0 }; u.bytes += Number(x.bytes); use.set(x.created_by, u);
        }
        rows = rows.map((x) => ({ ...x, projects: use.get(x.id)?.n ?? 0, bytes: use.get(x.id)?.bytes ?? 0 }));
      }
    }
    return { rows: rows.map((x): AdminUserRow => ({ ...user(x), projects: Number(x.projects ?? 0), bytes: Number(x.bytes ?? 0), lastSeenAt: ms(x.last_seen_at) })), total, counts };
  }
  async adminDirectory(): Promise<UserDirRow[]> {
    const r = await this.q('SELECT id, email, name, role, disabled, created_at, last_seen_at, totp_enabled FROM users ORDER BY LOWER(name), id');
    return r.rows.map((x: Row) => ({ id: x.id, email: x.email, name: x.name, role: roleOf(x.role), disabled: x.disabled === true, createdAt: ms(x.created_at)!, lastSeenAt: ms(x.last_seen_at), totpEnabled: x.totp_enabled === true }));
  }
  async allMemberships(userIds?: string[]): Promise<Membership[]> {
    const r = userIds
      ? await this.q('SELECT m.user_id, m.group_id, g.name, m.is_manager FROM user_group_members m JOIN user_groups g ON g.id = m.group_id WHERE m.user_id = ANY($1::text[]) ORDER BY LOWER(g.name)', [userIds])
      : await this.q('SELECT m.user_id, m.group_id, g.name, m.is_manager FROM user_group_members m JOIN user_groups g ON g.id = m.group_id ORDER BY LOWER(g.name)');
    return r.rows.map((x: Row) => ({ userId: x.user_id, groupId: x.group_id, groupName: x.name, isManager: x.is_manager === true }));
  }
  async setMustChangePassword(id: string, value: boolean) { await this.q('UPDATE users SET must_change_password = $2 WHERE id = $1', [id, value]); }
  async identitiesForUser(userId: string) {
    return (await this.q('SELECT provider, subject FROM oauth_identities WHERE user_id = $1 ORDER BY provider', [userId])).rows.map((x: Row) => ({ provider: String(x.provider), subject: String(x.subject) }));
  }
  async listAiUsageForUser(userId: string, limit: number): Promise<AiUsageRow[]> {
    const r = await this.q('SELECT * FROM ai_usage WHERE user_id = $1 ORDER BY id DESC LIMIT $2', [userId, limit]);
    return r.rows.map((x: Row) => ({ id: Number(x.id), userId: x.user_id ?? null, at: ms(x.at)!, kind: x.kind, model: x.model, inputTokens: x.input_tokens, outputTokens: x.output_tokens, ok: x.ok === true }));
  }
  async createApiToken(t: ApiTokenRow) {
    await this.q('INSERT INTO api_tokens(id, name, token_hash, prefix, scope, created_by, created_at, expires_at, last_used_at, last_ip, revoked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [t.id, t.name, t.tokenHash, t.prefix, t.scope, t.createdBy, ts(t.createdAt), ts(t.expiresAt), ts(t.lastUsedAt), t.lastIp, ts(t.revokedAt)]);
  }
  async listApiTokens() { return (await this.q('SELECT * FROM api_tokens ORDER BY created_at DESC')).rows.map(token); }
  async getApiTokenByHash(hash: string) { const r = await this.q('SELECT * FROM api_tokens WHERE token_hash = $1', [hash]); return r.rows[0] ? token(r.rows[0]) : null; }
  async revokeApiToken(id: string, at: number) { return ((await this.q('UPDATE api_tokens SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL', [id, ts(at)])).rowCount ?? 0) > 0; }
  async touchApiToken(id: string, at: number, ip: string | null) { await this.q('UPDATE api_tokens SET last_used_at = $2, last_ip = $3 WHERE id = $1', [id, ts(at), ip]); }
  // v1.38 — MCP
  async createMcpToken(t: McpTokenRow) {
    await this.q('INSERT INTO mcp_tokens(id, user_id, name, token_hash, prefix, created_at, last_used_at, revoked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [t.id, t.userId, t.name, t.tokenHash, t.prefix, ts(t.createdAt), ts(t.lastUsedAt), ts(t.revokedAt)]);
  }
  async listMcpTokens(userId: string) { return (await this.q('SELECT * FROM mcp_tokens WHERE user_id = $1 ORDER BY created_at DESC', [userId])).rows.map(mcpToken); }
  async getMcpTokenByHash(hash: string) { const r = await this.q('SELECT * FROM mcp_tokens WHERE token_hash = $1', [hash]); return r.rows[0] ? mcpToken(r.rows[0]) : null; }
  async revokeMcpToken(id: string, userId: string, at: number) { return ((await this.q('UPDATE mcp_tokens SET revoked_at = $3 WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL', [id, userId, ts(at)])).rowCount ?? 0) > 0; }
  async touchMcpToken(id: string, at: number) { await this.q('UPDATE mcp_tokens SET last_used_at = $2 WHERE id = $1', [id, ts(at)]); }
  async createMcpSession(m: McpSessionRow) {
    await this.q('INSERT INTO mcp_sessions(id, user_id, token_id, client, started_at, last_seen_at, ended_at, stop_requested, snapshots) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [m.id, m.userId, m.tokenId, m.client, ts(m.startedAt), ts(m.lastSeenAt), ts(m.endedAt), m.stopRequested, JSON.stringify(m.snapshots)]);
  }
  async getMcpSession(id: string) { const r = await this.q('SELECT * FROM mcp_sessions WHERE id = $1', [id]); return r.rows[0] ? mcpSession(r.rows[0]) : null; }
  async updateMcpSession(id: string, p: Partial<Pick<McpSessionRow, 'lastSeenAt' | 'endedAt' | 'stopRequested' | 'snapshots'>>) {
    const sets: string[] = [], vals: unknown[] = [id];
    if (p.lastSeenAt !== undefined) { vals.push(ts(p.lastSeenAt)); sets.push(`last_seen_at = $${vals.length}`); }
    if (p.endedAt !== undefined) { vals.push(ts(p.endedAt)); sets.push(`ended_at = $${vals.length}`); }
    if (p.stopRequested !== undefined) { vals.push(p.stopRequested); sets.push(`stop_requested = $${vals.length}`); }
    if (p.snapshots !== undefined) { vals.push(JSON.stringify(p.snapshots)); sets.push(`snapshots = $${vals.length}`); }
    if (sets.length) await this.q(`UPDATE mcp_sessions SET ${sets.join(', ')} WHERE id = $1`, vals);
  }
  async listMcpSessions(userId: string, limit: number) { return (await this.q('SELECT * FROM mcp_sessions WHERE user_id = $1 ORDER BY started_at DESC LIMIT $2', [userId, limit])).rows.map(mcpSession); }
  async addMcpAction(a: Omit<McpActionRow, 'seq'>) {
    const r = await this.q(`INSERT INTO mcp_actions(id, session_id, user_id, project_id, page_id, tool, kind, status, input, output, error, targets, undo, undone, retry_of, started_at, finished_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING seq`,
      [a.id, a.sessionId, a.userId, a.projectId, a.pageId, a.tool, a.kind, a.status, JSON.stringify(a.input ?? null), JSON.stringify(a.output ?? null), a.error,
        JSON.stringify(a.targets), JSON.stringify(a.undo ?? null), a.undone, a.retryOf, ts(a.startedAt), ts(a.finishedAt)]);
    return Number(r.rows[0].seq);
  }
  async updateMcpAction(id: string, p: Partial<Pick<McpActionRow, 'status' | 'output' | 'error' | 'targets' | 'undo' | 'undone' | 'finishedAt' | 'projectId' | 'pageId'>>) {
    const sets: string[] = [], vals: unknown[] = [id];
    const put = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
    if (p.status !== undefined) put('status', p.status);
    if (p.output !== undefined) put('output', JSON.stringify(p.output ?? null));
    if (p.error !== undefined) put('error', p.error);
    if (p.targets !== undefined) put('targets', JSON.stringify(p.targets));
    if (p.undo !== undefined) put('undo', JSON.stringify(p.undo ?? null));
    if (p.undone !== undefined) put('undone', p.undone);
    if (p.finishedAt !== undefined) put('finished_at', ts(p.finishedAt));
    if (p.projectId !== undefined) put('project_id', p.projectId);
    if (p.pageId !== undefined) put('page_id', p.pageId);
    if (sets.length) await this.q(`UPDATE mcp_actions SET ${sets.join(', ')} WHERE id = $1`, vals);
  }
  async getMcpAction(id: string) { const r = await this.q('SELECT * FROM mcp_actions WHERE id = $1', [id]); return r.rows[0] ? mcpAction(r.rows[0]) : null; }
  async listMcpActions(q: McpActionQuery) {
    const where: string[] = [], vals: unknown[] = [];
    const add = (sql: string, v: unknown) => { vals.push(v); where.push(sql.replace('?', '$' + vals.length)); };
    if (q.userId) add('user_id = ?', q.userId);
    if (q.projectId) add('project_id = ?', q.projectId);
    if (q.sessionId) add('session_id = ?', q.sessionId);
    if (q.afterSeq !== undefined) add('seq > ?', q.afterSeq);
    if (q.beforeSeq !== undefined) add('seq < ?', q.beforeSeq);
    vals.push(q.limit);
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    // after a sequence number: the oldest first (catching up); otherwise the newest ones, in order
    const sql = q.afterSeq !== undefined
      ? `SELECT * FROM mcp_actions ${w} ORDER BY seq LIMIT $${vals.length}`
      : `SELECT * FROM (SELECT * FROM mcp_actions ${w} ORDER BY seq DESC LIMIT $${vals.length}) x ORDER BY seq`;
    return (await this.q(sql, vals)).rows.map(mcpAction);
  }
  async pruneMcpActions(before: number) { return (await this.q('DELETE FROM mcp_actions WHERE COALESCE(finished_at, started_at) < $1', [ts(before)])).rowCount ?? 0; }
  async listWebhooks() { return (await this.q('SELECT * FROM webhooks ORDER BY created_at')).rows.map(hook); }
  async saveWebhook(w: WebhookRow) {
    await this.q(`INSERT INTO webhooks(id, name, url, secret, events, enabled, created_by, created_at, last_at, last_status, last_error, failures) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET name=$2, url=$3, secret=$4, events=$5, enabled=$6`,
      [w.id, w.name, w.url, w.secret, JSON.stringify(w.events), w.enabled, w.createdBy, ts(w.createdAt), ts(w.lastAt), w.lastStatus, w.lastError, w.failures]);
  }
  async deleteWebhook(id: string) { return ((await this.q('DELETE FROM webhooks WHERE id = $1', [id])).rowCount ?? 0) > 0; }
  async recordWebhook(id: string, r: { at: number; status: number | null; error: string | null; ok: boolean }) {
    await this.q(`UPDATE webhooks SET last_at = $2, last_status = $3, last_error = $4, failures = CASE WHEN $5 THEN 0 ELSE failures + 1 END WHERE id = $1`, [id, ts(r.at), r.status, r.error, r.ok]);
  }
  async dbTableSizes(): Promise<TableSize[]> {
    const r = await this.q(`SELECT c.relname AS name, pg_total_relation_size(c.oid)::bigint AS bytes, GREATEST(c.reltuples, 0)::bigint AS rows
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'r' AND n.nspname = current_schema() ORDER BY 2 DESC`);
    return r.rows.map((x: Row) => ({ name: x.name, bytes: Number(x.bytes), rows: Number(x.rows) }));
  }
  async auditGroup(o: { action: string; since: number; by: 'target' | 'ip'; limit: number }): Promise<AuditGroupRow[]> {
    const col = o.by === 'ip' ? 'ip' : 'target';
    const r = await this.q(`SELECT ${col} AS key, COUNT(*)::int AS n, MAX(at) AS last FROM audit_log WHERE action = $1 AND at >= $2 AND ${col} IS NOT NULL AND ${col} <> ''
      GROUP BY ${col} ORDER BY n DESC, last DESC LIMIT $3`, [o.action, ts(o.since), o.limit]);
    return r.rows.map((x: Row) => ({ key: String(x.key), n: Number(x.n), last: ms(x.last)! }));
  }
  async getIdentityUser(provider: string, subject: string) { const r = await this.q('SELECT user_id FROM oauth_identities WHERE provider = $1 AND subject = $2', [provider, subject]); return r.rows[0]?.user_id ?? null; }
  async listIdentities(provider: string) {
    const r = await this.q('SELECT subject, user_id FROM oauth_identities WHERE provider = $1 ORDER BY subject', [provider]);
    return r.rows.map((x) => ({ subject: String(x.subject), userId: String(x.user_id) }));
  }
  async linkIdentity(provider: string, subject: string, userId: string, now: number) { await this.q('INSERT INTO oauth_identities(provider, subject, user_id, created_at) VALUES ($1,$2,$3,$4) ON CONFLICT (provider, subject) DO UPDATE SET user_id = EXCLUDED.user_id', [provider, subject, userId, ts(now)]); }

  async createSession(s: Session) {
    await this.q('INSERT INTO sessions(token_hash, user_id, expires_at, created_at, last_seen_at, ip, user_agent) VALUES ($1,$2,$3,COALESCE($4, now()),COALESCE($4, now()),$5,$6)',
      [s.tokenHash, s.userId, ts(s.expiresAt), ts(s.createdAt ?? null), s.ip ?? null, s.userAgent ? s.userAgent.slice(0, 300) : null]);
    await this.q('UPDATE users SET last_seen_at = COALESCE($2, now()) WHERE id = $1', [s.userId, ts(s.createdAt ?? null)]);
  }
  async getSession(h: string) { const r = await this.q('SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = $1', [h]); const x = r.rows[0]; return x ? { tokenHash: x.token_hash, userId: x.user_id, expiresAt: ms(x.expires_at)! } : null; }
  async getSessionIdentity(h: string) {
    const r = await this.q('SELECT s.user_id, s.expires_at, u.email, u.disabled, u.must_change_password, EXISTS (SELECT 1 FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=u.id AND g.locked) AS group_locked FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1', [h]);
    const x = r.rows[0]; return x ? { userId: String(x.user_id), expiresAt: ms(x.expires_at)!, email: String(x.email), disabled: x.disabled === true, groupLocked: x.group_locked === true, mustChangePassword: x.must_change_password === true } : null;
  }
  async deleteSession(h: string) { await this.q('DELETE FROM sessions WHERE token_hash = $1', [h]); }
  async deleteSessionsForUser(userId: string) { return (await this.q('DELETE FROM sessions WHERE user_id = $1 RETURNING token_hash', [userId])).rows.map((r) => String(r.token_hash)); }
  async purgeExpiredSessions(now: number) { return (await this.q('DELETE FROM sessions WHERE expires_at <= $1', [ts(now)])).rowCount ?? 0; }

  /** v1.24: one index-backed lookup per way in (owner, member, group added, team), then the facts
   *  app.ts turns into a role. Trash: what the person may restore (theirs, or their team's as a manager). */
  async listProjects(userId: string, trashed: boolean): Promise<ProjectListRow[]> {
    const r = await this.q(`
      WITH mine AS (SELECT group_id, is_manager FROM user_group_members WHERE user_id = $1),
           ids AS (SELECT id FROM projects WHERE owner_id = $1
                   UNION SELECT project_id FROM project_members WHERE user_id = $1
                   UNION SELECT pg.project_id FROM project_groups pg JOIN mine ON mine.group_id = pg.group_id
                   UNION SELECT p.id FROM projects p JOIN mine ON mine.group_id = p.group_id)
      SELECT p.id, p.name, p.pages, p.version, p.updated_at, p.owner_id, u.name AS owner_name, p.deleted_at, p.group_id, g.name AS group_name, p.group_role, p.room_locked,
             m.role AS member_role, og.is_manager AS owner_group_manager,
             (SELECT array_agg(pg.role) FROM project_groups pg JOIN mine ON mine.group_id = pg.group_id WHERE pg.project_id = p.id) AS group_roles
        FROM ids JOIN projects p ON p.id = ids.id
        JOIN users u ON u.id = p.owner_id
        LEFT JOIN user_groups g ON g.id = p.group_id
        LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = $1
        LEFT JOIN mine og ON og.group_id = p.group_id
       WHERE (p.deleted_at IS NOT NULL) = $2
         AND (NOT $2 OR p.owner_id = $1 OR og.is_manager)
       ORDER BY p.updated_at DESC
       LIMIT 500`, [userId, trashed]);
    return r.rows.map((x: Row) => ({ id: x.id, name: x.name, pages: x.pages, version: x.version, updatedAt: ms(x.updated_at)!, ownerId: x.owner_id, ownerName: x.owner_name, deletedAt: ms(x.deleted_at),
      groupId: x.group_id ?? null, groupName: x.group_name ?? null, groupRole: x.group_role === 'view' ? 'view' : 'edit', roomLocked: x.room_locked === true, facts: facts(x) }));
  }
  async getProject(id: string) { const r = await this.q('SELECT id, owner_id, name, data, pages, version, created_at, updated_at, updated_by, deleted_at, group_id, group_role, room_locked FROM projects WHERE id = $1', [id]); return r.rows[0] ? project(r.rows[0]) : null; }
  async isRoomLocked(id: string) { return (await this.q('SELECT room_locked FROM projects WHERE id=$1', [id])).rows[0]?.room_locked === true; }
  async setRoomLocked(id: string, locked: boolean) { return !!(await this.q('UPDATE projects SET room_locked=$2 WHERE id=$1 RETURNING id', [id, locked])).rowCount; }
  async listLockedRooms() { return (await this.q('SELECT id, name FROM projects WHERE room_locked ORDER BY name, id')).rows.map((x: Row) => ({ projectId: String(x.id), name: String(x.name) })); }
  async createProject(p: ProjectRow) {
    await this.q('INSERT INTO projects(id, owner_id, name, data, pages, version, created_at, updated_at, updated_by, group_id, group_role) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [p.id, p.ownerId, p.name, JSON.stringify(p.data), p.pages, p.version, ts(p.createdAt), ts(p.updatedAt), p.updatedBy, p.groupId ?? null, p.groupRole === 'view' ? 'view' : 'edit']);
  }
  async updateProject(id: string, base: number, patch: { name: string; data: unknown; pages: number; updatedBy: string | null; ydoc?: Uint8Array; compactUpTo?: number }, now: number): Promise<UpdateResult> {
    // one statement: the new full state and the removal of the appended updates it covers succeed together
    const r = await this.q(`WITH upd AS (
                               UPDATE projects SET name = $3, data = $4, pages = $5, updated_by = $6, version = version + 1, updated_at = $7, ydoc = $8
                               WHERE id = $1 AND version = $2 RETURNING version, updated_at),
                             del AS (DELETE FROM project_updates WHERE project_id = $1 AND seq <= $9 AND EXISTS (SELECT 1 FROM upd))
                             SELECT version, updated_at FROM upd`,
      [id, base, patch.name, JSON.stringify(patch.data), patch.pages, patch.updatedBy, ts(now), patch.ydoc ? Buffer.from(patch.ydoc) : null, patch.compactUpTo ?? 0]);
    if (r.rows[0]) return { ok: true, version: r.rows[0].version, updatedAt: ms(r.rows[0].updated_at)! };
    const cur = await this.q('SELECT version FROM projects WHERE id = $1', [id]);
    return { ok: false, currentVersion: cur.rows[0]?.version ?? 0 };
  }
  async getYState(id: string) {
    const r = await this.q('SELECT id, name, data, version, ydoc, updated_by, deleted_at FROM projects WHERE id = $1', [id]);
    const x = r.rows[0];
    return x ? { id: x.id, name: x.name, data: x.data, version: x.version, ydoc: x.ydoc ? new Uint8Array(x.ydoc) : null, updatedBy: x.updated_by ?? null, deletedAt: ms(x.deleted_at) } : null;
  }
  async projectHead(id: string) {
    const r = await this.q('SELECT version, (SELECT COALESCE(MAX(seq), 0) FROM project_updates WHERE project_id = $1) AS seq FROM projects WHERE id = $1', [id]);
    return r.rows[0] ? { version: Number(r.rows[0].version), seq: Number(r.rows[0].seq) } : null;
  }
  async appendYUpdate(projectId: string, data: Uint8Array) {
    const r = await this.q('INSERT INTO project_updates(project_id, data) VALUES ($1, $2) RETURNING seq', [projectId, Buffer.from(data)]);
    return Number(r.rows[0].seq);
  }
  async listYUpdates(projectId: string, afterSeq: number) {
    const r = await this.q('SELECT seq, data FROM project_updates WHERE project_id = $1 AND seq > $2 ORDER BY seq', [projectId, afterSeq]);
    return r.rows.map((x: Row) => ({ seq: Number(x.seq), data: new Uint8Array(x.data) }));
  }
  async putBlob(b: BlobRow) {
    const r = await this.q('INSERT INTO blobs(key, mime, size, data, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (key) DO NOTHING', [b.key, b.mime, b.size, b.data, b.createdBy, ts(b.createdAt)]);
    return (r.rowCount ?? 0) > 0;
  }
  async getBlob(key: string) {
    const r = await this.q('SELECT key, mime, size, data, created_by, created_at FROM blobs WHERE key = $1', [key]);
    const x = r.rows[0];
    return x ? { key: x.key, mime: x.mime, size: x.size, data: x.data, createdBy: x.created_by ?? null, createdAt: ms(x.created_at) ?? 0 } : null;
  }
  async missingBlobs(keys: string[]) {
    if (!keys.length) return [];
    const r = await this.q('SELECT key FROM blobs WHERE key = ANY($1::text[])', [keys]);
    const have = new Set(r.rows.map((x: Row) => x.key as string));
    return keys.filter((k) => !have.has(k));
  }
  async setYdoc(id: string, version: number, ydoc: Uint8Array) {
    const r = await this.q('UPDATE projects SET ydoc = $3 WHERE id = $1 AND version = $2', [id, version, Buffer.from(ydoc)]);
    return (r.rowCount ?? 0) > 0;
  }
  async setDeleted(id: string, at: number | null) { await this.q('UPDATE projects SET deleted_at = $2 WHERE id = $1', [id, ts(at)]); }
  async purgeProject(id: string) { await this.q('DELETE FROM projects WHERE id = $1', [id]); }
  async purgeTrash(olderThan: number) { return (await this.q('DELETE FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < $1', [ts(olderThan)])).rowCount ?? 0; }

  async getMemberRole(pid: string, uid: string) { const r = await this.q('SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2', [pid, uid]); return (r.rows[0]?.role as Grant) ?? null; }
  async addMember(pid: string, uid: string, role: Grant) {
    // keeps the stronger role (view < edit < manage)
    await this.q(`INSERT INTO project_members(project_id, user_id, role) VALUES ($1,$2,$3)
                  ON CONFLICT (project_id, user_id) DO UPDATE SET role = CASE
                    WHEN project_members.role = 'manage' OR (project_members.role = 'edit' AND EXCLUDED.role = 'view') THEN project_members.role ELSE EXCLUDED.role END`, [pid, uid, role]);
  }
  async setMemberRole(pid: string, uid: string, role: Grant, addedBy: string | null) {
    await this.q(`INSERT INTO project_members(project_id, user_id, role, added_by) VALUES ($1,$2,$3,$4)
                  ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`, [pid, uid, role, addedBy]);
  }
  async removeMember(pid: string, uid: string) { await this.q('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [pid, uid]); }
  async listMembers(pid: string) {
    const r = await this.q('SELECT m.user_id, m.role, m.added_by, u.name, u.email FROM project_members m JOIN users u ON u.id = m.user_id WHERE m.project_id = $1 ORDER BY u.name', [pid]);
    return r.rows.map((x: Row) => ({ userId: x.user_id, role: x.role as Grant, name: x.name, email: x.email, addedBy: x.added_by ?? null }));
  }
  async accessFacts(pid: string, uid: string): Promise<AccessFacts> {
    const r = await this.q(`SELECT
        (SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2) AS member_role,
        (SELECT array_agg(pg.role) FROM project_groups pg JOIN user_group_members gm ON gm.group_id = pg.group_id AND gm.user_id = $2 WHERE pg.project_id = $1) AS group_roles,
        (SELECT gm.is_manager FROM projects p JOIN user_group_members gm ON gm.group_id = p.group_id AND gm.user_id = $2 WHERE p.id = $1) AS owner_group_manager`, [pid, uid]);
    return facts(r.rows[0] ?? {});
  }
  async listProjectGroups(pid: string) {
    const r = await this.q(`SELECT pg.project_id, pg.group_id, pg.role, pg.added_by, pg.added_at, g.name, (SELECT COUNT(*)::int FROM user_group_members gm WHERE gm.group_id = pg.group_id) AS members
                              FROM project_groups pg JOIN user_groups g ON g.id = pg.group_id WHERE pg.project_id = $1 ORDER BY g.name`, [pid]);
    return r.rows.map((x: Row) => ({ projectId: x.project_id, groupId: x.group_id, role: x.role as Grant, addedBy: x.added_by ?? null, addedAt: ms(x.added_at) ?? 0, name: x.name, members: Number(x.members) }));
  }
  async setProjectGroup(g: ProjectGroupRow) {
    await this.q(`INSERT INTO project_groups(project_id, group_id, role, added_by, added_at) VALUES ($1,$2,$3,$4,$5)
                  ON CONFLICT (project_id, group_id) DO UPDATE SET role = EXCLUDED.role`, [g.projectId, g.groupId, g.role, g.addedBy, ts(g.addedAt)]);
  }
  async removeProjectGroup(pid: string, gid: string) { await this.q('DELETE FROM project_groups WHERE project_id = $1 AND group_id = $2', [pid, gid]); }
  async setProjectTeam(pid: string, groupId: string | null, groupRole: 'view' | 'edit', ownerId?: string) {
    if (ownerId) {
      await this.q('UPDATE projects SET group_id = $2, group_role = $3, owner_id = $4 WHERE id = $1', [pid, groupId, groupRole, ownerId]);
      await this.q('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [pid, ownerId]);
    } else await this.q('UPDATE projects SET group_id = $2, group_role = $3 WHERE id = $1', [pid, groupId, groupRole]);
  }
  async teamProjectsOwnedBy(uid: string) {
    return (await this.q('SELECT id, group_id FROM projects WHERE owner_id = $1 AND group_id IS NOT NULL', [uid])).rows.map((x: Row) => ({ id: String(x.id), groupId: String(x.group_id) }));
  }
  async projectsOfGroup(gid: string) {
    return (await this.q('SELECT id FROM projects WHERE group_id = $1 UNION SELECT project_id FROM project_groups WHERE group_id = $1', [gid])).rows.map((x: Row) => String(x.id));
  }
  async listPageLocks(pid: string) { return (await this.q('SELECT * FROM project_page_locks WHERE project_id = $1 ORDER BY page_id', [pid])).rows.map(lockRow); }
  async setPageLock(l: PageLockRow) {
    await this.q(`INSERT INTO project_page_locks(project_id, page_id, user_ids, group_ids, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5,$6)
                  ON CONFLICT (project_id, page_id) DO UPDATE SET user_ids = EXCLUDED.user_ids, group_ids = EXCLUDED.group_ids, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
      [l.projectId, l.pageId, JSON.stringify(l.userIds), JSON.stringify(l.groupIds), l.updatedBy, ts(l.updatedAt)]);
  }
  async deletePageLock(pid: string, pageId: string) { await this.q('DELETE FROM project_page_locks WHERE project_id = $1 AND page_id = $2', [pid, pageId]); }

  async createVersion(v: Omit<VersionRow, 'authorName'>) {
    await this.q('INSERT INTO project_versions(id, project_id, version, label, data, author_id, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [v.id, v.projectId, v.version, v.label, JSON.stringify(v.data), v.authorId, ts(v.createdAt)]);
  }
  async listVersions(pid: string, limit: number, offset = 0) {
    const r = await this.q(`SELECT v.id, v.project_id, v.version, v.label, v.author_id, u.name AS author_name, v.created_at
                              FROM project_versions v LEFT JOIN users u ON u.id = v.author_id
                             WHERE v.project_id = $1 ORDER BY v.created_at DESC, v.version DESC, v.id LIMIT $2 OFFSET $3`, [pid, limit, offset]);
    return r.rows.map((x: Row) => ({ id: x.id, projectId: x.project_id, version: x.version, label: x.label, authorId: x.author_id, authorName: x.author_name, createdAt: ms(x.created_at)! }));
  }
  async getVersion(pid: string, id: string) {
    const r = await this.q('SELECT v.*, u.name AS author_name FROM project_versions v LEFT JOIN users u ON u.id = v.author_id WHERE v.project_id = $1 AND v.id = $2', [pid, id]);
    const x = r.rows[0];
    return x ? { id: x.id, projectId: x.project_id, version: x.version, label: x.label, data: x.data, authorId: x.author_id, authorName: x.author_name, createdAt: ms(x.created_at)! } : null;
  }
  async lastVersionAt(pid: string) { const r = await this.q('SELECT max(created_at) AS t FROM project_versions WHERE project_id = $1', [pid]); return ms(r.rows[0]?.t); }
  async pruneVersions(pid: string, keep: number) {
    await this.q(`DELETE FROM project_versions WHERE project_id = $1 AND id NOT IN (
                    SELECT id FROM project_versions WHERE project_id = $1 ORDER BY created_at DESC, version DESC LIMIT $2)`, [pid, keep]);
  }

  async getSettings() { const r = await this.q('SELECT data FROM app_settings WHERE id = 1'); return r.rows[0] ? r.rows[0].data : null; }
  async saveSettings(data: unknown, updatedBy: string, now: number) {
    await this.q(
      `INSERT INTO app_settings(id, data, updated_at, updated_by) VALUES (1, $1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET data = $1, updated_at = $2, updated_by = $3`,
      [JSON.stringify(data), ts(now), updatedBy]);
  }

  async getUserSettings(userId: string) { const r = await this.q('SELECT data FROM user_settings WHERE user_id = $1', [userId]); return r.rows[0] ? r.rows[0].data : null; }
  async saveUserSettings(userId: string, data: unknown, updatedBy: string, now: number) {
    await this.q(
      `INSERT INTO user_settings(user_id, data, updated_at, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id) DO UPDATE SET data = $2, updated_at = $3, updated_by = $4`,
      [userId, JSON.stringify(data), ts(now), updatedBy]);
  }
  async adminUpdateUser(id: string, patch: { name?: string; email?: string; passwordHash?: string }) {
    if (patch.name !== undefined) await this.q('UPDATE users SET name = $2 WHERE id = $1', [id, patch.name]);
    if (patch.email !== undefined) await this.q('UPDATE users SET email = $2 WHERE id = $1', [id, patch.email]);
    if (patch.passwordHash !== undefined) await this.q('UPDATE users SET password_hash = $2 WHERE id = $1', [id, patch.passwordHash]);
  }
  async deleteUser(id: string) { await this.q('DELETE FROM users WHERE id = $1', [id]); } // FKs cascade
  async userUsage(id: string) {
    // images count for whoever uploaded them first (they are stored once, whoever else uses them)
    const r = await this.q(`SELECT COUNT(*)::int AS projects,
      (COALESCE(SUM(${SIZE}), 0) + (SELECT COALESCE(SUM(size), 0) FROM blobs WHERE created_by = $1))::bigint AS bytes
      FROM projects WHERE owner_id = $1 AND deleted_at IS NULL`, [id]);
    return { projects: r.rows[0].projects as number, bytes: Number(r.rows[0].bytes) };
  }

  async purgeIdleGuests(cutoffMs: number) {
    const r = await this.q(
      `DELETE FROM users WHERE email LIKE '%@guest.invalid' AND created_at < $1
         AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = users.id)`,
      [ts(cutoffMs)]);
    return r.rowCount ?? 0;
  }

  /* ----------------------------------------------------------- v1.5 */
  async setUserRole(id: string, role: UserRole) { await this.q('UPDATE users SET role = $2 WHERE id = $1', [id, role]); }
  async setTotp(id: string, secret: string | null, enabled: boolean) { await this.q('UPDATE users SET totp_secret = $2, totp_enabled = $3 WHERE id = $1', [id, secret, enabled]); }
  async getUserPrefs(userId: string) { const r = await this.q('SELECT data FROM user_prefs WHERE user_id = $1', [userId]); return r.rows[0] ? r.rows[0].data : null; }
  async saveUserPrefs(userId: string, data: unknown, now: number) {
    await this.q(`INSERT INTO user_prefs(user_id, data, updated_at) VALUES ($1, $2, $3)
      ON CONFLICT (user_id) DO UPDATE SET data = $2, updated_at = $3`, [userId, JSON.stringify(data), ts(now)]);
  }
  async addAudit(e: AuditEntry) {
    await this.q('INSERT INTO audit_log(at, actor_id, actor_email, action, target, detail, ip) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [ts(e.at), e.actorId, e.actorEmail, e.action, e.target, e.detail === undefined ? null : JSON.stringify(e.detail), e.ip ?? null]);
  }
  async purgeAudit(before: number) {
    const r = await this.q('DELETE FROM audit_log WHERE at < $1', [ts(before)]);
    return r.rowCount ?? 0;
  }
  /** v1.23: one instance at a time (advisory lock): partitions for this month and the next two, then
   *  months wholly older than the cutoff dropped, then the rows left before it deleted */
  async maintainAudit(now: number, keepDays: number) {
    const c = await this.pool.connect();
    let deleted = 0, droppedMonths = 0;
    try {
      if (!(await c.query('SELECT pg_try_advisory_lock(424243) AS ok')).rows[0].ok) return { deleted, droppedMonths };
      try {
        const partitioned = (await c.query(`SELECT relkind FROM pg_class WHERE oid = 'audit_log'::regclass`)).rows[0]?.relkind === 'p';
        if (partitioned) {
          const d = new Date(now);
          for (let k = 0; k <= 2; k++) {
            const from = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1)), to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k + 1, 1));
            await this.auditMonth(c, from, to);
          }
        }
        if (keepDays > 0) {
          const cutoff = now - keepDays * 86400e3;
          if (partitioned) {
            const parts = (await c.query(`SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'audit_log'::regclass`)).rows as Row[];
            for (const { relname } of parts) {
              const m = /^audit_log_(\d{4})(\d{2})$/.exec(relname);
              if (!m || Date.UTC(Number(m[1]), Number(m[2]), 1) > cutoff) continue; // its month ends after the cutoff
              const n = Number((await c.query(`SELECT COUNT(*)::int AS n FROM ${relname}`)).rows[0].n);
              await c.query(`DROP TABLE ${relname}`);
              deleted += n; droppedMonths++;
            }
          }
          deleted += (await c.query('DELETE FROM audit_log WHERE at < $1', [ts(cutoff)])).rowCount ?? 0;
        }
      } finally { await c.query('SELECT pg_advisory_unlock(424243)').catch(() => undefined); }
    } finally { c.release(); }
    return { deleted, droppedMonths };
  }
  /** a month partition; rows already in the default partition for that month move into it */
  private async auditMonth(c: pg.PoolClient, from: Date, to: Date) {
    const name = `audit_log_${from.getUTCFullYear()}${String(from.getUTCMonth() + 1).padStart(2, '0')}`;
    const sql = `CREATE TABLE IF NOT EXISTS ${name} PARTITION OF audit_log FOR VALUES FROM ('${from.toISOString()}') TO ('${to.toISOString()}')`;
    try { await c.query(sql); return; } catch (e) { if ((e as { code?: string }).code !== '23514') throw e; }
    await c.query('BEGIN');
    try {
      await c.query('ALTER TABLE audit_log DETACH PARTITION audit_log_default');
      await c.query(sql);
      await c.query('WITH moved AS (DELETE FROM audit_log_default WHERE at >= $1 AND at < $2 RETURNING *) INSERT INTO audit_log SELECT * FROM moved', [from, to]);
      await c.query('ALTER TABLE audit_log ATTACH PARTITION audit_log_default DEFAULT');
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; }
  }
  async thinVersions(o: { now: number; projectId?: string }) {
    const vals: unknown[] = [ts(o.now)];
    if (o.projectId) vals.push(o.projectId);
    // buckets: one per UTC day for the last 30 days, one per ISO week before that (the tier keeps them apart)
    const r = await this.q(`DELETE FROM project_versions v USING (
        SELECT id FROM (
          SELECT id, ROW_NUMBER() OVER (
              PARTITION BY project_id, created_at >= $1::timestamptz - interval '30 days',
                CASE WHEN created_at >= $1::timestamptz - interval '30 days' THEN date_trunc('day', created_at AT TIME ZONE 'UTC') ELSE date_trunc('week', created_at AT TIME ZONE 'UTC') END
              ORDER BY created_at DESC, version DESC, id DESC) AS rn
            FROM project_versions
           WHERE label IS NULL AND created_at < $1::timestamptz - interval '1 day' ${o.projectId ? 'AND project_id = $2' : ''}) x
        WHERE rn > 1) d
      WHERE v.id = d.id`, vals);
    return r.rowCount ?? 0;
  }
  async backfillSizes(batch = 200) {
    let n = 0;
    for (const t of ['projects', 'project_versions']) {
      const r = await this.q(`UPDATE ${t} SET data_bytes = octet_length(data::text) WHERE id IN (SELECT id FROM ${t} WHERE data_bytes IS NULL LIMIT ${Math.max(1, Math.floor(batch))} FOR UPDATE SKIP LOCKED)`);
      n += r.rowCount ?? 0;
    }
    return n;
  }
  async listAudit(o: { limit: number; before?: number; action?: string; q?: string; from?: number; to?: number }) {
    const where: string[] = [], vals: unknown[] = [];
    if (o.before) { vals.push(o.before); where.push(`id < $${vals.length}`); }
    if (o.from) { vals.push(ts(o.from)); where.push(`at >= $${vals.length}`); }
    if (o.to) { vals.push(ts(o.to)); where.push(`at < $${vals.length}`); }
    if (o.action) { vals.push(o.action + '%'); where.push(`action LIKE $${vals.length}`); }
    if (o.q) { vals.push(likeContains(o.q)); where.push(`${AUDIT_SEARCH} LIKE $${vals.length}`); }
    vals.push(o.limit);
    const r = await this.q(`SELECT * FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT $${vals.length}`, vals);
    return r.rows.map(audit);
  }
  async listOrgAssets(): Promise<OrgAssetMeta[]> {
    const r = await this.q(`SELECT id, kind, name, description, group_ids, created_by, created_at, updated_at, octet_length(data::text) AS bytes,
      COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(data->'items') = 'array' THEN data->'items' END), jsonb_array_length(CASE WHEN jsonb_typeof(data->'page'->'nodes') = 'array' THEN data->'page'->'nodes' END), 0) AS items
      FROM org_assets ORDER BY kind, LOWER(name)`);
    return r.rows.map((x: Row) => { const { data: _d, ...meta } = orgAsset({ ...x, data: null }); void _d; return { ...meta, bytes: Number(x.bytes), items: Number(x.items) }; });
  }
  async getOrgAsset(id: string) { const r = await this.q('SELECT * FROM org_assets WHERE id = $1', [id]); return r.rows[0] ? orgAsset(r.rows[0]) : null; }
  async saveOrgAsset(a: OrgAssetRow) {
    await this.q(`INSERT INTO org_assets(id, kind, name, description, data, group_ids, created_by, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET name=$3, description=$4, data=$5, group_ids=$6, updated_at=$9`,
      [a.id, a.kind, a.name, a.description, JSON.stringify(a.data), JSON.stringify(a.groupIds), a.createdBy, ts(a.createdAt), ts(a.updatedAt)]);
  }
  async deleteOrgAsset(id: string) { await this.q('DELETE FROM org_assets WHERE id = $1', [id]); }
  async addNotifications(rows: NotificationRow[]) {
    for (const n of rows) await this.q('INSERT INTO notifications(id, user_id, kind, data, created_at, read_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
      [n.id, n.userId, n.kind, JSON.stringify(n.data), ts(n.createdAt), ts(n.readAt)]);
  }
  async listNotifications(userId: string, limit: number) {
    const r = await this.q('SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2', [userId, limit]);
    return r.rows.map(note);
  }
  async unreadNotifications(userId: string) { const r = await this.q('SELECT COUNT(*) AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]); return Number(r.rows[0]?.n ?? 0); }
  async markNotificationsRead(userId: string, ids: string[] | null, at: number) {
    if (ids) await this.q('UPDATE notifications SET read_at = $3 WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2)', [userId, ids, ts(at)]);
    else await this.q('UPDATE notifications SET read_at = $2 WHERE user_id = $1 AND read_at IS NULL', [userId, ts(at)]);
  }
  async listGroups() {
    const r = await this.q(`SELECT g.*, (SELECT COUNT(*) FROM user_group_members m WHERE m.group_id = g.id) AS members FROM user_groups g ORDER BY LOWER(g.name)`);
    return r.rows.map(group);
  }
  async getGroup(id: string) { const r = await this.q('SELECT * FROM user_groups WHERE id = $1', [id]); return r.rows[0] ? group(r.rows[0]) : null; }
  async saveGroup(g: GroupRow) {
    await this.q(`INSERT INTO user_groups(id, name, data, created_at) VALUES ($1,$2,$3,$4)
      ON CONFLICT (id) DO UPDATE SET name = $2, data = $3`, [g.id, g.name, JSON.stringify(g.data ?? {}), ts(g.createdAt)]);
  }
  async setGroupLocked(id: string, locked: boolean) { return !!(await this.q('UPDATE user_groups SET locked=$2 WHERE id=$1 RETURNING id', [id, locked])).rowCount; }
  async isGroupLockedForUser(userId: string) { return (await this.q('SELECT EXISTS (SELECT 1 FROM user_group_members m JOIN user_groups g ON g.id=m.group_id WHERE m.user_id=$1 AND g.locked) AS locked', [userId])).rows[0]?.locked === true; }
  async deleteGroup(id: string) { await this.q('DELETE FROM user_groups WHERE id = $1', [id]); }
  async groupMembers(groupId: string) {
    const r = await this.q(`SELECT m.group_id, m.user_id, m.is_manager, u.name, u.email FROM user_group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = $1 ORDER BY m.is_manager DESC, LOWER(u.name)`, [groupId]);
    return r.rows.map((x: Row): GroupMember => ({ groupId: x.group_id, userId: x.user_id, isManager: x.is_manager === true, name: x.name, email: x.email }));
  }
  async setGroupMembers(groupId: string, members: { userId: string; isManager: boolean }[]) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('DELETE FROM user_group_members WHERE group_id = $1', [groupId]);
      for (const m of members) await c.query('INSERT INTO user_group_members(group_id, user_id, is_manager) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [groupId, m.userId, m.isManager]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }
  async groupsForUser(userId: string) {
    const r = await this.q(`SELECT g.*, m.is_manager FROM user_group_members m JOIN user_groups g ON g.id = m.group_id WHERE m.user_id = $1 ORDER BY LOWER(g.name)`, [userId]);
    return r.rows.map((x: Row) => ({ group: group(x), isManager: x.is_manager === true }));
  }
  /** v1.23: the backup is read inside one REPEATABLE READ READ ONLY transaction (a consistent snapshot,
   *  like pg_dump) through cursors, a batch at a time; diagrams leave as JSON text, never parsed here */
  async openBackup(): Promise<BackupReader> {
    const c = await this.pool.connect();
    let settings: unknown = null, counts: BackupCounts = {};
    try {
      await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      settings = (await c.query('SELECT data FROM app_settings WHERE id = 1')).rows[0]?.data ?? null;
      const n = (await c.query(`SELECT ${BACKUP_SECTIONS.map((s) => `(SELECT COUNT(*) FROM ${BACKUP_SQL[s].table})::int AS "${s}"`).join(', ')}`)).rows[0] as Row;
      counts = Object.fromEntries(BACKUP_SECTIONS.map((s) => [s, Number(n[s])]));
    } catch (e) { await c.query('ROLLBACK').catch(() => undefined); c.release(); throw e; }
    let closed = false, seq = 0;
    return {
      settings, counts,
      rows: (section: BackupSection) => (async function* () {
        const q = BACKUP_SQL[section], cur = `bk_${++seq}`;
        await c.query(`DECLARE ${cur} NO SCROLL CURSOR FOR ${q.sql}`);
        try {
          for (;;) {
            const r = await c.query(`FETCH ${BATCH[section]} FROM ${cur}`);
            if (!r.rows.length) return;
            yield r.rows.map(q.map);
          }
        } finally { if (!closed) await c.query(`CLOSE ${cur}`).catch(() => undefined); }
      })(),
      async close() {
        if (closed) return;
        closed = true;
        try { await c.query('COMMIT'); c.release(); } catch (e) { c.release(e as Error); }
      },
    };
  }
  /** v1.23: one transaction; rows are written with multi-row INSERT … ON CONFLICT (existing ids are overwritten) */
  async beginRestore(): Promise<RestoreWriter> {
    const c = await this.pool.connect();
    try { await c.query('BEGIN'); } catch (e) { c.release(e as Error); throw e; }
    let done = false;
    const renamed = new Map<string, string>();
    const end = async (sql: 'COMMIT' | 'ROLLBACK') => {
      if (done) return;
      done = true;
      try { await c.query(sql); c.release(); } catch (e) { c.release(e as Error); throw e; }
    };
    const byEmail = async (emails: string[]) => new Map((await c.query('SELECT id, lower(email::text) AS e FROM users WHERE email = ANY($1::citext[])', [emails])).rows.map((x: Row) => [x.e as string, x.id as string]));
    return {
      async settings(data: unknown) { await c.query('INSERT INTO app_settings(id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1', [JSON.stringify(data)]); },
      async rows(section: BackupSection, rows: unknown[]) {
        await matchAccounts(section, rows as Row[], renamed, byEmail);
        const spec = RESTORE_SQL[section];
        // last one wins when a file names the same row twice (one statement cannot update a row twice)
        const list = [...new Map((rows as Row[]).map((r) => [spec.key(r), r])).values()];
        if (spec.before) await spec.before(c, list);
        const params: unknown[] = [];
        const tuples = list.map((r) => '(' + spec.values(r).map((v, j) => { params.push(v); return `$${params.length}::${spec.cols[j][1]}`; }).join(', ') + ')');
        await c.query(`INSERT INTO ${spec.table}(${spec.cols.map((x) => x[0]).join(', ')}) VALUES ${tuples.join(', ')} ${spec.conflict}`, params);
      },
      commit: async () => { await end('COMMIT'); return { renamed: Object.fromEntries(renamed) }; },
      rollback: () => end('ROLLBACK'),
    };
  }

  async createShare(s: ShareRow) { await this.q('INSERT INTO share_links(id, project_id, token, role, created_by, expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [s.id, s.projectId, s.token, s.role, s.createdBy, ts(s.expiresAt), ts(s.createdAt)]); }
  async listShares(pid: string) { return (await this.q('SELECT * FROM share_links WHERE project_id = $1 ORDER BY created_at DESC', [pid])).rows.map(share); }
  async getShareByToken(token: string) { const r = await this.q('SELECT * FROM share_links WHERE token = $1', [token]); return r.rows[0] ? share(r.rows[0]) : null; }
  async deleteShare(pid: string, id: string) { return ((await this.q('DELETE FROM share_links WHERE project_id = $1 AND id = $2', [pid, id])).rowCount ?? 0) > 0; }

  /* ---------------------------------------------- v1.20 admin operations */
  async touchSession(h: string, now: number) {
    const r = await this.q('UPDATE sessions SET last_seen_at = $2 WHERE token_hash = $1 RETURNING user_id', [h, ts(now)]);
    if (r.rows[0]) await this.q('UPDATE users SET last_seen_at = $2 WHERE id = $1', [r.rows[0].user_id, ts(now)]);
  }
  async listSessionsForUser(userId: string): Promise<SessionInfo[]> {
    const r = await this.q('SELECT token_hash, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions WHERE user_id = $1 ORDER BY COALESCE(last_seen_at, created_at) DESC', [userId]);
    return r.rows.map((x: Row) => ({ tokenHash: x.token_hash, createdAt: ms(x.created_at)!, lastSeenAt: ms(x.last_seen_at), expiresAt: ms(x.expires_at)!, ip: x.ip ?? null, userAgent: x.user_agent ?? null }));
  }
  async adminListProjects(o: { q?: string; ownerId?: string; trashed?: boolean; sort?: 'updated' | 'size' | 'name'; limit: number; offset: number }) {
    const where: string[] = [], vals: unknown[] = [];
    // v1.36: the matching ids are found first through the indexes (project names, owners' names and
    // emails, the exact id), then the page is read by id — an OR across the join scanned both tables
    if (o.q) {
      vals.push(likeContains(o.q), o.q);
      const like = `$${vals.length - 1}`, id = `$${vals.length}`;
      where.push(`p.id = ANY(ARRAY(SELECT x.id FROM projects x WHERE LOWER(x.name) LIKE ${like}
        UNION SELECT x.id FROM projects x WHERE x.owner_id = ANY(ARRAY(SELECT o.id FROM users o WHERE ${USER_SEARCH('o')} LIKE ${like}))
        UNION SELECT ${id}::text))`);
    }
    if (o.ownerId) { vals.push(o.ownerId); where.push(`p.owner_id = $${vals.length}`); }
    if (o.trashed !== undefined) where.push(o.trashed ? 'p.deleted_at IS NOT NULL' : 'p.deleted_at IS NULL');
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    // v1.37: written as the indexes of migration 019 are (projects by change, size, name), so a page reads
    // 50 rows in order instead of sorting them all; the count needs no join (every project has its owner)
    const order = o.sort === 'size' ? 'COALESCE(p.data_bytes, octet_length(p.data::text)) DESC' : o.sort === 'name' ? 'LOWER(p.name)' : 'p.updated_at DESC';
    const total = Number((await this.q(`SELECT COUNT(*)::int AS n FROM projects p ${w}`, vals)).rows[0].n);
    vals.push(o.limit, o.offset);
    const r = await this.q(`SELECT p.id, p.name, p.owner_id, u.name AS owner_name, u.email AS owner_email, p.pages, p.version, p.created_at, p.updated_at, p.deleted_at,
        COALESCE(p.data_bytes, octet_length(p.data::text))::bigint AS bytes, p.group_id, tg.name AS group_name,
        (SELECT COUNT(*)::int FROM project_members m WHERE m.project_id = p.id) AS members,
        (SELECT COUNT(*)::int FROM project_groups pg WHERE pg.project_id = p.id) AS groups,
        (SELECT COUNT(*)::int FROM share_links s WHERE s.project_id = p.id) AS shares
      FROM projects p JOIN users u ON u.id = p.owner_id LEFT JOIN user_groups tg ON tg.id = p.group_id ${w} ORDER BY ${order} LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    const rows: AdminProjectRow[] = r.rows.map((x: Row) => ({ id: x.id, name: x.name, ownerId: x.owner_id, ownerName: x.owner_name, ownerEmail: x.owner_email, pages: x.pages, version: x.version,
      createdAt: ms(x.created_at)!, updatedAt: ms(x.updated_at)!, deletedAt: ms(x.deleted_at), bytes: Number(x.bytes), members: Number(x.members), shares: Number(x.shares),
      groupId: x.group_id ?? null, groupName: x.group_name ?? null, groups: Number(x.groups) }));
    return { rows, total };
  }
  async transferProject(id: string, toUserId: string, keepOldAs: Grant | null) {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const cur = await c.query('SELECT owner_id FROM projects WHERE id = $1 FOR UPDATE', [id]);
      const from = cur.rows[0]?.owner_id as string | undefined;
      if (!from || from === toUserId) { await c.query('ROLLBACK'); return; }
      await c.query('UPDATE projects SET owner_id = $2 WHERE id = $1', [id, toUserId]);
      await c.query('DELETE FROM project_members WHERE project_id = $1 AND user_id = $2', [id, toUserId]);
      if (keepOldAs) await c.query(`INSERT INTO project_members(project_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (project_id, user_id) DO UPDATE SET role = $3`, [id, from, keepOldAs]);
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
  }
  async transferOwnedProjects(fromUserId: string, toUserId: string) {
    const r = await this.q('UPDATE projects SET owner_id = $2 WHERE owner_id = $1 RETURNING id', [fromUserId, toUserId]);
    const ids = r.rows.map((x: Row) => String(x.id));
    if (ids.length) await this.q('DELETE FROM project_members WHERE user_id = $1 AND project_id = ANY($2)', [toUserId, ids]);
    // links the leaving person made keep working: they now belong to the new owner
    if (ids.length) await this.q('UPDATE share_links SET created_by = $2 WHERE created_by = $1 AND project_id = ANY($3)', [fromUserId, toUserId, ids]);
    return ids;
  }
  async adminListShares(o: { q?: string; expired?: boolean; createdBy?: string; limit: number; offset: number; now: number }) {
    const where: string[] = [], vals: unknown[] = [];
    if (o.q) {
      // v1.37: each side looked up through its trigram index (project name, owner or creator email) instead of one OR
      // over the joined rows, which read every share; the email test is kept on top so names still don't match
      vals.push(likeContains(o.q)); const n = vals.length;
      const byEmail = `SELECT u.id FROM users u WHERE ${USER_SEARCH('u')} LIKE $${n} AND LOWER(u.email::text) LIKE $${n}`;
      where.push(`(s.project_id IN (SELECT id FROM projects WHERE LOWER(name) LIKE $${n}) OR s.created_by IN (${byEmail}) OR p.owner_id IN (${byEmail}))`);
    }
    if (o.createdBy) { vals.push(o.createdBy); where.push(`s.created_by = $${vals.length}`); }
    if (o.expired !== undefined) { vals.push(ts(o.now)); where.push(o.expired ? `(s.expires_at IS NOT NULL AND s.expires_at <= $${vals.length})` : `(s.expires_at IS NULL OR s.expires_at > $${vals.length})`); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const from = 'FROM share_links s JOIN projects p ON p.id = s.project_id JOIN users o ON o.id = p.owner_id LEFT JOIN users c ON c.id = s.created_by';
    const total = Number((await this.q(`SELECT COUNT(*)::int AS n ${from} ${w}`, vals)).rows[0].n);
    vals.push(o.limit, o.offset);
    const r = await this.q(`SELECT s.*, p.name AS project_name, p.owner_id, o.name AS owner_name, c.name AS creator_name, c.email AS creator_email, p.deleted_at IS NOT NULL AS project_deleted
      ${from} ${w} ORDER BY s.created_at DESC LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    const rows: AdminShareRow[] = r.rows.map((x: Row) => ({ ...share(x), projectName: x.project_name, ownerId: x.owner_id, ownerName: x.owner_name, creatorName: x.creator_name ?? null, creatorEmail: x.creator_email ?? null, projectDeleted: x.project_deleted === true }));
    return { rows, total };
  }
  async deleteSharesByIds(ids: string[]) { if (!ids.length) return 0; return (await this.q('DELETE FROM share_links WHERE id = ANY($1)', [ids])).rowCount ?? 0; }
  async addAiUsage(u: AiUsageRow) {
    await this.q('INSERT INTO ai_usage(user_id, at, kind, model, input_tokens, output_tokens, ok) VALUES ($1,$2,$3,$4,$5,$6,$7)', [u.userId, ts(u.at), u.kind, u.model, u.inputTokens, u.outputTokens, u.ok]);
  }
  async aiRequestsSince(userId: string, since: number) { return Number((await this.q('SELECT COUNT(*)::int AS n FROM ai_usage WHERE user_id = $1 AND at >= $2 AND ok', [userId, ts(since)])).rows[0].n); }
  async aiUsageSummary(since: number, limit: number): Promise<AiUsageSummary[]> {
    const r = await this.q(`SELECT a.user_id, u.email, u.name, COUNT(*)::int AS requests, COALESCE(SUM(a.input_tokens),0)::bigint AS inp, COALESCE(SUM(a.output_tokens),0)::bigint AS outp
      FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id WHERE a.at >= $1 GROUP BY a.user_id, u.email, u.name ORDER BY requests DESC LIMIT $2`, [ts(since), limit]);
    return r.rows.map((x: Row) => ({ userId: x.user_id ?? null, email: x.email ?? null, name: x.name ?? null, requests: Number(x.requests), inputTokens: Number(x.inp), outputTokens: Number(x.outp) }));
  }
  async listAiUsage(limit: number) {
    const r = await this.q('SELECT a.*, u.email FROM ai_usage a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT $1', [limit]);
    return r.rows.map((x: Row) => ({ id: Number(x.id), userId: x.user_id ?? null, at: ms(x.at)!, kind: x.kind, model: x.model, inputTokens: x.input_tokens, outputTokens: x.output_tokens, ok: x.ok === true, email: x.email ?? null }));
  }
  async addSettingsHistory(h: Omit<SettingsHistoryRow, 'id'>) {
    await this.q('INSERT INTO settings_history(at, by_id, by_email, data) VALUES ($1,$2,$3,$4)', [ts(h.at), h.byId, h.byEmail, JSON.stringify(h.data ?? {})]);
    // the newest 200 are plenty
    await this.q('DELETE FROM settings_history WHERE id NOT IN (SELECT id FROM settings_history ORDER BY id DESC LIMIT 200)');
  }
  async listSettingsHistory(limit: number) {
    const r = await this.q('SELECT id, at, by_id, by_email FROM settings_history ORDER BY id DESC LIMIT $1', [limit]);
    return r.rows.map((x: Row) => ({ id: Number(x.id), at: ms(x.at)!, byId: x.by_id ?? null, byEmail: x.by_email ?? null }));
  }
  async getSettingsHistory(id: number) {
    const r = await this.q('SELECT * FROM settings_history WHERE id = $1', [id]);
    const x = r.rows[0];
    return x ? { id: Number(x.id), at: ms(x.at)!, byId: x.by_id ?? null, byEmail: x.by_email ?? null, data: x.data } : null;
  }
  async activityStats(now: number): Promise<ActivityStats> {
    const day = 86400e3;
    const a = (await this.q(`SELECT
        COUNT(*) FILTER (WHERE last_seen_at >= $1)::int AS d1, COUNT(*) FILTER (WHERE last_seen_at >= $2)::int AS d7, COUNT(*) FILTER (WHERE last_seen_at >= $3)::int AS d30
      FROM users WHERE email NOT LIKE '%@guest.invalid'`, [ts(now - day), ts(now - 7 * day), ts(now - 30 * day)])).rows[0];
    const perDay = async (table: string, extra = '') => (await this.q(`SELECT to_char(date_trunc('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM ${table}
      WHERE created_at >= $1 ${extra} GROUP BY 1 ORDER BY 1`, [ts(now - 30 * day)])).rows.map((x: Row) => ({ day: x.day, n: Number(x.n) }));
    const top = await this.q(`SELECT u.id, u.email, u.name, COALESCE(p.n, 0) AS projects, COALESCE(p.bytes, 0) + COALESCE(b.bytes, 0) AS bytes
      FROM users u ${USAGE_JOIN} WHERE p.n IS NOT NULL OR b.bytes IS NOT NULL ORDER BY 5 DESC LIMIT 10`);
    return {
      activeUsers: { d1: Number(a.d1), d7: Number(a.d7), d30: Number(a.d30) },
      signups: await perDay('users', "AND email NOT LIKE '%@guest.invalid'"),
      projectsCreated: await perDay('projects'),
      topStorage: top.rows.map((x: Row) => ({ userId: x.id, email: x.email, name: x.name, projects: Number(x.projects), bytes: Number(x.bytes) })),
    };
  }
  async auditDaily(actionPrefix: string, since: number): Promise<DayCount[]> {
    const r = await this.q(`SELECT to_char(date_trunc('day', at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day, COUNT(*)::int AS n FROM audit_log WHERE action LIKE $1 AND at >= $2 GROUP BY 1 ORDER BY 1`, [actionPrefix + '%', ts(since)]);
    return r.rows.map((x: Row) => ({ day: x.day, n: Number(x.n) }));
  }
}
