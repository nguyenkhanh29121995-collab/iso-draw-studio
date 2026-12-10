/** Cloud sync: Admin panel types and a few admin helpers. */
import type { DiagramDocument } from '../../core/types';
import type { CloudUser, StaffRole, UserRole } from './types';
import { BASE, api, serverText } from './http';

export interface AdminStats { users: number; guests: number; projects: number; trashed: number; bytes: number; sessions: number; projectBytes?: number; blobBytes?: number; versionBytes?: number }
export interface AdminUser { id: string; email: string; name: string; guest?: boolean; admin?: boolean; envAdmin?: boolean; role?: UserRole; staff?: StaffRole | null; twoFactor?: boolean; disabled: boolean; createdAt: number; projects: number; bytes: number; groups?: string[];
  lastSeenAt?: number | null; mustChangePassword?: boolean }
/** who is looking at the Admin panel: a staff role, or a group manager */
export type AdminScope = StaffRole | 'manager';
export async function adminUsers() { return (await api<{ users: AdminUser[] }>('GET', '/api/admin/users')).users; }
export type UserStatus = 'all' | 'accounts' | 'active' | 'locked' | 'guests' | 'no2fa' | 'inactive' | 'never' | 'staff' | 'mustChange';
export type UserSort = 'created' | 'name' | 'lastSeen' | 'storage' | 'projects';
export interface UserQuery { q?: string; status?: UserStatus; group?: string; sort?: UserSort; dir?: 'asc' | 'desc'; limit?: number; offset?: number }
/** a file from the server (CSV, JSON export) as a Blob, with the server's message on failure */
export async function fileFrom(path: string): Promise<Blob> {
  const res = await fetch(BASE + path, { credentials: BASE ? 'include' : 'same-origin', headers: { 'X-Requested-With': 'isodraw' } });
  if (!res.ok) { const j = await res.json().catch(() => null) as { error?: string } | null; throw new Error(j?.error ? serverText(j.error) : `Download failed (${res.status})`); }
  return await res.blob();
}
/* groups */
export interface AdminGroupSummary { id: string; name: string; members: number; createdAt: number; locked?: boolean }
export interface AdminGroupMember { userId: string; isManager: boolean; name?: string; email?: string }
export interface AdminGroupDetail { group: { id: string; name: string; createdAt: number; locked?: boolean }; overrides: UserOverrides; members: AdminGroupMember[] }
/* organisation templates & libraries */
export interface AdminOrgAsset { id: string; kind: 'template' | 'library'; name: string; description: string; updatedAt: number; createdAt: number; bytes: number; items: number; groupIds: string[] }
/* audit */
export interface AuditEntry { id: number; at: number; actorEmail: string | null; action: string; target: string | null; detail?: unknown; ip?: string | null }
export interface AdminEnv { admins: string[]; smtpConfigured: boolean; aiConfigured: boolean; oauthConfigured: string[]; metricsToken: boolean; publicUrl: string | null; ssoRedirect?: string | null; oauthEnv?: string[];
  yourIp?: string; secretsKey?: boolean; adminIpsOff?: boolean; backupDir?: string }
export interface AdminSettings {
  branding: { appName: string; announcement: string; announcementTone: 'info' | 'warn'; announcementLink: string; announcementDismissible?: boolean;
    /** v1.22: data: URLs of the pictures, #rrggbb, https links, a short note under the sign-in title */
    logo: string; favicon: string; color: string; termsUrl: string; privacyUrl: string; signInNote: string };
  /** The feature TREE: each group has a master `enabled` switch plus one
   *  switch per capability; effective = group.enabled && child. */
  features: {
    account: { enabled: boolean; signup: boolean; guests: boolean; oauth: boolean; passwordReset: boolean; passwordChange: boolean; emailVerification: boolean };
    collaboration: { enabled: boolean; shareLinks: boolean; shareEditLinks: boolean; invites: boolean; presence: boolean; coEditing: boolean; comments: boolean; activityFeed: boolean;
      /** v1.24 sharing inside the organisation */
      shareUsers: boolean; shareUserEdit: boolean; shareGroups: boolean; projectManagers: boolean; groupProjects: boolean; pageLocks: boolean; editorsShare: boolean };
    history: { enabled: boolean; versions: boolean; autoSnapshots: boolean; trash: boolean };
    editing: { enabled: boolean; templates: boolean; customShapes: boolean; scratchpad: boolean; autoLayout: boolean; dataBindings: boolean; liveData: boolean };
    presentation: { enabled: boolean; present: boolean; tour: boolean; timeline: boolean; connectorFlow: boolean; shapeEffects: boolean; videoExport: boolean };
    ai: { enabled: boolean; diagramGeneration: boolean; schemaAssistant: boolean };
    importExport: { enabled: boolean; importFiles: boolean; exportImages: boolean; exportHtml: boolean; exportDrawio: boolean; exportJson: boolean; gitSync: boolean };
    inspector: { enabled: boolean; styleTab: boolean; textTab: boolean; arrangeTab: boolean; dataTab: boolean; actionsTab: boolean; animateTab: boolean; componentsTab: boolean; issuesTab: boolean };
    interface: { enabled: boolean; mode3d: boolean; minimap: boolean; rulers: boolean; commandPalette: boolean; userGuide: boolean };
  };
  /** Built-in shape library: master switch + what is off for everyone ('g:<group>' / 's:<type>'). */
  shapes: { enabled: boolean; off: string[] };
  /** Built-in templates: master switch + what is off for everyone ('c:<category>' / 't:<id>'). */
  templates?: { enabled: boolean; off: string[] };
  /** v1.24: who may be added to projects, who makes team projects, the role new team projects give */
  sharing: { scope: 'anyone' | 'groups'; teamCreators: 'members' | 'managers'; teamDefaultRole: 'view' | 'edit' };
  limits: { maxProjectsPerUser: number; versionsKeep: number; versionsThin?: boolean; shareLinkMaxDays: number; maxPagesPerProject: number; autoSnapshotMinutes: number; trashRetentionDays: number; maxStorageMBPerUser: number; sessionDays: number; maxShareLinksPerProject: number; guestRetentionDays: number; auditRetentionDays: number;
    inactiveDays: number; storageWarnPercent: number };
  /** v1.22: SIEM forwarding (authHeader comes back as a mask) and SCIM provisioning */
  integrations: {
    siem: { enabled: boolean; kind: 'syslog' | 'http'; host: string; port: number; protocol: 'udp' | 'tcp' | 'tls'; url: string; authHeader: string; categories: string[] };
    scim: { enabled: boolean; onDelete: 'lock' | 'delete'; defaultGroupId: string };
  };
  security: { requireVerifiedEmailForShare: boolean; allowedEmailDomains: string; authRateLimitPer15m: number; require2faForAdmins: boolean; allowEmbedding: boolean; embedOrigins: string; gitHosts: string;
    idleMinutes: number; accessMode: 'public' | 'guest' | 'account'; adminIps: string; password: PasswordPolicy };
  saml: SamlSettings;
  backup: { enabled: boolean; target: 'folder' | 's3'; folder: string;
    s3: { endpoint: string; region: string; bucket: string; prefix: string; accessKey: string; secretKey: string; pathStyle: boolean };
    everyHours: number; atHour: number; keep: number };
  alerts: { enabled: boolean; emails: string; webhook: string; dbSlowMs: number; errorsPer10m: number; backupFailed: boolean; cooldownMinutes: number };
  /** AI requests: per person per hour, per person per month (0 = no cap), model ('' = the server's .env) */
  ai: { perHour: number; perMonth: number; model: string };
  maintenance: { enabled: boolean; message: string; startsAt: number; endsAt: number };
  /** Google / GitHub / Facebook keys (a mask comes back for a stored secret); empty = the .env keys */
  oauth: Record<'google' | 'github' | 'facebook', { enabled: boolean; clientId: string; clientSecret: string }>;
  /** LDAP / Active Directory sign-in (bindPassword comes back as a mask) */
  ldap: LdapSettings;
  /** company sign-in; clientSecret comes back as a mask and is kept unless replaced */
  sso: { enabled: boolean; name: string; issuer: string; clientId: string; clientSecret: string; scopes: string; groupsClaim: string;
    groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean };
  defaults: { language: 'auto' | 'en' | 'vi'; theme: 'auto' | 'paper' | 'dark' | 'contrast'; artStyle: 'auto' | 'paper' | 'anime'; grid: 'auto' | 'on' | 'off'; snap: 'auto' | 'on' | 'off' };
}
export interface LdapSettings { enabled: boolean; name: string; url: string; startTls: boolean; verifyTls: boolean; bindDn: string; bindPassword: string;
  baseDn: string; userFilter: string; usernameLabel: string; emailAttr: string; nameAttr: string; emailDomain: string;
  groupsAttr: string; groupBaseDn: string; groupFilter: string; groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean;
  deprovision: boolean; syncHours: number }
export interface PasswordPolicy { minLength: number; mixedCase: boolean; digit: boolean; symbol: boolean }
export interface SamlSettings { enabled: boolean; name: string; entryPoint: string; idpIssuer: string; idpCert: string; spEntityId: string;
  emailAttr: string; nameAttr: string; groupsAttr: string; groupMap: { claim: string; groupId: string }[]; syncGroups: boolean; autoCreate: boolean; enforce: boolean }
/* ---- v1.21 background jobs (Admin → Backup / Sign-in / Alerts) */
export interface SecretsReport { enabled: boolean; unreadable: string[]; plain: string[] }
export interface BackupRun { at: number; ok: boolean; name?: string; size?: number; ms: number; where: string; verified?: boolean; counts?: { users: number; projects: number; versions: number }; removed?: number; error?: string; manual: boolean }
export interface LdapSyncRun { at: number; ok: boolean; checked: number; locked: { email: string; why: 'gone' | 'disabled' }[]; skipped?: string; error?: string; manual: boolean; dryRun: boolean }
export interface AlertStateRow { key: string; firing: boolean; since: number; lastSent: number; detail: string }
export interface LdapCheck { ok: boolean; steps: { step: 'connect' | 'bind' | 'search' | 'login'; ok: boolean; ms: number; detail?: string }[]; user?: { dn: string; username: string; email: string | null; name: string; groups: string[] }; error?: string }
/** Per-user overrides: feature off-list (false = disabled for this user) + personal limits. */
export interface UserOverrides { features: Record<string, boolean>; shapes?: Record<string, boolean>; templates?: Record<string, boolean>; limits: { maxProjects?: number | null; maxStorageMB?: number | null; aiPerMonth?: number | null }; note?: string }
export interface UserOverridesInfo { overrides: UserOverrides; effective: Record<string, boolean>; global: Record<string, boolean>;
  /** global shape switches + the layer from the user's groups (to preview what this user ends up with) */
  shapes?: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  templates?: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] }; usage: { projects: number; bytes: number }; groups?: { id: string; name: string; isManager: boolean }[] }
export async function adminEditUser(id: string, patch: { name?: string; email?: string; password?: string }) { await api('PUT', `/api/admin/users/${id}`, patch); }

/* ---------------------------------------------------------------- admin operations (v1.20) */
export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString(); return s ? '?' + s : '';
};
/* projects */
export interface AdminProject { id: string; name: string; ownerId: string; ownerName: string; ownerEmail: string; pages: number; version: number; createdAt: number; updatedAt: number; deletedAt: number | null; bytes: number; members: number; shares: number;
  /** v1.24: the group a team project belongs to, and how many groups it is shared with */
  groupId?: string | null; groupName?: string | null; groups?: number }
export async function adminTransferAllProjects(fromId: string, toUserId: string) { return await api<{ ok: true; projects: number }>('POST', `/api/admin/users/${fromId}/transfer-projects`, { toUserId }); }
/* share links */
export interface AdminShare { id: string; projectId: string; token: string; role: 'view' | 'edit'; createdBy: string; expiresAt: number | null; createdAt: number; projectName: string; ownerId: string; ownerName: string; creatorName: string | null; creatorEmail: string | null; projectDeleted: boolean; url: string; expired: boolean }
export interface ImportResult { email: string; status: 'created' | 'invited' | 'exists' | 'error'; error?: string; link?: string; group?: string }
export type BulkAction = 'lock' | 'unlock' | 'signOut' | 'addToGroup' | 'removeFromGroup';
/* sessions */
export interface AdminSession { id: string; createdAt?: number; lastSeenAt: number | null; expiresAt: number; ip: string | null; userAgent: string | null; current: boolean }
/* view as user */
export interface AdminEffective {
  user: CloudUser; disabled: boolean; groups: { id: string; name: string; isManager: boolean }[];
  features: Record<string, boolean>;
  shapes: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  templates: { enabled: boolean; off: string[]; layers: Record<string, boolean>[] };
  limits: { maxProjects: number; maxStorageMB: number; aiPerMonth: number; aiPerHour: number };
  usage: { projects: number; bytes: number; aiThisMonth: number }; sessions: number;
}
/* AI */
export interface AiUsageSummary { userId: string | null; email: string | null; name: string | null; requests: number; inputTokens: number; outputTokens: number }
export interface AiUsageRow { id?: number; userId: string | null; email: string | null; at: number; kind: string; model: string; inputTokens: number; outputTokens: number; ok: boolean }
/* settings history */
export interface SettingsHistoryEntry { id: number; at: number; byId: string | null; byEmail: string | null; data?: AdminSettings }
/* system */
export interface AdminHealth {
  version: string; node: string; uptimeSec: number; memory: { rss: number; heapUsed: number; heapTotal: number };
  db: { ok: boolean; ms: number }; cache: { ok: boolean; ms: number; kind: string };
  collab: { rooms: number; editors: number } | null; presence: { rooms: number; connections: number } | null;
  stats: AdminStats; activity: { activeUsers: { d1: number; d7: number; d30: number }; signups: { day: string; n: number }[]; projectsCreated: { day: string; n: number }[]; topStorage: { userId: string; email: string; name: string; bytes: number; projects: number }[] };
  clientErrors: { day: string; n: number }[]; mail: string; ai: boolean;
}

/* ---------------------------------------------------------------- v1.22 */
export interface InstanceInfo { id: string; host: string; pid: number; version: string; node: string; startedAt: number; at: number; rss: number; heapUsed: number; heapTotal?: number; cpuPercent?: number;
  requests: number; errors5xx: number; presence: { rooms: number; connections: number } | null; rooms: number; editors: number }
export interface LiveRoom { projectId: string; name: string; version: number; tabs: number; unsaved: boolean; changedSince: number | null; logRows: number;
  people: { userId: string; name: string; email: string; tabs: number; canEdit: boolean }[]; instance: { id: string; host: string } }
export interface TableSize { name: string; bytes: number; rows: number }
export interface SigninGroup { key: string; n: number; last: number }
export async function adminProjectContent(id: string) {
  return await api<{ id: string; name: string; data: DiagramDocument; version: number; updatedAt: number; deletedAt: number | null; owner: { id: string; name: string; email: string } | null }>('GET', `/api/admin/projects/${encodeURIComponent(id)}/content`);
}
export const myDataExport = () => fileFrom('/api/me/export');
export type Audience = 'all' | 'group' | 'staff' | 'active';
export interface BroadcastInput { subject?: string; message?: string; audience: Audience; groupId?: string; activeDays?: number; email?: boolean; inApp?: boolean; link?: string; dryRun?: boolean }
export type TokenScope = 'read' | 'admin' | 'scim' | 'diagram';
export interface ApiToken { id: string; name: string; prefix: string; scope: TokenScope; createdBy: { name: string; email: string } | null; createdAt: number; expiresAt: number | null; lastUsedAt: number | null; lastIp: string | null; revokedAt: number | null; expired: boolean }
export interface Webhook { id: string; name: string; url: string; events: string[]; enabled: boolean; createdAt: number; lastAt: number | null; lastStatus: number | null; lastError: string | null; failures: number }
export interface SiemStatus { sent: number; failed: number; dropped: number; lastOkAt: number | null; lastError: string | null; lastErrorAt: number | null }
