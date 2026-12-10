/** Persistence port. PostgreSQL in production, in-memory for tests and quick local runs. */
/** v1.24: 'manage' = may add / remove people and groups, links and page locks (not delete the project) */
export type Role = 'owner' | 'manage' | 'edit' | 'view';
/** what can be given to a person or a group */
export type Grant = 'view' | 'edit' | 'manage';
export const ROLE_RANK: Record<Role, number> = { view: 1, edit: 2, manage: 3, owner: 4 };
/** v1.24: what decides one person's access to a project; app.ts combines it with the admin's switches */
export interface AccessFacts {
  /** added personally */
  memberRole: Grant | null;
  /** through groups added to the project (the person is in them) */
  groupRoles: Grant[];
  /** the person is in the group the project belongs to (team project): manager or member; else null */
  ownerGroup: { manager: boolean } | null;
}
export interface ProjectGroupRow { projectId: string; groupId: string; role: Grant; addedBy: string | null; addedAt: number; name?: string; members?: number }
export interface PageLockRow { projectId: string; pageId: string; userIds: string[]; groupIds: string[]; updatedBy: string | null; updatedAt: number }
export interface MemberRow { userId: string; name: string; email: string; role: Grant; addedBy?: string | null }

export interface User {
  id: string; email: string; name: string; passwordHash: string; createdAt: number; disabled?: boolean; verifiedAt?: number | null;
  /** 'admin' grants the Admin panel (ADMIN_EMAILS stay admins regardless); 'auditor' sees it read-only;
   *  'support' helps people (lock, sign out, passwords, two-factor) without touching settings. */
  role?: UserRole;
  /** v1.22: an admin set the password — the person must choose their own before doing anything else */
  mustChangePassword?: boolean;
  /** TOTP two-factor: base32 secret (pending until enabled). */
  totpSecret?: string | null; totpEnabled?: boolean;
}
export type UserRole = 'user' | 'admin' | 'auditor' | 'support';
export const USER_ROLES: readonly UserRole[] = ['user', 'admin', 'auditor', 'support'];
export interface AuditEntry { id?: number; at: number; actorId: string | null; actorEmail: string | null; action: string; target: string | null; detail?: unknown; ip?: string | null }
export interface GroupRow { id: string; name: string; data: unknown; createdAt: number; members?: number; locked?: boolean }
export interface GroupMember { groupId: string; userId: string; isManager: boolean; name?: string; email?: string }
/** An organisation template (data = { page, assets }) or shape library (data = { items, assets }). */
export interface OrgAssetRow {
  id: string; kind: 'template' | 'library'; name: string; description: string; data: unknown;
  /** user groups that see it; empty = every signed-in account */
  groupIds: string[]; createdBy: string | null; createdAt: number; updatedAt: number;
}
export type OrgAssetMeta = Omit<OrgAssetRow, 'data'> & { bytes: number; items: number };
export interface NotificationRow { id: string; userId: string; kind: string; data: unknown; createdAt: number; readAt: number | null }
/** Everything a full application-level backup carries. */
export interface BackupDump {
  format: 'isodraw-backup'; version: 1; createdAt: number;
  users: User[]; projects: ProjectRow[]; versions: VersionRow[]; shares: ShareRow[];
  members: { projectId: string; userId: string; role: Grant }[];
  /** v1.24: groups added to projects, and per-page edit locks */
  projectGroups?: ProjectGroupRow[];
  pageLocks?: PageLockRow[];
  settings: unknown | null; userSettings: { userId: string; data: unknown }[]; prefs: { userId: string; data: unknown }[];
  groups: GroupRow[]; groupMembers: GroupMember[];
  /** v1.12 (absent in older backups) */
  orgAssets?: OrgAssetRow[];
  /** v1.15: images referenced from documents by key */
  blobs?: BlobRow[];
  /** v1.22: API tokens (hashes only) and outgoing webhooks (secrets sealed with SECRETS_KEY when set) */
  apiTokens?: ApiTokenRow[];
  webhooks?: WebhookRow[];
}
/** v1.23: a backup is read and written one section at a time (see backup.ts) — never the whole database in memory */
export type BackupSection = 'users' | 'groups' | 'groupMembers' | 'projects' | 'versions' | 'shares' | 'members' | 'projectGroups' | 'pageLocks' | 'userSettings' | 'prefs' | 'orgAssets' | 'blobs' | 'apiTokens' | 'webhooks';
export type BackupCounts = Partial<Record<BackupSection, number>>;
/** a row whose `data` is already JSON text (PostgreSQL hands it over as text: no parse + stringify) */
export const RAW_DATA: unique symbol = Symbol('rawData');
export interface BackupReader {
  /** settings as stored (secrets stay sealed) */
  readonly settings: unknown | null;
  /** how many rows each section holds — the same snapshot the rows come from */
  readonly counts: BackupCounts;
  rows(section: BackupSection): AsyncIterable<unknown[]>;
  close(): Promise<void>;
}
export interface RestoreWriter {
  settings(data: unknown): Promise<void>;
  /** rows arrive section by section, in the order of the file (accounts first) */
  rows(section: BackupSection, rows: unknown[]): Promise<void>;
  /** `renamed`: backup account id → the id of the account here with the same e-mail */
  commit(): Promise<{ renamed: Record<string, string> }>;
  rollback(): Promise<void>;
}
export interface AdminUserRow extends User { projects: number; bytes: number; lastSeenAt?: number | null }
/** bytes = everything stored (projects + pictures + version snapshots); the parts are broken down too */
export interface AdminStats { users: number; guests: number; projects: number; trashed: number; bytes: number; sessions: number;
  projectBytes?: number; blobBytes?: number; versionBytes?: number }
/* ---------------------------------------------- v1.22 */
/** v1.28: 'accounts' = everyone except guest accounts (the Admin panel's default list) */
export type UserStatusFilter = 'all' | 'accounts' | 'active' | 'locked' | 'guests' | 'no2fa' | 'inactive' | 'never' | 'staff' | 'mustChange';
export type UserSort = 'created' | 'name' | 'lastSeen' | 'storage' | 'projects';
export interface AdminUserQuery {
  q?: string; status?: UserStatusFilter; groupId?: string; sort?: UserSort; desc?: boolean;
  limit: number; offset: number; now: number;
  /** "inactive" = no activity for this many days (and the account is at least that old) */
  inactiveDays: number;
  /** group managers: only these accounts */
  ids?: string[];
  /** ADMIN_EMAILS: counted as staff although their role column says 'user' */
  staffEmails?: string[];
}
/** counts per status for the filter chips (same search / group, every status) */
export type UserCounts = Record<Exclude<UserStatusFilter, 'all'> | 'all', number>;
/** everyone, light (pickers, broadcasts) */
export interface UserDirRow { id: string; email: string; name: string; role: UserRole; disabled: boolean; createdAt: number; lastSeenAt: number | null; totpEnabled: boolean }
export interface Membership { userId: string; groupId: string; groupName: string; isManager: boolean }
export type TokenScope = 'read' | 'admin' | 'scim';
export interface ApiTokenRow { id: string; name: string; tokenHash: string; prefix: string; scope: TokenScope; createdBy: string | null; createdAt: number;
  expiresAt: number | null; lastUsedAt: number | null; lastIp: string | null; revokedAt: number | null }
/** v1.38 — Claude Desktop (MCP): a personal token, a connection (session) and each tool call it made */
export interface McpTokenRow { id: string; userId: string; name: string; tokenHash: string; prefix: string; createdAt: number; lastUsedAt: number | null; revokedAt: number | null }
export interface McpSessionRow { id: string; userId: string; tokenId: string | null; client: string; startedAt: number; lastSeenAt: number; endedAt: number | null;
  stopRequested: boolean; /** project id → id of the version saved before the session first changed it */ snapshots: Record<string, string> }
export type McpActionStatus = 'running' | 'awaiting' | 'ok' | 'warning' | 'error' | 'cancelled' | 'declined';
export interface McpActionRow { seq: number; id: string; sessionId: string; userId: string; projectId: string | null; pageId: string | null; tool: string;
  kind: 'read' | 'write' | 'control' | 'note'; status: McpActionStatus; input: unknown; output: unknown; error: string | null; targets: string[];
  undo: unknown; undone: boolean; retryOf: string | null; startedAt: number; finishedAt: number | null }
export interface McpActionQuery { userId?: string; projectId?: string; sessionId?: string; afterSeq?: number; beforeSeq?: number; limit: number }
export interface WebhookRow { id: string; name: string; url: string; secret: string; events: string[]; enabled: boolean; createdBy: string | null; createdAt: number;
  lastAt: number | null; lastStatus: number | null; lastError: string | null; failures: number }
export interface TableSize { name: string; bytes: number; rows: number }
/** audit entries of one action grouped by target or address (failed sign-ins) */
export interface AuditGroupRow { key: string; n: number; last: number }
export interface Session { tokenHash: string; userId: string; expiresAt: number; createdAt?: number; ip?: string | null; userAgent?: string | null }
/** One signed-in device of a user (Admin → Users → Sessions). */
export interface SessionInfo { tokenHash: string; createdAt: number; lastSeenAt: number | null; expiresAt: number; ip: string | null; userAgent: string | null }
export interface AdminProjectRow { id: string; name: string; ownerId: string; ownerName: string; ownerEmail: string; pages: number; version: number; createdAt: number; updatedAt: number; deletedAt: number | null; bytes: number; members: number; shares: number;
  /** v1.24: team project group, and groups added */
  groupId?: string | null; groupName?: string | null; groups?: number }
export interface AdminShareRow extends ShareRow { projectName: string; ownerId: string; ownerName: string; creatorName: string | null; creatorEmail: string | null; projectDeleted: boolean }
export interface AiUsageRow { id?: number; userId: string | null; at: number; kind: string; model: string; inputTokens: number; outputTokens: number; ok: boolean }
export interface AiUsageSummary { userId: string | null; email: string | null; name: string | null; requests: number; inputTokens: number; outputTokens: number }
export interface SettingsHistoryRow { id: number; at: number; byId: string | null; byEmail: string | null; data?: unknown }
export interface DayCount { day: string; n: number }
export interface ActivityStats { activeUsers: { d1: number; d7: number; d30: number }; signups: DayCount[]; projectsCreated: DayCount[]; topStorage: { userId: string; email: string; name: string; bytes: number; projects: number }[] }
export interface ProjectRow {
  id: string; ownerId: string; name: string; data: unknown; pages: number; version: number;
  createdAt: number; updatedAt: number; updatedBy: string | null; deletedAt: number | null;
  /** v1.24 team project: the group it belongs to, and the role its members get */
  groupId?: string | null; groupRole?: 'view' | 'edit'; roomLocked?: boolean;
}
export interface ProjectMeta {
  id: string; name: string; pages: number; version: number; updatedAt: number; ownerId: string; ownerName: string; role: Role; deletedAt: number | null;
  /** v1.24: team project (group) and where it shows: my own, my group's, shared with me */
  groupId?: string | null; groupName?: string | null; scope?: 'mine' | 'team' | 'shared';
}
/** a project someone can reach, with the facts app.ts turns into a role (admin switches applied) */
export interface ProjectListRow extends Omit<ProjectMeta, 'role' | 'scope'> { groupRole: 'view' | 'edit'; roomLocked?: boolean; facts: AccessFacts }
export interface VersionRow { id: string; projectId: string; version: number; label: string | null; data: unknown; authorId: string | null; authorName: string | null; createdAt: number }
export interface ShareRow { id: string; projectId: string; token: string; role: 'view' | 'edit'; createdBy: string; expiresAt: number | null; createdAt: number }

export interface BlobRow { key: string; mime: string; size: number; data: string; createdBy: string | null; createdAt: number }
export interface YStateRow { id: string; name: string; data: unknown; version: number; ydoc: Uint8Array | null; updatedBy: string | null; deletedAt: number | null }

export type UpdateResult = { ok: true; version: number; updatedAt: number } | { ok: false; currentVersion: number };

export interface Store {
  migrate(): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;

  createUser(u: User): Promise<void>;
  getUserByEmail(email: string): Promise<User | null>;
  getUserById(id: string): Promise<User | null>;
  /** used when a guest account is upgraded to a real one (projects and shares stay) */
  updateUser(id: string, patch: { email: string; name: string; passwordHash: string }): Promise<void>;
  /** OAuth: which user does this provider identity belong to? */
  getIdentityUser(provider: string, subject: string): Promise<string | null>;
  linkIdentity(provider: string, subject: string, userId: string, now: number): Promise<void>;
  /** every account signed in through this provider (LDAP clean-up) */
  listIdentities(provider: string): Promise<{ subject: string; userId: string }[]>;
  /** admin + verification */
  setUserFlags(id: string, flags: { disabled?: boolean; verifiedAt?: number | null }): Promise<void>;
  adminListUsers(limit: number): Promise<AdminUserRow[]>;
  adminStats(): Promise<AdminStats>;
  /** v1.22 — the Users list: one page, filtered and sorted in the database */
  adminUserPage(q: AdminUserQuery): Promise<{ rows: AdminUserRow[]; total: number; counts: UserCounts }>;
  /** every account, light (no usage sums) */
  adminDirectory(): Promise<UserDirRow[]>;
  /** every group membership in one read (instead of one query per group) */
  /** every membership, or (v1.37) only those of the given people */
  allMemberships(userIds?: string[]): Promise<Membership[]>;
  setMustChangePassword(id: string, value: boolean): Promise<void>;
  /** sign-in identities of one account (personal data export) */
  identitiesForUser(userId: string): Promise<{ provider: string; subject: string }[]>;
  listAiUsageForUser(userId: string, limit: number): Promise<AiUsageRow[]>;
  createApiToken(t: ApiTokenRow): Promise<void>;
  listApiTokens(): Promise<ApiTokenRow[]>;
  getApiTokenByHash(hash: string): Promise<ApiTokenRow | null>;
  revokeApiToken(id: string, at: number): Promise<boolean>;
  touchApiToken(id: string, at: number, ip: string | null): Promise<void>;
  createMcpToken(t: McpTokenRow): Promise<void>;
  listMcpTokens(userId: string): Promise<McpTokenRow[]>;
  getMcpTokenByHash(hash: string): Promise<McpTokenRow | null>;
  revokeMcpToken(id: string, userId: string, at: number): Promise<boolean>;
  touchMcpToken(id: string, at: number): Promise<void>;
  createMcpSession(s: McpSessionRow): Promise<void>;
  getMcpSession(id: string): Promise<McpSessionRow | null>;
  updateMcpSession(id: string, patch: Partial<Pick<McpSessionRow, 'lastSeenAt' | 'endedAt' | 'stopRequested' | 'snapshots'>>): Promise<void>;
  listMcpSessions(userId: string, limit: number): Promise<McpSessionRow[]>;
  /** stores the action and returns its sequence number (order of every action of every session) */
  addMcpAction(a: Omit<McpActionRow, 'seq'>): Promise<number>;
  updateMcpAction(id: string, patch: Partial<Pick<McpActionRow, 'status' | 'output' | 'error' | 'targets' | 'undo' | 'undone' | 'finishedAt' | 'projectId' | 'pageId'>>): Promise<void>;
  getMcpAction(id: string): Promise<McpActionRow | null>;
  listMcpActions(q: McpActionQuery): Promise<McpActionRow[]>;
  /** actions finished before `before` (retention) */
  pruneMcpActions(before: number): Promise<number>;
  listWebhooks(): Promise<WebhookRow[]>;
  saveWebhook(w: WebhookRow): Promise<void>;
  deleteWebhook(id: string): Promise<boolean>;
  recordWebhook(id: string, r: { at: number; status: number | null; error: string | null; ok: boolean }): Promise<void>;
  /** largest tables (System status); the memory store reports its collections */
  dbTableSizes(): Promise<TableSize[]>;
  auditGroup(o: { action: string; since: number; by: 'target' | 'ip'; limit: number }): Promise<AuditGroupRow[]>;

  createSession(s: Session): Promise<void>;
  getSession(tokenHash: string): Promise<Session | null>;
  getSessionIdentity(tokenHash: string): Promise<{ userId: string; expiresAt: number; email: string; disabled: boolean; groupLocked?: boolean; mustChangePassword: boolean } | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** sign the user out everywhere; returns the token hashes removed (their cache entries go too) */
  deleteSessionsForUser(userId: string): Promise<string[]>;
  purgeExpiredSessions(now: number): Promise<number>;

  /** projects the user owns, was added to (personally or through a group), or whose group they are in */
  listProjects(userId: string, trashed: boolean): Promise<ProjectListRow[]>;
  getProject(id: string): Promise<ProjectRow | null>;
  isRoomLocked(id: string): Promise<boolean>;
  setRoomLocked(id: string, locked: boolean): Promise<boolean>;
  listLockedRooms(): Promise<{ projectId: string; name: string }[]>;
  createProject(p: ProjectRow): Promise<void>;
  /** atomic compare-and-set on version. Without `ydoc` the stored Yjs state is cleared (it no longer
   *  matches `data`); live rooms pass the state that produced `data`. */
  updateProject(id: string, baseVersion: number, patch: { name: string; data: unknown; pages: number; updatedBy: string | null; ydoc?: Uint8Array; compactUpTo?: number }, now: number): Promise<UpdateResult>;
  /** v1.15 — append one (merged) Yjs update of a live room; returns its sequence number */
  appendYUpdate(projectId: string, data: Uint8Array): Promise<number>;
  /** appended updates after `afterSeq`, oldest first */
  listYUpdates(projectId: string, afterSeq: number): Promise<{ seq: number; data: Uint8Array }[]>;
  /** current version and last appended update (cheap; live rooms poll it), null when gone */
  projectHead(id: string): Promise<{ version: number; seq: number } | null>;
  /** v1.15 — images stored once per content; true when it was new */
  putBlob(b: BlobRow): Promise<boolean>;
  getBlob(key: string): Promise<BlobRow | null>;
  /** which of these keys are not stored */
  missingBlobs(keys: string[]): Promise<string[]>;
  /** v1.13 — Yjs state of a project (null = not built yet), with the JSON and version it belongs to. */
  getYState(id: string): Promise<YStateRow | null>;
  /** store a freshly built Yjs state without a new version; false when `version` moved on meanwhile */
  setYdoc(id: string, version: number, ydoc: Uint8Array): Promise<boolean>;
  setDeleted(id: string, deletedAt: number | null): Promise<void>;
  purgeProject(id: string): Promise<void>;
  purgeTrash(olderThan: number): Promise<number>;

  getMemberRole(projectId: string, userId: string): Promise<Grant | null>;
  /** keeps the stronger role if the user is already a member */
  addMember(projectId: string, userId: string, role: Grant): Promise<void>;
  /** v1.24: exactly this role (raise or lower) */
  setMemberRole(projectId: string, userId: string, role: Grant, addedBy: string | null): Promise<void>;
  removeMember(projectId: string, userId: string): Promise<void>;
  listMembers(projectId: string): Promise<MemberRow[]>;
  /** v1.24: everything that decides one person's access to one project (one query) */
  accessFacts(projectId: string, userId: string): Promise<AccessFacts>;
  /** v1.24: groups added to a project (with names and member counts) */
  listProjectGroups(projectId: string): Promise<ProjectGroupRow[]>;
  setProjectGroup(row: ProjectGroupRow): Promise<void>;
  removeProjectGroup(projectId: string, groupId: string): Promise<void>;
  /** v1.24: move a project into a group (or out: null); `ownerId` changes the owner at the same time */
  setProjectTeam(projectId: string, groupId: string | null, groupRole: 'view' | 'edit', ownerId?: string): Promise<void>;
  /** v1.24: team projects a person owns (rescued before the account is deleted), and a group's projects */
  teamProjectsOwnedBy(userId: string): Promise<{ id: string; groupId: string }[]>;
  projectsOfGroup(groupId: string): Promise<string[]>;
  /** v1.24: per-page edit locks */
  listPageLocks(projectId: string): Promise<PageLockRow[]>;
  setPageLock(row: PageLockRow): Promise<void>;
  deletePageLock(projectId: string, pageId: string): Promise<void>;

  createVersion(v: Omit<VersionRow, 'authorName'>): Promise<void>;
  listVersions(projectId: string, limit: number, offset?: number): Promise<Omit<VersionRow, 'data'>[]>;
  getVersion(projectId: string, id: string): Promise<VersionRow | null>;
  lastVersionAt(projectId: string): Promise<number | null>;
  /** keep the newest `keep` snapshots */
  pruneVersions(projectId: string, keep: number): Promise<void>;

  /** App settings edited from the Admin panel (single JSON document). */
  getSettings(): Promise<unknown | null>;
  saveSettings(data: unknown, updatedBy: string, now: number): Promise<void>;
  /** Per-user overrides (feature off-list + limits). */
  getUserSettings(userId: string): Promise<unknown | null>;
  saveUserSettings(userId: string, data: unknown, updatedBy: string, now: number): Promise<void>;
  /** Admin edits: rename / change email / set a new password hash. */
  adminUpdateUser(id: string, patch: { name?: string; email?: string; passwordHash?: string }): Promise<void>;
  /** Remove the account and everything it owns (projects, sessions, identities, overrides). */
  deleteUser(id: string): Promise<void>;
  /** Owned projects + stored bytes, for quotas. */
  userUsage(id: string): Promise<{ projects: number; bytes: number }>;
  /** v1.5 — roles, 2FA, prefs, audit, groups, backup. */
  setUserRole(id: string, role: UserRole): Promise<void>;
  setTotp(id: string, secret: string | null, enabled: boolean): Promise<void>;
  getUserPrefs(userId: string): Promise<unknown | null>;
  saveUserPrefs(userId: string, data: unknown, now: number): Promise<void>;
  addAudit(e: AuditEntry): Promise<void>;
  /** delete audit entries older than the cutoff; returns how many */
  purgeAudit(before: number): Promise<number>;
  /** v1.23: audit retention; PostgreSQL also creates the next months' partitions and drops whole expired months */
  maintainAudit(now: number, keepDays: number): Promise<{ deleted: number; droppedMonths: number }>;
  /** v1.23: thin out automatic versions older than a day — the newest per day for 30 days, then the newest
   *  per week; named versions (a label) are never thinned. One project, or all. Returns versions removed. */
  thinVersions(o: { now: number; projectId?: string }): Promise<number>;
  /** v1.23: store the size of rows written before sizes were stored, one batch per call (0 = all done) */
  backfillSizes(batch?: number): Promise<number>;
  listAudit(opts: { limit: number; before?: number; action?: string; q?: string; from?: number; to?: number }): Promise<AuditEntry[]>;
  listGroups(): Promise<GroupRow[]>;
  getGroup(id: string): Promise<GroupRow | null>;
  saveGroup(g: GroupRow): Promise<void>;
  setGroupLocked(id: string, locked: boolean): Promise<boolean>;
  isGroupLockedForUser(userId: string): Promise<boolean>;
  deleteGroup(id: string): Promise<void>;
  groupMembers(groupId: string): Promise<GroupMember[]>;
  setGroupMembers(groupId: string, members: { userId: string; isManager: boolean }[]): Promise<void>;
  groupsForUser(userId: string): Promise<{ group: GroupRow; isManager: boolean }[]>;
  /** v1.12 — organisation templates / libraries and notifications. */
  listOrgAssets(): Promise<OrgAssetMeta[]>;
  getOrgAsset(id: string): Promise<OrgAssetRow | null>;
  saveOrgAsset(a: OrgAssetRow): Promise<void>;
  deleteOrgAsset(id: string): Promise<void>;
  addNotifications(rows: NotificationRow[]): Promise<void>;
  listNotifications(userId: string, limit: number): Promise<NotificationRow[]>;
  unreadNotifications(userId: string): Promise<number>;
  /** ids = null marks every notification of the user read */
  markNotificationsRead(userId: string, ids: string[] | null, at: number): Promise<void>;
  /** v1.23: read everything for a backup, a batch of rows at a time (PostgreSQL: one REPEATABLE READ snapshot) */
  openBackup(): Promise<BackupReader>;
  /** v1.23: restore in one transaction; rows with an existing id overwrite it, other data is kept */
  beginRestore(): Promise<RestoreWriter>;
  /** Delete guest accounts created before the cutoff that have no sessions left. */
  purgeIdleGuests(cutoffMs: number): Promise<number>;

  createShare(s: ShareRow): Promise<void>;
  listShares(projectId: string): Promise<ShareRow[]>;
  getShareByToken(token: string): Promise<ShareRow | null>;
  deleteShare(projectId: string, id: string): Promise<boolean>;

  /* ---------------------------------------------- v1.20 admin operations */
  /** last activity of a session (and its user): written when the session is read from the database */
  touchSession(tokenHash: string, now: number): Promise<void>;
  listSessionsForUser(userId: string): Promise<SessionInfo[]>;
  adminListProjects(o: { q?: string; ownerId?: string; trashed?: boolean; sort?: 'updated' | 'size' | 'name'; limit: number; offset: number }): Promise<{ rows: AdminProjectRow[]; total: number }>;
  /** new owner; the old owner stays as a member with `keepOldAs` (null: not kept) */
  transferProject(id: string, toUserId: string, keepOldAs: Grant | null): Promise<void>;
  /** every project `fromUserId` owns (trash included) → `toUserId`; returns their ids */
  transferOwnedProjects(fromUserId: string, toUserId: string): Promise<string[]>;
  adminListShares(o: { q?: string; expired?: boolean; createdBy?: string; limit: number; offset: number; now: number }): Promise<{ rows: AdminShareRow[]; total: number }>;
  deleteSharesByIds(ids: string[]): Promise<number>;
  addAiUsage(r: AiUsageRow): Promise<void>;
  aiRequestsSince(userId: string, since: number): Promise<number>;
  aiUsageSummary(since: number, limit: number): Promise<AiUsageSummary[]>;
  listAiUsage(limit: number): Promise<(AiUsageRow & { email: string | null })[]>;
  addSettingsHistory(r: Omit<SettingsHistoryRow, 'id'>): Promise<void>;
  listSettingsHistory(limit: number): Promise<SettingsHistoryRow[]>;
  getSettingsHistory(id: number): Promise<SettingsHistoryRow | null>;
  activityStats(now: number): Promise<ActivityStats>;
  /** entries per day (UTC) of actions starting with `actionPrefix` since `since` */
  auditDaily(actionPrefix: string, since: number): Promise<DayCount[]>;
}
